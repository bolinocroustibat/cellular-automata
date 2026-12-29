import { select, uint } from "three/tsl"
import type { RGB } from "../../types/RGB"
import { Automaton3D, type UintNode } from "../automaton3d"

/** A cell moves to the next color when at least `threshold` of its 26 neighbors have it. */
export class CCA3D extends Automaton3D {
	private threshold: number

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		resolution: number,
		threshold: number,
		colorsCount: number,
		paletteColors?: RGB[],
	) {
		super(canvasEl, width, height, resolution, colorsCount, paletteColors)
		this.threshold = threshold
	}

	protected rule(current: UintNode, neighbors: UintNode[]): UintNode {
		const next = select(
			current.add(uint(1)).greaterThanEqual(uint(this.colors.length)),
			uint(0),
			current.add(uint(1)),
		).toVar()
		const successors = neighbors
			.reduce<UintNode>(
				(sum, neighbor) =>
					sum.add(select(neighbor.equal(next), uint(1), uint(0))),
				uint(0),
			)
			.toVar()
		return select(
			successors.greaterThanEqual(uint(this.threshold)),
			next,
			current,
		)
	}
}
