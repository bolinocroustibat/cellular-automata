# Bench: 2D automata, WebGL2 vs WebGPU

How to run: `bun run dev`, open `/bench.html`, click Run. The page shows a table and a JSON report.

- WebGL2 baseline: check out the commit `bench: measure the WebGL 2D automata`, the last one before the WebGPU conversion.
- WebGPU: any later commit.

Fixed conditions: 1920×1080, 1 px cells, same machine, stable Chrome, tab in the foreground, on mains power, median of 3 runs. See [webgpu-2d.md](webgpu-2d.md), "Measuring", for what each column means.

Machine: _to fill_ · Browser: _to fill_ · GPU: _to fill_

## Throughput (steps/s)

| Algorithm   | WebGL2 | WebGPU | Ratio |
| ----------- | ------ | ------ | ----- |
| CCA         |        |        |       |
| Conway      |        |        |       |
| Immigration |        |        |       |
| Quad-Life   |        |        |       |
| Entropy     |        |        |       |
| Langton     |        |        |       |

## Max steps per frame at 60 fps

| Algorithm   | WebGL2 | WebGPU | Ratio |
| ----------- | ------ | ------ | ----- |
| CCA         |        |        |       |
| Conway      |        |        |       |
| Immigration |        |        |       |
| Quad-Life   |        |        |       |
| Entropy     |        |        |       |
| Langton     |        |        |       |

## CPU per frame, ms (median / p95)

| Algorithm   | WebGL2 | WebGPU |
| ----------- | ------ | ------ |
| CCA         |        |        |
| Conway      |        |        |
| Immigration |        |        |
| Quad-Life   |        |        |
| Entropy     |        |        |
| Langton     |        |        |

## Other

| Measure                                          | WebGL2 | WebGPU |
| ------------------------------------------------ | ------ | ------ |
| Conway click latency (ms, median)                |        |        |
| Lost contexts after 30 resets                    |        |        |
| GPU memory after 30 resets (Chrome task manager) |        |        |
