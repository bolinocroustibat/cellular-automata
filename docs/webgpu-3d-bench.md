# Bench: 3D automata, WebGL2 vs WebGPU

How to run: `bun run dev`, open `/bench-3d.html`, click Run. The page shows a table and a JSON report.

- WebGL2 baseline: check out the commit `bench: measure the WebGL 3D automata`, the last one before the WebGPU conversion.
- WebGPU: any later commit.

Fixed conditions: 1920×1080 canvas, same machine, stable Chrome, tab in the foreground, on mains power, median of 3 runs. Conway 3D lives on the `conway3D` branch and is not measured.

What each column measures:

- **ms/step**: median time of one simulation step (10 steps). On WebGL2 it is the CPU simulation, including the copy of the changed colors into the instance buffer. On WebGPU it runs until `finish()` resolves, since the step is a compute shader.
- **ms/draw**: median time of one frame, from `render()` until the GPU is done (30 frames, each after a step, so it includes the color upload).
- **fps at 12 updates/s**: animation frames per second over 3 s while the automaton runs at the app's rate (`ui/controls.ts`).

Machine: Apple M5 Pro (macOS), 120 Hz display · Browser: Chrome 156 · GPU: Apple M5 Pro (WebGL2 through ANGLE Metal, WebGPU on metal-3) · 2026-12-29

## ms per step

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  | 2.8    | 1.0    | 2.8×  |
| CCA 3D     | 60³  | 15.0   | 1.8    | 8.3×  |
| CCA 3D     | 100³ | 68.5   | 7.0    | 9.8×  |
| Entropy 3D | 30³  | 2.6    | 1.8    | 1.4×  |
| Entropy 3D | 60³  | 11.4   | 1.9    | 6.0×  |
| Entropy 3D | 100³ | 53.3   | 6.4    | 8.3×  |

## ms per draw

| Algorithm  | Cube | WebGL2 | WebGPU | Ratio |
| ---------- | ---- | ------ | ------ | ----- |
| CCA 3D     | 30³  | 4.8    | 3.0    | 1.6×  |
| CCA 3D     | 60³  | 4.5    | 4.0    | 1.1×  |
| CCA 3D     | 100³ | 23.4   | 10.5   | 2.2×  |
| Entropy 3D | 30³  | 5.0    | 3.0    | 1.7×  |
| Entropy 3D | 60³  | 4.3    | 3.9    | 1.1×  |
| Entropy 3D | 100³ | 22.4   | 10.1   | 2.2×  |

## fps at 12 updates/s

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
