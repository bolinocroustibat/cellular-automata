import type { RGB } from "../../types/RGB"
import { Automaton2DWebGPU } from "../automaton2d-webgpu"

// CCA rule: a cell takes the next color (0→1→…→N-1→0) when at least `threshold` of its
// 8 neighbors already have it; otherwise it keeps its color. param is the threshold.
const RULE = /* wgsl */ `
fn rule(x: i32, y: i32) -> u32 {
  let current = cell(x, y);
  let nextId = (current + 1u) % colorsCount;
  var count = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if ((dx != 0 || dy != 0) && cell(x + dx, y + dy) == nextId) {
        count++;
      }
    }
  }
  return select(current, nextId, count >= param);
}
`

/** CCA 2D on WebGPU. */
export class CCA2DWebGPU extends Automaton2DWebGPU {
	private readonly threshold: number

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		threshold: number,
		colorsCount?: number,
		paletteColors?: RGB[],
	) {
		super(canvasEl, width, height, colorsCount ?? 8, paletteColors)
		this.threshold = threshold
	}

	protected getComputeSource(): string {
		return RULE
	}

	protected getParam(): number {
		return this.threshold
	}
}
