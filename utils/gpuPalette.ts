import type { Cell } from "../types/Cell"

/** Palette as RGBA floats in [0, 1], one vec4f per color id, ready for a GPU buffer. */
export function paletteToFloat32(colors: readonly Cell[]): Float32Array {
	const data = new Float32Array(Math.max(colors.length, 1) * 4)
	colors.forEach((color, i) => {
		const [r, g, b] = color.colorRgb
		data.set([r / 255, g / 255, b / 255, 1], i * 4)
	})
	return data
}
