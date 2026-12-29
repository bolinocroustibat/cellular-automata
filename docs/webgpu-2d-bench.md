# Bench: 2D automata, WebGL2 vs WebGPU

How to run: `bun run dev`, open `/bench.html`, click Run. The page shows a table and a JSON report.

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

## Throughput (steps/s)

| Algorithm   | WebGL2 | WebGPU    | Ratio |
| ----------- | ------ | --------- | ----- |
| CCA         | 14,556 | 18,416    | 1.27× |
| Conway      | 14,327 | 17,794    | 1.24× |
| Immigration | 11,806 | 15,221    | 1.29× |
| Quad-Life   | 8,584  | 9,551     | 1.11× |
| Entropy     | 3,161  | 3,810     | 1.21× |
| Langton     | 4,066  | 3,265,000 | 803×  |

## Max steps per frame at 60 fps

| Algorithm   | WebGL2     | WebGPU     | Ratio  |
| ----------- | ---------- | ---------- | ------ |
| CCA         | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Conway      | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Immigration | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Quad-Life   | ≥ 64 (cap) | ≥ 64 (cap) | –      |
| Entropy     | 32         | ≥ 64 (cap) | ≥ 2×   |
| Langton     | 64         | 65,536     | 1,024× |

## CPU per frame, ms (median / p95)

| Algorithm   | WebGL2    | WebGPU    |
| ----------- | --------- | --------- |
| CCA         | 0.0 / 0.1 | 0.1 / 0.2 |
| Conway      | 0.1 / 0.2 | 0.1 / 0.2 |
| Immigration | 0.1 / 0.1 | 0.1 / 0.2 |
| Quad-Life   | 0.1 / 0.1 | 0.1 / 0.2 |
| Entropy     | 0.0 / 0.2 | 0.1 / 0.2 |
| Langton     | 1.0 / 1.4 | 0.2 / 0.2 |

## Other

| Measure                                          | WebGL2 | WebGPU |
| ------------------------------------------------ | ------ | ------ |
| Conway click latency (ms, median)                | 24.7   | 0.6    |
| Lost contexts after 30 resets                    | 0      | 0      |
| GPU memory after 30 resets (Chrome task manager) |        |        |

The bench caps the parallel rules at 64 steps per frame. Except for Entropy on WebGL2, they reach it on both backends while still under 16.7 ms, so the bench cannot rank them. Langton on WebGPU stops at 65,536 because the next doubling passes its cap of 100,000.

## Reading

- Langton is the main gain: ~800× the throughput, ~1,000× the steps per frame, and 5× less CPU per frame, because the per-step `readPixels` is gone.
- A Conway click goes from 24.7 ms to 0.6 ms (~40×), because the grid readback is gone.
- The parallel rules gain 11–29% per step. That is in line with the plan's ×1–×2, since a 3×3 stencil costs about the same on both APIs.
- CPU per frame stays at 0.1–0.2 ms for the parallel rules on both backends. It is too small to tell them apart at `performance.now()` resolution.
- Neither backend lost a context over 30 resets.
