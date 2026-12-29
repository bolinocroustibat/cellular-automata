import { instanceIndex, max, select, uint, uniform, wgslFn } from "three/tsl"
import { LOWBIAS32_WGSL } from "../../utils/wgsl/hash"
import { Automaton3D, type UintNode } from "../automaton3d"

const lowbias32 = wgslFn(LOWBIAS32_WGSL)

/** Each cell takes the most frequent color among its 26 neighbors, ties broken at random. */
export class Entropy3D extends Automaton3D {
	/** Changes every step, so ties do not always break the same way. */
	private readonly seed = uniform(0, "uint")

	protected beforeStep(): void {
		this.seed.value = Math.floor(Math.random() * 2 ** 32)
	}

	protected rule(_current: UintNode, neighbors: UintNode[]): UintNode {
		const counts = this.colors.map((_, id) =>
			neighbors
				.reduce<UintNode>(
					(sum, neighbor) =>
						sum.add(select(neighbor.equal(uint(id)), uint(1), uint(0))),
					uint(0),
				)
				.toVar(),
		)
		const maxCount = counts
			.reduce<UintNode>((a, b) => max(a, b), uint(0))
			.toVar()
		const isTie = counts.map((count) => count.equal(maxCount))
		const tiesCount = isTie
			.reduce<UintNode>(
				(sum, tie) => sum.add(select(tie, uint(1), uint(0))),
				uint(0),
			)
			.toVar()
		// The pick-th tied color, from a hash of the cell and the step.
		const hash = lowbias32({
			value: instanceIndex.add(this.seed.mul(uint(2246822519))),
		}) as UintNode
		const pick = hash.mod(tiesCount).toVar()
		let result: UintNode = uint(0)
		let rank: UintNode = uint(0)
		isTie.forEach((tie, id) => {
			result = select(tie.and(rank.equal(pick)), uint(id), result)
			rank = rank.add(select(tie, uint(1), uint(0)))
		})
		return result
	}
}
