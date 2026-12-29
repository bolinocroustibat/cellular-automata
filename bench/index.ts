// Bench for the 2D GPU automata. Served by `bun run dev` at /bench.html.
// Measures throughput, steps per frame at 60 fps, CPU time per frame, Langton speed,
// Conway click latency and context leaks. See docs/webgpu-2d.md, "Measuring".
import { Automaton } from "../core/Automaton"
import type { Settings } from "../types/Settings"
import { getGpuDevice } from "../utils/gpuDevice"

// Backend-specific part: the only lines to change when the backend changes.
const BACKEND = "WebGPU"
const ALGOS = {
	cca: "cca-2D-webgpu",
	conway: "conway-webgpu",
	immigration: "immigration-webgpu",
	quadlife: "quadlife-webgpu",
	entropy: "entropy-webgpu",
	langton: "langton-webgpu",
} as const

async function gpuInfo(): Promise<string> {
	const adapter = await navigator.gpu?.requestAdapter()
	if (!adapter) return "no WebGPU"
	const { vendor, architecture, description } = adapter.info
	return [vendor, architecture, description].filter(Boolean).join(" ")
}

/** Counts GPU losses during the resets. WebGPU shares one device: count its loss. */
function watchContextLoss(onLost: () => void): void {
	void getGpuDevice().then((device) => device.lost.then(onLost))
}
// End of the backend-specific part.

const WIDTH = 1920
const HEIGHT = 1080
const THROUGHPUT_STEPS = 1000
const LANGTON_SECONDS = 5
const FRAMES = 120
const FRAME_BUDGET_MS = 16.7
const MAX_STEPS_PER_FRAME = 64
const LANGTON_MAX_STEPS_PER_FRAME = 100_000
const CLICKS = 100
const RESETS = 30

interface Benchable {
	stepMany(n: number): void
	draw(): void
	finish(): Promise<void>
}

function isBenchable(value: unknown): value is Benchable {
	if (typeof value !== "object" || value === null) return false
	const candidate = value as Partial<Benchable>
	return (
		typeof candidate.stepMany === "function" &&
		typeof candidate.draw === "function" &&
		typeof candidate.finish === "function"
	)
}

interface AlgoResult {
	algo: string
	stepsPerSecond: number
	msPerStep: number
	cellStepsPerSecond: number
	maxStepsPerFrameAt60fps: number
	cpuMsPerFrameMedian: number
	cpuMsPerFrameP95: number
	clickLatencyMs?: number
}

const statusEl = document.getElementById("status") as HTMLElement
const resultsEl = document.getElementById("results") as HTMLElement
const slotEl = document.getElementById("bench-canvas-slot") as HTMLElement

const nextFrame = (): Promise<number> =>
	new Promise((resolve) => requestAnimationFrame(resolve))

function quantile(values: number[], q: number): number {
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}
const median = (values: number[]): number => quantile(values, 0.5)

function freshCanvas(): HTMLCanvasElement {
	const canvas = document.createElement("canvas")
	slotEl.replaceChildren(canvas)
	return canvas
}

async function create(
	algo: string,
	canvas: HTMLCanvasElement,
): Promise<{ automaton: Automaton; bench: Benchable }> {
	const settings: Settings = {
		algo,
		cca2dColorsCount: 8,
		cca2dThreshold: 2,
		entropyColorsCount: 4,
		webgpuResolution: 1,
	}
	const automaton = await Automaton.create(canvas, WIDTH, HEIGHT, settings)
	if (!isBenchable(automaton)) throw new Error(`${algo} has no bench API`)
	return { automaton, bench: automaton }
}

async function warmUp(bench: Benchable): Promise<void> {
	for (let i = 0; i < 10; i++) {
		bench.stepMany(1)
		bench.draw()
		await nextFrame()
	}
	await bench.finish()
}

/** Steps per second: a fixed batch, or batches for a fixed time for Langton. */
async function throughput(
	bench: Benchable,
	isLangton: boolean,
): Promise<number> {
	if (!isLangton) {
		const start = performance.now()
		bench.stepMany(THROUGHPUT_STEPS)
		await bench.finish()
		return THROUGHPUT_STEPS / ((performance.now() - start) / 1000)
	}
	let steps = 0
	const start = performance.now()
	while (performance.now() - start < LANGTON_SECONDS * 1000) {
		bench.stepMany(THROUGHPUT_STEPS)
		await bench.finish()
		steps += THROUGHPUT_STEPS
	}
	return steps / ((performance.now() - start) / 1000)
}

/** Median time between two animation frames over FRAMES frames, with n steps per frame. */
async function medianFrameMs(bench: Benchable, n: number): Promise<number> {
	const intervals: number[] = []
	let last = await nextFrame()
	for (let i = 0; i < FRAMES; i++) {
		bench.stepMany(n)
		bench.draw()
		const now = await nextFrame()
		intervals.push(now - last)
		last = now
	}
	return median(intervals)
}

/** Doubles the steps per frame while the median frame stays within the 60 fps budget. */
async function maxStepsPerFrame(
	bench: Benchable,
	max: number,
): Promise<number> {
	let best = 0
	for (let n = 1; n <= max; n *= 2) {
		if ((await medianFrameMs(bench, n)) > FRAME_BUDGET_MS) break
		best = n
	}
	return best
}

/** JS time spent on one frame (step + draw), not counting the GPU. */
async function cpuPerFrame(bench: Benchable): Promise<number[]> {
	const times: number[] = []
	for (let i = 0; i < FRAMES; i++) {
		const start = performance.now()
		bench.stepMany(1)
		bench.draw()
		times.push(performance.now() - start)
		await nextFrame()
	}
	return times
}

/** Clicks at random cells, each timed until the GPU has drawn the change. */
async function clickLatency(
	bench: Benchable,
	canvas: HTMLCanvasElement,
): Promise<number> {
	const rect = canvas.getBoundingClientRect()
	const times: number[] = []
	for (let i = 0; i < CLICKS; i++) {
		const event = new MouseEvent("mousedown", {
			clientX: rect.left + Math.random() * rect.width,
			clientY: rect.top + Math.random() * rect.height,
		})
		const start = performance.now()
		canvas.dispatchEvent(event)
		await bench.finish()
		times.push(performance.now() - start)
	}
	return median(times)
}

async function benchAlgo(name: keyof typeof ALGOS): Promise<AlgoResult> {
	const algo = ALGOS[name]
	const canvas = freshCanvas()
	const { automaton, bench } = await create(algo, canvas)
	const isLangton = name === "langton"
	try {
		await warmUp(bench)
		const stepsPerSecond = await throughput(bench, isLangton)
		const maxSteps = await maxStepsPerFrame(
			bench,
			isLangton ? LANGTON_MAX_STEPS_PER_FRAME : MAX_STEPS_PER_FRAME,
		)
		const cpu = await cpuPerFrame(bench)
		const result: AlgoResult = {
			algo,
			stepsPerSecond,
			msPerStep: 1000 / stepsPerSecond,
			cellStepsPerSecond: isLangton
				? stepsPerSecond
				: stepsPerSecond * WIDTH * HEIGHT,
			maxStepsPerFrameAt60fps: maxSteps,
			cpuMsPerFrameMedian: median(cpu),
			cpuMsPerFrameP95: quantile(cpu, 0.95),
		}
		if (name === "conway")
			result.clickLatencyMs = await clickLatency(bench, canvas)
		return result
	} finally {
		Automaton.cleanup(automaton)
	}
}

/** Creates and cleans up RESETS automata in a row, as window resizes do. */
async function leaks(): Promise<number> {
	let lost = 0
	watchContextLoss(() => lost++)
	for (let i = 0; i < RESETS; i++) {
		const canvas = freshCanvas()
		const { automaton } = await create(ALGOS.cca, canvas)
		await nextFrame()
		Automaton.cleanup(automaton)
	}
	// Context loss events arrive asynchronously.
	for (let i = 0; i < 30; i++) await nextFrame()
	return lost
}

/** Median of each numeric field across runs. */
function medianOfRuns(runs: AlgoResult[]): AlgoResult {
	const pick = (key: keyof AlgoResult): number =>
		median(runs.map((run) => Number(run[key])))
	const result: AlgoResult = {
		algo: runs[0].algo,
		stepsPerSecond: pick("stepsPerSecond"),
		msPerStep: pick("msPerStep"),
		cellStepsPerSecond: pick("cellStepsPerSecond"),
		maxStepsPerFrameAt60fps: pick("maxStepsPerFrameAt60fps"),
		cpuMsPerFrameMedian: pick("cpuMsPerFrameMedian"),
		cpuMsPerFrameP95: pick("cpuMsPerFrameP95"),
	}
	if (runs[0].clickLatencyMs !== undefined)
		result.clickLatencyMs = pick("clickLatencyMs")
	return result
}

const format = (value: number | undefined): string => {
	if (value === undefined) return "–"
	if (value >= 1e6) return value.toExponential(2)
	if (value >= 100) return Math.round(value).toString()
	return value.toFixed(2)
}

function render(
	results: AlgoResult[],
	lostContexts: number,
	runs: number,
	gpu: string,
): void {
	const header =
		"<tr><th>Algorithm</th><th>steps/s</th><th>ms/step</th><th>cell·steps/s</th>" +
		"<th>max steps/frame @60fps</th><th>CPU ms/frame (median)</th>" +
		"<th>CPU ms/frame (p95)</th><th>click latency ms</th></tr>"
	const rows = results
		.map(
			(r) =>
				`<tr><td>${r.algo}</td><td>${format(r.stepsPerSecond)}</td>` +
				`<td>${format(r.msPerStep)}</td><td>${format(r.cellStepsPerSecond)}</td>` +
				`<td>${r.maxStepsPerFrameAt60fps}</td><td>${format(r.cpuMsPerFrameMedian)}</td>` +
				`<td>${format(r.cpuMsPerFrameP95)}</td><td>${format(r.clickLatencyMs)}</td></tr>`,
		)
		.join("")
	const report = {
		backend: BACKEND,
		date: new Date().toISOString(),
		userAgent: navigator.userAgent,
		gpu,
		size: `${WIDTH}x${HEIGHT}`,
		runs,
		lostContextsAfterResets: lostContexts,
		results,
	}
	resultsEl.innerHTML =
		`<p>${BACKEND} · ${report.gpu} · ${report.size} · median of ${runs} run(s) · ` +
		`lost contexts after ${RESETS} resets: ${lostContexts}</p>` +
		`<table>${header}${rows}</table><pre></pre>`
	const pre = resultsEl.querySelector("pre") as HTMLElement
	pre.textContent = JSON.stringify(report, null, 2)
}

async function run(): Promise<void> {
	const runs = Number(new URLSearchParams(location.search).get("runs")) || 3
	const names = Object.keys(ALGOS) as (keyof typeof ALGOS)[]
	const perAlgo = new Map<string, AlgoResult[]>()
	for (let r = 0; r < runs; r++) {
		for (const name of names) {
			statusEl.textContent = `Run ${r + 1}/${runs}: ${ALGOS[name]}…`
			const result = await benchAlgo(name)
			perAlgo.set(name, [...(perAlgo.get(name) ?? []), result])
		}
	}
	statusEl.textContent = `Context leaks: ${RESETS} resets…`
	const lostContexts = await leaks()
	statusEl.textContent =
		"Done. Also note the GPU memory in the Chrome task manager."
	render(
		names.map((name) => medianOfRuns(perAlgo.get(name) ?? [])),
		lostContexts,
		runs,
		await gpuInfo(),
	)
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
