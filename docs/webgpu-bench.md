# Bench: WebGL2 vs WebGPU

How to run: `bun run dev`, open the page below, click Run. Each page shows a table and a JSON report.

## 2D automata

Page: `/bench.html`.

- WebGL2 baseline: check out the commit `bench: measure the WebGL 2D automata`, the last one before the WebGPU conversion.
- WebGPU: any later commit.

Fixed conditions: 1920×1080, 1 px cells, same machine, stable Chrome, tab in the foreground, on mains power, median of 3 runs.

What each column measures:

- **Throughput**: 10 warm-up frames, then `stepMany(1000)` and `await finish()`. Langton runs batches for 5 s instead. `finish()` waits on `device.queue.onSubmittedWorkDone()` on WebGPU, and on a fence (`fenceSync` + `clientWaitSync`) on WebGL2.
- **Max steps per frame at 60 fps**: N doubles while the median frame time (between two animation frames) stays ≤ 16.7 ms over 120 frames.
- **CPU per frame**: `performance.now()` around one frame's JS (encoding and submit, or GL calls), median and p95.
- **Conway click latency**: 100 simulated clicks, time until `finish()` after the draw.
- **Leaks**: 30 resets in a row. The page counts lost contexts; read GPU memory in the Chrome task manager ("GPU memory" column).

Machine: Apple M5 Pro (macOS) · Browser: Chrome 156 · GPU: Apple M5 Pro (WebGL2 through ANGLE Metal, WebGPU on metal-3) · 2026-12-29

### Throughput (steps/s)

| Algorithm   | WebGL2 | WebGPU    | Ratio |
| ----------- | ------ | --------- | ----- |
| CCA         | 14,556 | 18,416    | 1.27× |
| Conway      | 14,327 | 17,794    | 1.24× |
| Immigration | 11,806 | 15,221    | 1.29× |
| Quad-Life   | 8,584  | 9,551     | 1.11× |
| Entropy     | 3,161  | 3,810     | 1.21× |
| Langton     | 4,066  | 3,265,000 | 803×  |

### Max steps per frame at 60 fps

| Algorithm   | WebGL2     | WebGPU     | Ratio  |
| ----------- | ---------- | ---------- | ------ |
| CCA         | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Conway      | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Immigration | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Quad-Life   | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Entropy     | 32         | ≥ 64 (cap) | ≥ 2×   |
| Langton     | 64         | 65,536     | 1,024× |

### CPU per frame, ms (median / p95)

| Algorithm   | WebGL2    | WebGPU    |
| ----------- | --------- | --------- |
| CCA         | 0.0 / 0.1 | 0.1 / 0.2 |
| Conway      | 0.1 / 0.2 | 0.1 / 0.2 |
| Immigration | 0.1 / 0.1 | 0.1 / 0.2 |
| Quad-Life   | 0.1 / 0.1 | 0.1 / 0.2 |
| Entropy     | 0.0 / 0.2 | 0.1 / 0.2 |
| Langton     | 1.0 / 1.4 | 0.2 / 0.2 |

### Other

| Measure                                          | WebGL2 | WebGPU |
| ------------------------------------------------ | ------ | ------ |
| Conway click latency (ms, median)                | 24.7   | 0.6    |
| Lost contexts after 30 resets                    | 0      | 0      |
| GPU memory after 30 resets (Chrome task manager) |        |        |

The bench caps the parallel rules at 64 steps per frame. Except for Entropy on WebGL2, they reach it on both backends while still under 16.7 ms, so the bench cannot rank them. Langton on WebGPU stops at 65,536 because the next doubling passes its cap of 100,000.

### Reading

- Langton is the main gain: ~800× the throughput, ~1,000× the steps per frame, and 5× less CPU per frame, because the per-step `readPixels` is gone.
- A Conway click goes from 24.7 ms to 0.6 ms (~40×), because the grid readback is gone.
- The parallel rules gain 11–29% per step. That is in line with the plan's ×1–×2, since a 3×3 stencil costs about the same on both APIs.
- CPU per frame stays at 0.1–0.2 ms for the parallel rules on both backends. It is too small to tell them apart at `performance.now()` resolution.
- Neither backend lost a context over 30 resets.

## 3D automata

Page: `/bench-3d.html`.

- WebGL2 baseline: check out the commit `bench: measure the WebGL 3D automata`, the last one before the WebGPU conversion.
- WebGPU: any later commit.

Fixed conditions: 1920×1080 canvas, same machine, stable Chrome, tab in the foreground, on mains power, median of 3 runs. Conway 3D lives on the `conway3D` branch and is not measured.

What each column measures:

- **ms/step**: median time of one simulation step (10 steps). On WebGL2 it is the CPU simulation, including the copy of the changed colors into the instance buffer. On WebGPU it runs until `finish()` resolves, since the step is a compute shader.
- **ms/draw**: median time of one frame, from `render()` until the GPU is done (30 frames, each after a step, so it includes the color upload).
- **fps at 12 updates/s**: animation frames per second over 3 s while the automaton runs at the app's rate (`ui/controls.ts`). The tables below were measured at 12 updates/s; the app now runs at 20, and the page measures that rate and adds 128³.

Caveat on the tables below: the render loop kept running during the ms/step and ms/draw timings, and `finish()` also waited for its frames. The WebGL2 ms/step is unaffected (a synchronous CPU step), but the WebGPU ms/step and both ms/draw columns are overstated. The page now pauses the loop while it times; with it, a WebGPU step takes about 1 ms at every size up to 128³ (headless).

Machine: Apple M5 Pro (macOS), 120 Hz display · Browser: Chrome 156 · GPU: Apple M5 Pro (WebGL2 through ANGLE Metal, WebGPU on metal-3) · 2026-12-29

### ms per step

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  | 2.8    | 1.0    | 2.8×  |
| CCA 3D     | 60³  | 15.0   | 1.8    | 8.3×  |
| CCA 3D     | 100³ | 68.5   | 7.0    | 9.8×  |
| Entropy 3D | 30³  | 2.6    | 1.8    | 1.4×  |
| Entropy 3D | 60³  | 11.4   | 1.9    | 6.0×  |
| Entropy 3D | 100³ | 53.3   | 6.4    | 8.3×  |

### ms per draw

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  | 4.8    | 3.0    | 1.6×  |
| CCA 3D     | 60³  | 4.5    | 4.0    | 1.1×  |
| CCA 3D     | 100³ | 23.4   | 10.5   | 2.2×  |
| Entropy 3D | 30³  | 5.0    | 3.0    | 1.7×  |
| Entropy 3D | 60³  | 4.3    | 3.9    | 1.1×  |
| Entropy 3D | 100³ | 22.4   | 10.1   | 2.2×  |

### fps at 12 updates/s

| Algorithm  | Cube | WebGL2 | WebGPU |
| ---------- | ---- | ------ | ------ |
| CCA 3D     | 30³  | 120    | 120    |
| CCA 3D     | 60³  | 114    | 120    |
| CCA 3D     | 100³ | 62     | 120    |
| Entropy 3D | 30³  | 120    | 120    |
| Entropy 3D | 60³  | 117    | 120    |
| Entropy 3D | 100³ | 75     | 120    |

At 100³ the CPU step (53–69 ms) costs 2–3× the draw (22–23 ms), and it is what drops the frame rate. The simulation is the bottleneck, so step 1 goes ahead. The draw alone already exceeds a 60 fps frame at 100³: it will be the next limit.

With WebGPU, a step at 100³ takes 6–7 ms instead of 53–69 ms (8–10×), and drawing takes 10 ms instead of 22–23 ms (2.2×), since the colors no longer go up from the CPU. Every size now holds the display's 120 fps at the app's 12 updates/s. Drawing is now the larger cost at every size.

### WebGPU at 20 updates/s, render loop paused while timing

Same machine and browser, cubes up to 128³ (`bench: pause the 3D render loop while timing`).

| Algorithm  | Cube | ms/step | ms/draw | fps at 20 updates/s |
| ---------- | ---- | ------- | ------- | ------------------- |
| CCA 3D     | 30³  | 1.0     | 1.8     | 120                 |
| CCA 3D     | 60³  | 1.0     | 5.7     | 120                 |
| CCA 3D     | 100³ | 1.0     | 6.0     | 120                 |
| CCA 3D     | 128³ | 1.1     | 11.0    | 103                 |
| Entropy 3D | 30³  | 1.0     | 2.1     | 120                 |
| Entropy 3D | 60³  | 1.0     | 5.6     | 120                 |
| Entropy 3D | 100³ | 1.0     | 6.0     | 120                 |
| Entropy 3D | 128³ | 1.2     | 10.5    | 109                 |

A step costs about 1 ms at every size, mostly the round trip to the GPU: against the 53–69 ms CPU step of WebGL2 at 100³, that is over 50×. Drawing sets the frame rate: 6 ms at 100³ holds 120 fps, and 10.5–11 ms at 128³ gives 103–109 fps.
