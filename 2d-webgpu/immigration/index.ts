import type { RGB } from "../../types/RGB"
import { Automaton2DWebGPU } from "../automaton2d-webgpu"

// Immigration: Life with two alive colors (1 and 2). Dead is 0.
// Birth at exactly 3 alive neighbors takes the majority alive color.
// With 3 neighbors and 2 colors, one color always has at least 2 votes.
const RULE = /* wgsl */ `
fn rule(x: i32, y: i32) -> u32 {
  let current = cell(x, y);
  var count1 = 0u;
  var count2 = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if (dx != 0 || dy != 0) {
        let n = cell(x + dx, y + dy);
        if (n == 1u) {
          count1++;
        } else if (n == 2u) {
          count2++;
        }
      }
    }
  }
  let alive = count1 + count2;
  if (current != 0u) {
    return select(0u, current, alive == 2u || alive == 3u);
  }
  if (alive == 3u) {
    return select(2u, 1u, count1 > count2);
  }
  return 0u;
}
`

/** Immigration game on WebGPU. Dead (0) plus two alive colors. */
export class Immigration2DWebGPU extends Automaton2DWebGPU {
	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		paletteColors?: RGB[],
		resolution = 2,
	) {
		super(canvasEl, width, height, 3, paletteColors, resolution)
	}

	protected getComputeSource(): string {
		return RULE
	}
}
