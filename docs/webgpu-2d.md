# Plan: WebGPU for the 2D automata

Status: done. Measurements to fill in [webgpu-2d-bench.md](webgpu-2d-bench.md).

## Why

The six automata in `2d-webgl/` (CCA, Conway, Immigration, Quad-Life, Entropy, Langton) simulate with GLSL fragment shaders. They ping-pong between two RGBA8 textures and encode the color id as a normalized float in the R channel. This has limits:

- **Langton** does a synchronous `readPixels` on every step, so the CPU and GPU take turns. With `setInterval(3 ms)` it tops out around 250 steps/s.
- **Conway** reads back the whole grid (`syncStateFromGpu`, about 8 MB at 1080p) on every click and every pattern it adds.
- Each step makes many GL calls on the CPU (`getUniformLocation`, `vertexAttribPointer`…).
- `clear()` does not release the context, so every resize or reset leaves a WebGL context alive until garbage collection.
- `setInterval` (25 ms) caps the speed. The GPU is mostly idle, so a faster backend shows no visible gain.

Goal: 100 % WebGPU, **with no WebGL fallback**. The canvas 2D automata stay reachable by URL, as today. A **steps per frame** setting (`requestAnimationFrame`) makes the gains visible and measurable. 3D is out of scope and follows [webgpu-3d.md](webgpu-3d.md).

## Approach

Raw WebGPU, with no new runtime dependency.

### 0. Benchmark harness, on WebGL first (baseline)

Without this step there is nothing to compare against. Do it **before** any conversion, in its own commit.

- Add a public bench API to `Automaton2DWebGL`: `stepMany(n)`, `draw()`, `finish(): Promise<void>`. On WebGL, `finish()` calls `gl.finish()` and reads back 1 px to force synchronization.
- Add `bench.html` and `bench/index.ts`. `bun run dev` serves them at `/bench.html`, so the build config does not change. The page creates each automaton at a fixed size (1920×1080, 1 px cells, fixed palette), runs the measurements (see "Measuring"), and shows a table plus JSON to copy.
- Record the results in `docs/webgpu-2d-bench.md` (WebGL2 column).

### 1. WebGPU foundation

- New `utils/gpuDevice.ts`. `getGpuDevice()` caches the adapter and device at module level, so a resize does not request a new device. It reports `device.lost` and `uncapturederror` to Sentry and sets `gpu.vendor` / `gpu.architecture` Sentry tags from `adapter.info`. When `navigator.gpu` is missing, it shows a "WebGPU required" message in place of the canvas and sends a `captureMessage`.
- Rename `2d-webgl/` to `2d-webgpu/`, `automaton2d-webgl.ts` to `automaton2d-webgpu.ts`, `Automaton2DWebGL` to `Automaton2DWebGPU`, `CCA2DWebGL` to `CCA2DWebGPU`, and so on.
- **Async init.** The constructor does only synchronous work. An `async init()` gets the device, configures `canvas.getContext("webgpu")` with `navigator.gpu.getPreferredCanvasFormat()` and creates the pipelines. `Automaton.create()` (`core/Automaton.ts`) does `const a = new X(...); await a.init(); return a`.

### 2. Base class (`automaton2d-webgpu.ts`)

- **State.** Two `array<u32>` storage buffers, one u32 per cell. Ids are integers with no float encoding. Row 0 is the top row, which removes the `height - 1 - y` flip in Conway and Langton.
- **Simulation.** A compute pipeline with `@workgroup_size(8, 8)`. Neighbors wrap with `%` on integer coordinates. Two bind groups are created up front (A→B and B→A), so a frame looks up no uniforms.
- **Uniforms.** One buffer `{width, height, colorsCount, param}`, written once. Entropy needs a new seed every step: a seed buffer read through a _dynamic offset_ (256-byte aligned) gives each step of a frame its own seed.
- **Display.** A render pipeline draws a fullscreen triangle from `@builtin(vertex_index)`, with no vertex buffer. The fragment shader computes `cell = floor(pos.xy / cellSize)`, reads the id from the storage buffer and the color from an `array<vec4f>` palette (storage or uniform), filled from `pickColors` (`utils/pickColors.ts`).
- **Loop.** `requestAnimationFrame`. Each frame encodes N `dispatchWorkgroups` that alternate bind groups, then one render pass, in **a single `queue.submit`**. Each dispatch is its own usage scope, so the steps run in order. `start(intervalMs, maxIterations)` keeps its signature (`core/Automaton.ts`): WebGPU classes ignore `intervalMs`, and `maxIterations` counts steps.
- **Subclasses.** `getComputeSource(): string` (WGSL) replaces `getSimFragSource()`. `getParams()` replaces `setSimUniforms()`.
- **Cleanup.** `clear()` keeps today's behavior: fill with 0 and stop the loop. A new `dispose()` cancels the animation frame, calls `buffer.destroy()` and `context.unconfigure()`. `Automaton.cleanup()` calls `dispose()` when it exists.

### 3. Port the rules, one at a time

Translate each GLSL shader to integer WGSL. Suggested order: **CCA** (the default), then **Conway**, **Immigration**, **Quad-Life**, **Entropy** (same `lowbias32` hash, `counts: array<u32, 10>`), and **Langton** last.

- **Conway.** `paintCell` and `placePatternRandomly` write straight into the current buffer with `queue.writeBuffer`: 4 bytes per cell, or one write per row for a pattern. `syncStateFromGpu` goes away, so there is **no readback at all**.
- **Langton.** Runs entirely on the GPU. A `@workgroup_size(1)` compute shader loops over K ant steps on **one** state buffer, updated in place, with no ping-pong. The ant `{x, y, dx, dy}` lives in a small storage buffer. `readPixels` goes away, along with the duplicated `createProgram`.

### 4. Steps per frame setting (Tweakpane)

- New `stepsPerFrame` setting in `types/Settings.ts`. A `setStepsPerFrame(n)` method on the base changes it live, without a reset.
- A slider in `ui/controls.ts` for all six automata: 1–64 for the parallel rules, 1–100,000 for Langton (logarithmic or coarse steps).
- Defaults stay close to today's look at 60 fps: 1 for Life and CCA (40 steps/s today), about 5 for Langton (about 250 steps/s today).

### 5. Routes, settings, docs

- Rename the `*-webgl` ids to `*-webgpu` in `VALID_ALGOS` (`utils/getAlgorithmFromRoute.ts`), in the `switch` of `core/Automaton.ts`, in the options and `switch` statements of `ui/controls.ts`, and in the `set*WebglBlades` names. **The old `-webgl` URLs stay valid as aliases** and resolve to `-webgpu`, so shared links keep working. The default becomes `cca-2D-webgpu`.
- Rename `webglResolution` to `webgpuResolution` (Settings, controls, factory).
- Update `AGENTS.md` (tree, rendering, table, "Adding an algorithm") and `README.md`. Note in `webgpu-3d.md` that the shared `getGpuDevice()` now exists.
- `bun run check`, then `bun run build`.

## Code shared with 3D

The [3D plan](webgpu-3d.md), not started yet, uses Three.js `WebGPURenderer` and TSL compute shaders, while 2D uses raw WebGPU. They share little code, on purpose: 3D needs a scene, cameras, an `InstancedMesh` and OrbitControls, and 2D needs only a compute pass and a quad. Only what truly overlaps is shared, with no common abstraction layer:

- **`utils/gpuDevice.ts`**: a single device, with Sentry on `device.lost` and `uncapturederror`, the GPU tags and the "WebGPU required" message. It is built so it can be passed to `new WebGPURenderer({ device })`. Check that the installed Three.js version accepts this when 3D starts. If it does not, 3D reuses only the Sentry helpers and the detection.
- **`utils/wgsl/hash.ts`**: the `lowbias32` hash as a WGSL string. Entropy 2D uses it, and Entropy 3D can reuse it for its random tie-break through TSL's `wgslFn`.
- **`utils/gpuPalette.ts`**: turns `pickColors()` output into a `Float32Array` of `vec4f`, for the 2D palette and the 3D color buffer.
- **The `bench/` page**: extends to the 3D automata (fps and ms per step by cube size, as step 0 of the 3D plan asks).

Not shared: the rules. The neighborhoods differ (8 vs 26), so does the state layout (2D vs flattened 3D), and so does the language (WGSL vs TSL).

## Implementation notes

Where the code differs from the steps above, and why:

- **Grid size as `override` constants, not a uniform buffer.** `width`, `height`, `colorsCount`, `param` and `cellSize` are WGSL `override` constants set when each pipeline is created (`gridConstants()`). The compiler then treats them as constants: about 30 % faster than reading a uniform, and one buffer fewer. Rules read `colorsCount` and `param` directly.
- **Wrap without modulo, 32×8 workgroups.** `cell()` wraps with two `select` instead of `%`: two integer modulos per axis and neighbor were the main cost, 2.5× slower. Workgroups of 32×8 cells read rows faster than 8×8.
- **No workgroup tiling.** We tried it: it was slower than direct reads, because the cost is not memory bandwidth.
- **`maxIterations` counts frames, not steps.** Counting steps would end a fast Langton run after a fraction of a second.
- **WebGL `finish()` waits on a fence.** `gl.finish()` plus a 1 px readback of the screen did not wait for the offscreen simulation draws, and overstated WebGL throughput about 2×.
- **Rule parity** was checked outside the repo: headless Chrome, a 61×47 grid, 100 steps (11,000 for Langton), GPU output read back and compared cell by cell with a JS port of each rule, Entropy's hash included. All six matched exactly.

First numbers, headless Chrome on an Apple M5 Pro, 1920×1080, best of 3 runs with a fence on both sides. They are not the reference measurements (the GPU runs differently headless), but they show the direction:

| Steps/s              | WebGL2 | WebGPU    |
| -------------------- | ------ | --------- |
| CCA                  | 13,500 | 15,700    |
| Conway               | 14,300 | 16,200    |
| Entropy              | 2,000  | 2,400     |
| Langton              | 2,900  | 2,200,000 |
| Conway click latency | 26 ms  | 0.4 ms    |

## Expected benefits

| Area                             | Today (WebGL2)                                                      | Expected (WebGPU)                                                                                |
| -------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Langton, steps/s                 | about 250 (one synchronous readback per step)                       | 10⁵–10⁶+ (loop on the GPU, no readback). **The biggest gain.**                                   |
| Conway, click or pattern latency | whole-grid readback (tens of ms at 1080p)                           | < 1 ms (`writeBuffer` of a few bytes)                                                            |
| Parallel rules, throughput       | 1 step per draw, GL calls every step                                | about the same GPU cost per step (×1 to ×2), but N steps per submit, so many more useful steps/s |
| CPU per frame (main thread)      | dozens of GL calls and uniform lookups                              | a handful of calls, bind groups created up front                                                 |
| Exactness                        | id encoded as normalized R8, rounded with `floor(v*N+0.5)`          | exact `u32` ids                                                                                  |
| Leaks                            | one orphaned WebGL context per resize ("too many contexts" warning) | explicit `dispose()`, shared device                                                              |
| Code                             | duplicated `createProgram`, verbose GL plumbing                     | declarative pipelines, fewer lines                                                               |

What does not change: the cost per step of a 3×3 stencil read from a texture stays close, because GPUs already serve it well from cache. Try workgroup shared-memory tiling only after measuring, and only if Entropy or CCA turn out to be bandwidth-bound.

## Measuring

Run the same `/bench.html` page before and after. Fixed conditions: 1920×1080, 1 px cells, same machine, stable Chrome, tab in the foreground, on mains power. Run 3 times and keep the median. Record the browser and the GPU.

1. **Raw throughput** (cells·steps/s): 10 warm-up frames, then `stepMany(1000)` and `await finish()`. Report steps/s and ms per step. Synchronize with `device.queue.onSubmittedWorkDone()` on WebGPU, and with `gl.finish()` plus a 1 px `readPixels` on WebGL.
2. **Steps per frame sustainable at 60 fps**: raise N while the median frame time (between two animation frames) stays ≤ 16.7 ms over 120 frames.
3. **CPU per frame**: `performance.now()` around one frame's JS (encoding and submit, or GL calls), median and p95.
4. **Langton**: steps/s over 5 s.
5. **Conway click latency**: 100 simulated `paintCell` calls, time until `finish()` after display.
6. **Leaks**: 30 `reset()` calls in a row. Count console warnings and compare GPU memory before and after (Chrome task manager, "GPU memory" column).
7. _(optional)_ Exact GPU time with the `timestamp-query` feature when the adapter offers it. Skip it otherwise: Chrome quantizes it without a flag.
8. **Production**: Sentry tracks `device.lost`, `uncapturederror` and the `requestAdapter` failure rate (with the GPU tag), to see which users lack WebGPU.

Results go in `docs/webgpu-2d-bench.md`, with one WebGL2 / WebGPU / ratio row per automaton.

## Testing

- `bun run check` and `bun run build` pass.
- `bun run dev`: on each `*-webgpu` route (and its `*-webgl` alias), compare with the canvas version of the same rule. Conway shows gliders, and a click sets the cell under the cursor, not flipped in y. Langton's highway appears after about 10,000 steps. Also check the palette, resize, Clear, Reset, Start and the steps per frame slider.
- Rule parity: on a small deterministic grid (for example 64×64 with a fixed seed), compare N WebGPU steps, read back with `mapAsync` in the bench only, against the matching canvas version in `2d/`, cell by cell. This covers CCA, Conway, Immigration, Quad-Life and Langton. Entropy breaks ties at random, so only check grids without ties.
- Browsers: Chrome and Edge, Safari 26+, Firefox with WebGPU on. Without WebGPU, the "WebGPU required" message appears and nothing crashes.
- Run the bench page and fill in `docs/webgpu-2d-bench.md`.

## Key files

- `2d-webgl/*` → `2d-webgpu/*` (base and six rules)
- `core/Automaton.ts`, `main.ts`, `ui/controls.ts`, `types/Settings.ts`, `utils/getAlgorithmFromRoute.ts`
- New: `utils/gpuDevice.ts`, `utils/gpuPalette.ts`, `utils/wgsl/hash.ts`, `bench.html`, `bench/index.ts`, `docs/webgpu-2d-bench.md`
- `AGENTS.md`, `README.md`, `docs/webgpu-3d.md`
- `package.json`: add `@webgpu/types` as a dev dependency, and reference it in `tsconfig.json` (`types` or `lib`)
