import * as Sentry from "@sentry/browser"
import { CCA1D } from "../1d/cca"
import { Rule30 } from "../1d/rule30"
import { Rule90 } from "../1d/rule90"
import { Rule110 } from "../1d/rule110"
import { CCA2D } from "../2d/cca"
import { ConwayAutomaton } from "../2d/conway"
import { EntropyAutomaton } from "../2d/entropy"
import { ImmigrationAutomaton } from "../2d/immigration"
import { LangtonAutomaton } from "../2d/langton"
import { QuadLifeAutomaton } from "../2d/quadlife"
import {
	type Automaton2DWebGPU,
	CCA2DWebGPU,
	Conway2DWebGPU,
	Entropy2DWebGPU,
	Immigration2DWebGPU,
	Langton2DWebGPU,
	QuadLife2DWebGPU,
} from "../2d-webgpu"
import type { Automaton3D } from "../3d/automaton3d"
import { CCA3D } from "../3d/cca"
import { Entropy3D } from "../3d/entropy"
import type { Settings } from "../types/Settings"
import { moviePalettes } from "../utils/fetchMoviePalettes"
import { showWebGPURequired, WebGPUUnavailableError } from "../utils/gpuDevice"

/** Finishes the async WebGPU setup, then applies the speed setting. */
async function initGpu<T extends Automaton2DWebGPU>(
	automaton: T,
	stepsPerFrame: number,
): Promise<T> {
	await automaton.init()
	automaton.setStepsPerFrame(stepsPerFrame)
	return automaton
}

/** Finishes the async WebGPU setup of a 3D automaton. */
async function initGpu3D<T extends Automaton3D>(automaton: T): Promise<T> {
	await automaton.init()
	return automaton
}

export abstract class Automaton {
	renderInterval?: NodeJS.Timeout
	abstract clear(): void
	abstract start(intervalMs: number, maxIterations?: number): void
	/** Releases GPU resources, for automata that hold some. */
	dispose?(): void

	static async create(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		settings: Settings,
	): Promise<Automaton> {
		try {
			const resolution: number = settings.resolution || 2
			const webgpuResolution: number = settings.webgpuResolution || 2
			const stepsPerFrame: number = settings.stepsPerFrame ?? 1
			const langtonStepsPerFrame: number = settings.langtonStepsPerFrame ?? 5
			const paletteColors = settings.palette
				? moviePalettes.get(settings.palette)?.colors
				: undefined

			switch (settings.algo) {
				case "cca-1D":
					return new CCA1D(
						canvasEl,
						width,
						height,
						settings.cca1dColorsCount || 4,
						paletteColors,
					)
				case "rule30":
					return new Rule30(canvasEl, width, height, paletteColors)
				case "rule90":
					return new Rule90(canvasEl, width, height, paletteColors)
				case "rule110":
					return new Rule110(canvasEl, width, height, paletteColors)
				case "cca-2D":
					return new CCA2D(
						settings.cca2dThreshold,
						canvasEl,
						width,
						height,
						1,
						settings.cca2dColorsCount,
						paletteColors,
					)
				case "cca-2D-webgpu":
					return await initGpu(
						new CCA2DWebGPU(
							canvasEl,
							width,
							height,
							settings.cca2dThreshold ?? 2,
							settings.cca2dColorsCount,
							paletteColors,
						),
						stepsPerFrame,
					)
				case "cca-3D":
					return await initGpu3D(
						new CCA3D(
							canvasEl,
							width,
							height,
							settings.cca3dCubeDimension ?? 30,
							settings.cca3dThreshold ?? 4,
							settings.cca3dColorsCount ?? 5,
							paletteColors,
						),
					)
				case "conway":
					return new ConwayAutomaton(canvasEl, width, height, resolution)
				case "conway-webgpu":
					return await initGpu(
						new Conway2DWebGPU(
							canvasEl,
							width,
							height,
							paletteColors,
							webgpuResolution,
						),
						stepsPerFrame,
					)
				case "immigration":
					return new ImmigrationAutomaton(
						canvasEl,
						width,
						height,
						resolution,
						undefined,
						paletteColors,
					)
				case "immigration-webgpu":
					return await initGpu(
						new Immigration2DWebGPU(
							canvasEl,
							width,
							height,
							paletteColors,
							webgpuResolution,
						),
						stepsPerFrame,
					)
				case "quadlife":
					return new QuadLifeAutomaton(
						canvasEl,
						width,
						height,
						resolution,
						undefined,
						paletteColors,
					)
				case "quadlife-webgpu":
					return await initGpu(
						new QuadLife2DWebGPU(
							canvasEl,
							width,
							height,
							paletteColors,
							webgpuResolution,
						),
						stepsPerFrame,
					)
				case "langton":
					return new LangtonAutomaton(canvasEl, width, height, resolution)
				case "langton-webgpu":
					return await initGpu(
						new Langton2DWebGPU(
							canvasEl,
							width,
							height,
							paletteColors,
							webgpuResolution,
						),
						langtonStepsPerFrame,
					)
				case "entropy":
					return new EntropyAutomaton(
						canvasEl,
						width,
						height,
						1,
						settings.entropyColorsCount,
					)
				case "entropy-webgpu":
					return await initGpu(
						new Entropy2DWebGPU(
							canvasEl,
							width,
							height,
							settings.entropyColorsCount,
							paletteColors,
						),
						stepsPerFrame,
					)
				case "entropy-3D":
					return await initGpu3D(
						new Entropy3D(
							canvasEl,
							width,
							height,
							settings.cca3dCubeDimension ?? 30,
							settings.entropyColorsCount ?? 4,
							paletteColors,
						),
					)
				default:
					throw new Error(`Unknown algorithm: ${settings.algo}`)
			}
		} catch (error) {
			if (error instanceof WebGPUUnavailableError) {
				showWebGPURequired()
				Sentry.captureMessage(error.message, "warning")
			} else {
				Sentry.captureException(error)
			}
			console.error("Failed to create automaton:", error)
			throw error
		}
	}

	static cleanup(automaton: Automaton | undefined): void {
		if (!automaton) return
		if (automaton.dispose) automaton.dispose()
		else automaton.clear()
	}
}
