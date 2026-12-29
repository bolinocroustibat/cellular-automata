# Plan: WebGPU for the 3D automata

Status: steps 0–2 done for CCA 3D and Entropy 3D. Step 3 waits for Conway 3D (branch `conway3D`) to reach `main`. Step 4 is done: the cube size goes up to 128 (from 100), and the update rate stays at 12 per second. Measurements in [webgpu-3d-bench.md](webgpu-3d-bench.md).

Implementation notes:

- Steps 1 and 2 were done together: the intermediate renderer switch with CPU simulation would have been thrown away.
- After each step, the next state is copied into the current one by a second compute pass, instead of swapping buffers. The cubes then always read the same buffer. The copy is cheap next to the rule.
- The 26 neighbors are unrolled at graph build time in TypeScript, so the TSL has no loops. Entropy also unrolls its per-color counts (at most 10 colors).
- The palette is converted with `THREE.Color` into the working color space, as before, so `paletteToFloat32()` (raw sRGB) is not used.
- `WebGPURenderer` gets `alpha: false` to keep the black background of `WebGLRenderer`.
- Opening `/cca-3D` or `/entropy-3D` directly passed no color count, so the cube had no colors and showed nothing. The factory now defaults to the controls' values (5 colors, threshold 4).
- At 128³ (headless), a draw takes 20–22 ms and a step 23–25 ms, so about 45 fps. 150³ would have cost about 3.4× the 100³ draw.
- Parity was checked outside the repo: 0 different cells over 20 steps against JS replicas of the CPU rules (CCA with thresholds 4 and 7, Entropy with 4 and 10 colors, hash replicated).

## Why

The 3D automata (`3d/`) simulate on the CPU and draw with `THREE.WebGLRenderer`. The state is a flat `Uint8Array` drawn as one `InstancedMesh`.

Measured CPU time per step at 100³ (headless, Bun):

| Automaton                     | Per step           |
| ----------------------------- | ------------------ |
| Conway 3D (branch `conway3D`) | 26.6 ms            |
| Entropy 3D                    | 68.6 ms            |
| CCA 3D                        | ~85 ms (estimated) |

### What WebGPU speeds up

- **Simulation.** A compute shader over 1M cells should take about 1 ms or less. This frees the main thread and allows larger cubes or more steps per second.
- **CPU-to-GPU uploads.** Each step currently uploads instance colors, plus matrices for Conway. With the state in a GPU storage buffer, the material reads colors and visibility directly and nothing crosses over.

### What it does not change

- **Drawing semi-transparent cubes.** Up to 12M overlapping translucent triangles per frame at 100³ is a fill-rate cost, the same in WebGL and WebGPU. If drawing is the bottleneck, the fix is elsewhere: fewer faces, points, or another rendering technique.

## Approach

Use Three.js `WebGPURenderer` with TSL compute shaders, not raw WebGPU:

- Keep the scene, `InstancedMesh`, OrbitControls and rotation.
- Import from `three/webgpu`. Write the rules in TSL, which compiles to WGSL.
- 100 % WebGPU, no WebGL fallback. `WebGPURenderer` falls back to WebGL 2 on its own when WebGPU is missing, so this has to be blocked. Check WebGPU support with the shared `getGpuDevice()` before creating the renderer, show the "WebGPU required" message when it is missing, and do not create the renderer.
- The 2D automata now run on WebGPU, and this plan can reuse a few of their pieces: the shared device `getGpuDevice()` in `utils/gpuDevice.ts` (to pass to `new WebGPURenderer({ device })`; it also reports device loss to Sentry), `showWebGPURequired()` for the notice, `LOWBIAS32_WGSL` in `utils/wgsl/hash.ts` for Entropy's tie-break (through TSL's `wgslFn`), `paletteToFloat32()` in `utils/gpuPalette.ts`, and the `bench/` page. The rules themselves are not shared.

## Steps

### 0. Measure in the browser (< 1 h)

The page is `/bench-3d.html`; results go in [webgpu-3d-bench.md](webgpu-3d-bench.md).

FPS and ms per step at 30³, 60³ and 100³ for CCA 3D, Entropy 3D and Conway 3D. This decides whether the bottleneck is simulation (WebGPU helps) or drawing (it does not). Stop here if drawing dominates.

### 1. Switch the renderer (~½ day)

- Replace `THREE.WebGLRenderer` with `WebGPURenderer` from `three/webgpu`, keeping CPU simulation.
- `WebGPURenderer` needs `await renderer.init()`. `Automaton.create()` is already async, but the `Automaton3D` constructor is not: add an `init()` the factory awaits.
- Check visual parity (colors, opacity, transparency). Check that the renderer really uses the WebGPU backend (`renderer.backend.isWebGPUBackend`) and never falls back to WebGL 2.
- `clear()` must dispose the renderer, geometry and material.
- Report device loss to Sentry.

### 2. Move the state to the GPU (2–3 days with step 3)

- Two storage buffers (current and next), swapped each step.
- One compute shader per rule: CCA 3D, Entropy 3D, Conway 3D. Neighbors wrap on every axis.
- Entropy's random tie-break needs a hash-based RNG in the shader (seeded by cell index and step).
- The material reads each instance's color from the state buffer.
- Validate each shader against the CPU version on small cubes, one algorithm at a time, starting with CCA 3D. Once a rule is validated, delete its CPU simulation: it is not kept as a fallback.

### 3. Hide dead cells on the GPU (Conway)

- Simple version: the vertex shader collapses dead instances to zero size.
- Faster version: compact live cells with an atomic counter and draw indirectly, like today's CPU packing. Check atomics and indirect draw support in Three.js 0.186 first.

### 4. Raise the limits

Increase the cube size range and update rate based on the step 0 and step 2 measurements.

## Testing

Chrome, Safari and Firefox with WebGPU on. Without WebGPU, the "WebGPU required" message appears, nothing crashes, and nothing renders through WebGL.
