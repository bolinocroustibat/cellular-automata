import type { RGB } from "../../types/RGB"
import { Automaton2DWebGPU } from "../automaton2d-webgpu"

// QuadLife: Life with four alive colors (1–4). Dead is 0.
// Birth at exactly 3 alive neighbors:
// - one strict majority (3, or 2+1) takes that color
// - three distinct colors take the missing alive color (ids 1+2+3+4 = 10)
const RULE = /* wgsl */ `
fn rule(x: i32, y: i32) -> u32 {
  let current = cell(x, y);
  var counts = array<u32, 5>(0u, 0u, 0u, 0u, 0u);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if (dx != 0 || dy != 0) {
        counts[min(cell(x + dx, y + dy), 4u)]++;
      }
    }
  }
  let alive = counts[1] + counts[2] + counts[3] + counts[4];
  if (current != 0u) {
    return select(0u, current, alive == 2u || alive == 3u);
  }
  if (alive != 3u) {
    return 0u;
  }
  let maxCount = max(max(counts[1], counts[2]), max(counts[3], counts[4]));
  if (maxCount == 1u) {
    return 10u - (counts[1] + 2u * counts[2] + 3u * counts[3] + 4u * counts[4]);
  }
  for (var id = 1u; id < 4u; id++) {
    if (counts[id] == maxCount) {
      return id;
    }
  }
  return 4u;
}
`

/** QuadLife on WebGPU. Dead (0) plus four alive colors. */
export class QuadLife2DWebGPU extends Automaton2DWebGPU {
	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		paletteColors?: RGB[],
		resolution = 2,
	) {
		super(canvasEl, width, height, 5, paletteColors, resolution)
	}

	protected getComputeSource(): string {
		return RULE
	}
}
