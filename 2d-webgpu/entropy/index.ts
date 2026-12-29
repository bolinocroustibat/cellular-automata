import type { RGB } from "../../types/RGB"
import { LOWBIAS32_WGSL } from "../../utils/wgsl/hash"
import { Automaton2DWebGPU } from "../automaton2d-webgpu"

// Entropy: each cell becomes the most frequent color among its 8 neighbors.
// Ties pick a random tied color from a hash of the cell and the per-step seed.
const RULE = /* wgsl */ `
${LOWBIAS32_WGSL}

fn rule(x: i32, y: i32) -> u32 {
  var counts = array<u32, 10>(0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if (dx != 0 || dy != 0) {
        counts[min(cell(x + dx, y + dy), 9u)]++;
      }
    }
  }
  let colors = min(colorsCount, 10u);
  var maxCount = 0u;
  var tieCount = 0u;
  for (var i = 0u; i < colors; i++) {
    if (counts[i] > maxCount) {
      maxCount = counts[i];
      tieCount = 1u;
    } else if (counts[i] == maxCount && maxCount > 0u) {
      tieCount++;
    }
  }
  let h = lowbias32(u32(x) + u32(y) * 65536u + stepInfo.seed * 2246822519u);
  let pick = h % max(tieCount, 1u);
  var seen = 0u;
  for (var i = 0u; i < colors; i++) {
    if (counts[i] == maxCount) {
      if (seen == pick) {
        return i;
      }
      seen++;
    }
  }
  return 0u;
}
`

/** Entropy on WebGPU. Majority vote of the 8 neighbors; random among ties. */
export class Entropy2DWebGPU extends Automaton2DWebGPU {
	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		colorsCount?: number,
		paletteColors?: RGB[],
	) {
		super(canvasEl, width, height, colorsCount ?? 4, paletteColors)
	}

	protected getComputeSource(): string {
		return RULE
	}
}
