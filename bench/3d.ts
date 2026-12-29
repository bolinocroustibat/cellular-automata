// Bench for the 3D automata. Served by `bun run dev` at /bench-3d.html.
// Per cube size: time per step, GPU time per frame, and fps at the app's update rate.
// See docs/webgpu-bench.md.
import { Automaton } from "../core/Automaton"
import type { Settings } from "../types/Settings"

// Backend-specific part: the only lines to change when the backend changes.
const BACKEND = "WebGPU"

async function gpuInfo(): Promise<string> {
	const adapter = await navigator.gpu?.requestAdapter()
	if (!adapter) return "no WebGPU"
	const { vendor, architecture, description } = adapter.info
	return [vendor, architecture, description].filter(Boolean).join(" ")
}
// End of the backend-specific part.

const ALGOS = ["cca-3D", "entropy-3D"] as const
const SIZES = [60, 100, 128, 150] as const
const WIDTH = 1920
const HEIGHT = 1080
const STEPS = 10
const DRAWS = 30
/** Updates per second used by the app (ui/controls.ts). */
const APP_UPDATES_PER_SECOND = 20
const FPS_SECONDS = 3

interface Benchable {
	step(): void
	draw(): void
	finish(): Promise<void>
	start(updatesPerSecond: number): void
	pauseRendering(): void
	resumeRendering(): void
}

function isBenchable(value: unknown): value is Benchable {
	if (typeof value !== "object" || value === null) return false
	const candidate = value as Partial<Benchable>
	return (
		typeof candidate.step === "function" &&
		typeof candidate.draw === "function" &&
		typeof candidate.finish === "function" &&
		typeof candidate.start === "function" &&
		typeof candidate.pauseRendering === "function" &&
		typeof candidate.resumeRendering === "function"
	)
}

interface Result {
	algo: string
	size: number
	msPerStep: number
	msPerDraw: number
	fpsAtAppRate: number
}

const statusEl = document.getElementById("status") as HTMLElement
const resultsEl = document.getElementById("results") as HTMLElement
const slotEl = document.getElementById("bench-canvas-slot") as HTMLElement

const nextFrame = (): Promise<number> =>
	new Promise((resolve) => requestAnimationFrame(resolve))

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[Math.floor(sorted.length / 2)]
}

async function benchOne(algo: string, size: number): Promise<Result> {
	const canvas = document.createElement("canvas")
	slotEl.replaceChildren(canvas)
	const settings: Settings = {
		algo,
		cca3dCubeDimension: size,
		cca3dThreshold: 4,
		cca3dColorsCount: 5,
		entropyColorsCount: 4,
	}
	const automaton = await Automaton.create(canvas, WIDTH, HEIGHT, settings)
	if (!isBenchable(automaton)) throw new Error(`${algo} has no bench API`)
	const bench = automaton
	try {
		// The render loop would add its own frames to the GPU queue, and finish() would wait for them.
		bench.pauseRendering()
		for (let i = 0; i < 3; i++) {
			bench.step()
			bench.draw()
			await bench.finish()
			await nextFrame()
		}

		const steps: number[] = []
		for (let i = 0; i < STEPS; i++) {
			const start = performance.now()
			bench.step()
			await bench.finish()
			steps.push(performance.now() - start)
			await nextFrame()
		}

		// Each draw follows a step, so it includes the upload of the changed colors.
		const draws: number[] = []
		for (let i = 0; i < DRAWS; i++) {
			bench.step()
			const start = performance.now()
			bench.draw()
			await bench.finish()
			draws.push(performance.now() - start)
			await nextFrame()
		}

		bench.resumeRendering()
		bench.start(APP_UPDATES_PER_SECOND)
		let frames = 0
		const start = await nextFrame()
		let now = start
		while (now - start < FPS_SECONDS * 1000) {
			now = await nextFrame()
			frames++
		}

		return {
			algo,
			size,
			msPerStep: median(steps),
			msPerDraw: median(draws),
			fpsAtAppRate: frames / ((now - start) / 1000),
		}
	} finally {
		Automaton.cleanup(automaton)
	}
}

const format = (value: number): string =>
	value >= 100 ? Math.round(value).toString() : value.toFixed(1)

async function render(results: Result[], runs: number): Promise<void> {
	const header =
		"<tr><th>Algorithm</th><th>cube</th><th>ms/step</th>" +
		`<th>ms/draw</th><th>fps at ${APP_UPDATES_PER_SECOND} updates/s</th></tr>`
	const rows = results
		.map(
			(r) =>
				`<tr><td>${r.algo}</td><td>${r.size}³</td><td>${format(r.msPerStep)}</td>` +
				`<td>${format(r.msPerDraw)}</td><td>${format(r.fpsAtAppRate)}</td></tr>`,
		)
		.join("")
	const report = {
		backend: BACKEND,
		date: new Date().toISOString(),
		userAgent: navigator.userAgent,
		gpu: await gpuInfo(),
		size: `${WIDTH}x${HEIGHT}`,
		runs,
		results,
	}
	resultsEl.innerHTML =
		`<p>${BACKEND} · ${report.gpu} · ${report.size} · median of ${runs} run(s)</p>` +
		`<table>${header}${rows}</table><pre></pre>`
	const pre = resultsEl.querySelector("pre") as HTMLElement
	pre.textContent = JSON.stringify(report, null, 2)
}

async function run(): Promise<void> {
	const runs = Number(new URLSearchParams(location.search).get("runs")) || 3
	const results: Result[] = []
	for (const algo of ALGOS) {
		for (const size of SIZES) {
			const perRun: Result[] = []
			for (let r = 0; r < runs; r++) {
				statusEl.textContent = `Run ${r + 1}/${runs}: ${algo} ${size}³…`
				perRun.push(await benchOne(algo, size))
			}
			results.push({
				algo,
				size,
				msPerStep: median(perRun.map((r) => r.msPerStep)),
				msPerDraw: median(perRun.map((r) => r.msPerDraw)),
				fpsAtAppRate: median(perRun.map((r) => r.fpsAtAppRate)),
			})
		}
	}
	statusEl.textContent = "Done."
	await render(results, runs)
}

const runButton = document.getElementById("run") as HTMLButtonElement
runButton.addEventListener("click", () => {
	runButton.disabled = true
	run()
		.catch((error: unknown) => {
			statusEl.textContent = `Error: ${String(error)}`
			console.error(error)
		})
		.finally(() => {
			runButton.disabled = false
		})
})
