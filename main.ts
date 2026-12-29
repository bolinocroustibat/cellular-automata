import * as Sentry from "@sentry/browser"
import { Automaton } from "./core/Automaton"
import { Controls } from "./ui/controls"
import { getAlgorithmFromRoute } from "./utils/getAlgorithmFromRoute"
import { hideWebGPURequired } from "./utils/gpuDevice"

// Initialize Sentry before any other code
Sentry.init({
	dsn: import.meta.env.VITE_SENTRY_DSN,
	environment: import.meta.env.VITE_ENVIRONMENT,
	release: __APP_VERSION__,
	integrations: [
		Sentry.browserTracingIntegration(),
		Sentry.replayIntegration(),
	],
	// Tracing
	tracesSampleRate: 1.0, //  Capture 100% of the transactions
	// Session Replay
	replaysSessionSampleRate: 0.1, // This sets the sample rate at 10%. You may want to change it to 100% while in development and then sample at a lower rate in production.
	replaysOnErrorSampleRate: 1.0, // If you're not already sampling the entire session, change the sample rate to 100% when sampling sessions where errors occur.
})

let controls: Controls
let automaton: Automaton | undefined
/** Bumped on each reset, so a slower async creation cannot replace a newer one. */
let resetGeneration = 0

const reset = async (): Promise<void> => {
	const generation = ++resetGeneration
	// Cleanup existing automaton
	Automaton.cleanup(automaton)
	automaton = undefined
	hideWebGPURequired()

	// Replace the old canvas with a new one. A canvas can only have one context (2D, WebGL or WebGPU);
	// once created, that context is fixed for the lifetime of the element. So when switching algorithms
	// (e.g. from cca-2D-webgpu to cca-2D), the old canvas would still hold the previous context and
	// getContext("2d") would return null. Swapping in a fresh canvas ensures the new automaton can
	// acquire the correct context.
	const oldCanvas = document.getElementById("canvas") as HTMLCanvasElement
	const parent = oldCanvas.parentNode
	if (!parent) return
	const canvasEl = document.createElement("canvas")
	canvasEl.id = "canvas"
	parent.replaceChild(canvasEl, oldCanvas)

	const width = window.innerWidth
	const height = window.innerHeight

	// Create new automaton. WebGPU setup is async: drop the result if another reset started meanwhile.
	// On failure (e.g. no WebGPU), keep the controls usable for the canvas algorithms.
	const created = await Automaton.create(
		canvasEl,
		width,
		height,
		controls.getSettings(),
	).catch(() => undefined)
	if (generation !== resetGeneration) {
		Automaton.cleanup(created)
		return
	}
	automaton = created

	// Update automaton reference in Controls
	controls.setAutomaton(automaton)
}

window.onload = async () => {
	const canvasEl = document.getElementById("canvas") as HTMLCanvasElement
	const initialAlgo = getAlgorithmFromRoute()

	// Create automaton with all needed settings
	automaton = await Automaton.create(
		canvasEl,
		window.innerWidth,
		window.innerHeight,
		{
			algo: initialAlgo,
			cca2dColorsCount: 8,
			cca2dThreshold: 2, // Add default threshold
			resolution: 2,
		},
	).catch(() => undefined)
	controls = new Controls(automaton, reset)
}

window.onresize = (): void => {
	void reset()
}
