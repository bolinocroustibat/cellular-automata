import type { RGB } from "../../types/RGB"
import { randomInt } from "../../utils/randomInt"
import { Automaton2DWebGPU } from "../automaton2d-webgpu"

// Game of Life: a cell is alive (1) with 3 neighbors, or when already alive with 2 or 3
// neighbors; otherwise dead (0).
const RULE = /* wgsl */ `
fn rule(x: i32, y: i32) -> u32 {
  var count = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if ((dx != 0 || dy != 0) && cell(x + dx, y + dy) != 0u) {
        count++;
      }
    }
  }
  let alive = cell(x, y) != 0u;
  return select(0u, 1u, count == 3u || (alive && count == 2u));
}
`

/** Conway's Game of Life on WebGPU. Dead (0) or alive (1). A click brings a cell to life. */
export class Conway2DWebGPU extends Automaton2DWebGPU {
	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		paletteColors?: RGB[],
		resolution = 2,
	) {
		super(canvasEl, width, height, 2, paletteColors, resolution)
		canvasEl.addEventListener("mousedown", (event: MouseEvent) => {
			const cell = this.cellFromEvent(event)
			if (!cell) return
			const [x, y] = cell
			this.writeCells(y * this.width + x, Uint32Array.of(1))
			this.draw()
		})
	}

	private cellFromEvent(event: MouseEvent): [number, number] | null {
		const rect = this.canvas.getBoundingClientRect()
		if (rect.width === 0 || rect.height === 0) return null
		const x = Math.floor(
			((event.clientX - rect.left) / rect.width) * this.width,
		)
		const y = Math.floor(
			((event.clientY - rect.top) / rect.height) * this.height,
		)
		if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null
		return [x, y]
	}

	/** Writes the pattern at a random position, one row at a time. No readback needed. */
	placePatternRandomly(pattern: number[][]): void {
		if (pattern.length === 0 || pattern[0].length === 0) return
		if (pattern[0].length > this.width || pattern.length > this.height) return
		const posX = randomInt(0, this.width - pattern[0].length)
		const posY = randomInt(0, this.height - pattern.length)
		pattern.forEach((row, y) => {
			this.writeCells((posY + y) * this.width + posX, Uint32Array.from(row))
		})
		this.draw()
	}

	protected getComputeSource(): string {
		return RULE
	}
}
