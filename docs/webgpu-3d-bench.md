# Bench: 3D automata, WebGL2 vs WebGPU

How to run: `bun run dev`, open `/bench-3d.html`, click Run. The page shows a table and a JSON report.

- WebGL2 baseline: check out the commit `bench: measure the WebGL 3D automata`, the last one before the WebGPU conversion.
- WebGPU: any later commit.

Fixed conditions: 1920×1080 canvas, same machine, stable Chrome, tab in the foreground, on mains power, median of 3 runs. Conway 3D lives on the `conway3D` branch and is not measured.

What each column measures:

- **ms/step**: median time of one simulation step (10 steps). On WebGL2 it is the CPU simulation, including the copy of the changed colors into the instance buffer.
- **ms/draw**: median time of one frame, from `render()` until the GPU is done (30 frames, each after a step, so it includes the color upload).
- **fps at 12 updates/s**: animation frames per second over 3 s while the automaton runs at the app's rate (`ui/controls.ts`).

Machine: _to fill_ · Browser: _to fill_ · GPU: _to fill_

## ms per step

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  |        |        |       |
| CCA 3D     | 60³  |        |        |       |
| CCA 3D     | 100³ |        |        |       |
| Entropy 3D | 30³  |        |        |       |
| Entropy 3D | 60³  |        |        |       |
| Entropy 3D | 100³ |        |        |       |

## ms per draw

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  |        |        |       |
| CCA 3D     | 60³  |        |        |       |
| CCA 3D     | 100³ |        |        |       |
| Entropy 3D | 30³  |        |        |       |
| Entropy 3D | 60³  |        |        |       |
| Entropy 3D | 100³ |        |        |       |

## fps at 12 updates/s

| Algorithm  | Cube | WebGL2 | WebGPU |
| ---------- | ---- | ------ | ------ |
| CCA 3D     | 30³  |        |        |
| CCA 3D     | 60³  |        |        |
| CCA 3D     | 100³ |        |        |
| Entropy 3D | 30³  |        |        |
| Entropy 3D | 60³  |        |        |
| Entropy 3D | 100³ |        |        |
