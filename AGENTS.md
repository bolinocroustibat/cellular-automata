# Cellular Automata

Generative animated art app: 1D, 2D, and 3D cellular automata in TypeScript with Vite.

## Tech stack

- Runtime: Bun
- Build: Vite
- Language: TypeScript
- UI: vanilla JS, Canvas API, Tweakpane
- Color: Chroma.js
- 3D: Three.js (`WebGPURenderer`, rules in TSL)
- Errors: Sentry
- Lint and format: Biome

## Commands

- `bun run dev` — development server
- `bun run build` — production build
- `bun run preview` — preview the production build
- `bun run check` — lint and format with Biome

## Architecture

`Automaton` in `core/Automaton.ts` is a factory. `create()` switches on `settings.algo` and returns the matching class. The dimension bases do not extend `Automaton`; they stay compatible with it by implementing `clear()` and `start()`.

```
Automaton1D
├── CCA1D
├── Rule30
├── Rule90
└── Rule110
Automaton2D
├── CCA2D
├── ConwayAutomaton
│   ├── ImmigrationAutomaton
│   └── QuadLifeAutomaton
├── LangtonAutomaton
└── EntropyAutomaton
Automaton2DWebGPU
├── CCA2DWebGPU
├── Conway2DWebGPU
├── Immigration2DWebGPU
├── QuadLife2DWebGPU
├── Entropy2DWebGPU
└── Langton2DWebGPU
Automaton3D
├── CCA3D
└── Entropy3D
```

Each base owns setup, state, and the animation loop. Subclasses implement:

- 1D: `update(line)`
- 2D canvas: `updateState()`
- 2D WebGPU: `getComputeSource()` (WGSL that defines `fn rule(x: i32, y: i32) -> u32`; read neighbors with `cell(x, y)`), and `getParam()` for an optional parameter
- 3D: `rule(current, neighbors)`, a TSL expression that returns the next color id from the cell's id and its 26 neighbors' ids

Data flow:

1. Init: `main.ts` → `Automaton.create()` → specific class
2. Controls: Tweakpane → settings → `reset()` in `main.ts` → new automaton
3. Tick: timer → update method → render. 2D WebGPU uses `requestAnimationFrame` instead: each frame runs "steps per frame" steps and one draw in a single submit

2D WebGPU and 3D automata need `await init()` after the constructor. `Automaton.create()` does it. They share one device from `getGpuDevice()` in `utils/gpuDevice.ts`, which reports device loss and GPU errors to Sentry. Without WebGPU, `Automaton.create()` shows the "WebGPU required" notice from the same file. There is no WebGL fallback.

`reset()` replaces the canvas element. A canvas keeps a single context for its lifetime, so switching between 2D and WebGPU needs a fresh element.

Rendering:

- 1D: canvas, one pixel per cell, drawn line by line
- 2D canvas: grid of squares. Conway, Immigration, Quad Life, and Langton have a resolution slider (default 2px); CCA and Entropy use one cell per pixel
- 2D WebGPU: compute shader simulation for CCA, Conway, Immigration, Quad Life, Entropy, and Langton. Conway, Immigration, Quad Life, and Langton have a cell size slider (1–4 px, default 2); CCA and Entropy use one cell per pixel. A "steps per frame" slider sets the speed live (1–64, 1–100,000 for Langton, whose steps are one loop on the GPU)
- 3D: Three.js `WebGPURenderer` on the shared device. A TSL compute shader runs each step; the cubes read their color from the state buffer, so nothing goes back to the CPU. Color id 0 is empty: its cubes shrink to a point and are not drawn

Colors are RGB from a palette (including movie palettes). The window resize handler calls `reset()`. Neighbor access wraps on every dimension.

State layout:

- 1D: `Cell[]`
- 2D: `Cell[][]` as `state[y][x]`
- 2D WebGPU: two `array<u32>` storage buffers of color ids, `index = x + y * width`, row 0 on top, swapped each step (Langton uses one, in place)
- 3D: two `uint` storage buffers of color ids (`instancedArray`), `index = x + y * N + z * N²`. The rule writes the next one, which is then copied into the current one; drawn as one `InstancedMesh`

## Adding an algorithm

1. Add a class under `1d/`, `2d/`, `2d-webgpu/`, or `3d/`, extending the base for that folder. Immigration and Quad-Life extend `ConwayAutomaton`.
2. Implement the method that base expects: `update(line)`, `updateState()`, `getComputeSource()`, or `rule()`.
3. Register the id in the `switch` in `core/Automaton.ts`.
4. Add the same id to `VALID_ALGOS` in `utils/getAlgorithmFromRoute.ts`. Add it to the Tweakpane options in `ui/controls.ts` only when it is the version shown in the menu. Canvas twins of a WebGPU algorithm stay registered for their URL, but they are not listed.
5. Show algorithm-specific blades in `setBladesForAlgo` when it has its own parameters.

Implement `clear()` so the interval and canvas or GPU resources are released (3D: the renderer, geometry and material). 2D WebGPU automata also have `dispose()`, which `Automaton.cleanup()` calls to destroy their GPU buffers.

## Conventions

- One algorithm per folder, implementation in `index.ts` (`1d/rule30/index.ts`)
- Base files: lowercase (`automaton2d.ts`, `automaton2d-webgpu.ts`), class names PascalCase
- Utilities: camelCase (`pickColors.ts`)
- Types: PascalCase (`Settings.ts`)
- Strict types on parameters. Interfaces for settings. Abstract classes for bases.
- Prefer `readonly`. Use type guards for runtime checks.
- An unknown route falls back to `cca-2D-webgpu`. Track production errors with Sentry.
- Pre-compute palettes with `pickColors`.

```typescript
interface Settings {
	algo: string
	cca1dColorsCount?: number
	cca2dColorsCount?: number
	cca2dThreshold?: number
	cca3dColorsCount?: number
	cca3dThreshold?: number
	cca3dCubeDimension?: number
	entropyColorsCount?: number
	resolution?: number
	webgpuResolution?: number
	stepsPerFrame?: number
	langtonStepsPerFrame?: number
	palette?: string
}
```

## Algorithms

The Tweakpane selector writes `/${id}` into the URL. `getAlgorithmFromRoute()` reads the path and matches `VALID_ALGOS` without caring about case, so ids that contain a capital `D` still select the right algorithm. The old `*-webgl` ids still work: they resolve to the matching `*-webgpu` id and the URL is rewritten. An unknown route falls back to `cca-2D-webgpu`.

| Id                   | Class                | Notes                                              |
| -------------------- | -------------------- | -------------------------------------------------- |
| `cca-1D`             | CCA1D                | Color-cycling waves                                |
| `rule30`             | Rule30               | Chaotic                                            |
| `rule90`             | Rule90               | Sierpinski / fractal                               |
| `rule110`            | Rule110              | Turing complete                                    |
| `cca-2D`             | CCA2D                | Spirals and waves (canvas, not listed in the menu) |
| `cca-2D-webgpu`      | CCA2DWebGPU          | Same rule, compute shader (default)                |
| `cca-3D`             | CCA3D                | Three.js, compute shader                           |
| `conway`             | ConwayAutomaton      | Gliders and oscillators                            |
| `conway-webgpu`      | Conway2DWebGPU       | Life on the GPU                                    |
| `immigration`        | ImmigrationAutomaton | Life with 3 colors                                 |
| `immigration-webgpu` | Immigration2DWebGPU  | Same rule, compute shader                          |
| `quadlife`           | QuadLifeAutomaton    | Life with 5 colors                                 |
| `quadlife-webgpu`    | QuadLife2DWebGPU     | Same rule, compute shader                          |
| `langton`            | LangtonAutomaton     | Highways after chaos                               |
| `langton-webgpu`     | Langton2DWebGPU      | Ant on the GPU, no readback                        |
| `entropy`            | EntropyAutomaton     | Color evolution                                    |
| `entropy-webgpu`     | Entropy2DWebGPU      | Same rule, compute shader                          |
| `entropy-3D`         | Entropy3D            | Same rule on 26 neighbors, compute shader          |

1D rules are the fastest, then 2D Life variants. CCA-2D is slower. The 3D automata are the slowest: drawing up to 1M translucent cubes costs the most.
