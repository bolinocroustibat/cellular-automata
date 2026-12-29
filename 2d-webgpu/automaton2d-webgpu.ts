import type { Cell } from "../types/Cell"
import type { RGB } from "../types/RGB"
import { getGpuDevice } from "../utils/gpuDevice"
import { paletteToFloat32 } from "../utils/gpuPalette"
import { pickColors } from "../utils/pickColors"

/** Most simulation steps encoded in one submit. Also the size of the per-step seed buffer. */
export const MAX_STEPS_PER_SUBMIT = 64

/** Simulation workgroups cover WORKGROUP_X × WORKGROUP_Y cells (wide rows read faster). */
const WORKGROUP_X = 32
const WORKGROUP_Y = 8

/** Uniform offsets must be multiples of 256 bytes: one seed slot per step. */
const SEED_STRIDE_BYTES = 256
const SEED_STRIDE_U32 = SEED_STRIDE_BYTES / 4

/**
 * Grid constants shared by the simulation and display shaders, fixed when the pipeline is
 * created (see gridConstants()), so the compiler can treat them as constants. Row 0 is the top
 * row of the screen. `param` is algorithm-specific (CCA threshold), `cellSize` is in pixels.
 */
export const GRID_WGSL = /* wgsl */ `
override width: u32;
override height: u32;
override colorsCount: u32;
override param: u32;
override cellSize: u32;
`

// Simulation bindings around the rule. Subclasses provide `fn rule(x: i32, y: i32) -> u32`,
// which returns the next color id of cell (x, y) and reads neighbors with cell(x, y).
const SIM_PRELUDE = /* wgsl */ `
${GRID_WGSL}
@group(0) @binding(0) var<storage, read> stateIn: array<u32>;
@group(0) @binding(1) var<storage, read_write> stateOut: array<u32>;
struct StepInfo {
  seed: u32,
}
@group(0) @binding(2) var<uniform> stepInfo: StepInfo;

// Wraps v into [0, n) without a division. Valid for v in [-n, 2n): neighbors are one cell out at most.
fn wrap(v: i32, n: u32) -> u32 {
  let size = i32(n);
  return u32(select(select(v, v - size, v >= size), v + size, v < 0));
}

// Color id at (x, y), wrapping on both axes.
fn cell(x: i32, y: i32) -> u32 {
  return stateIn[wrap(y, height) * width + wrap(x, width)];
}
`

const SIM_MAIN = /* wgsl */ `
@compute @workgroup_size(${WORKGROUP_X}, ${WORKGROUP_Y})
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= width || id.y >= height) {
    return;
  }
  stateOut[id.y * width + id.x] = rule(i32(id.x), i32(id.y));
}
`

// Fullscreen triangle, then one palette lookup per pixel.
const DISPLAY_WGSL = /* wgsl */ `
${GRID_WGSL}
@group(0) @binding(0) var<storage, read> state: array<u32>;
@group(0) @binding(1) var<storage, read> palette: array<vec4f>;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(xy * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let cellPos = vec2u(position.xy) / cellSize;
  let x = min(cellPos.x, width - 1u);
  let y = min(cellPos.y, height - 1u);
  return palette[state[y * width + x]];
}
`

/** Cell size in screen pixels, kept in 1–4. */
function clampCellSize(resolution: number): number {
	const rounded = Math.round(resolution)
	if (!Number.isFinite(rounded) || rounded < 1) return 1
	if (rounded > 4) return 4
	return rounded
}

/**
 * Abstract base for 2D WebGPU automata. The state is two u32 storage buffers (one color id per
 * cell), swapped each step. Subclasses provide the rule in WGSL via getComputeSource(), and an
 * optional parameter via getParam(). Call `await init()` after the constructor.
 */
export abstract class Automaton2DWebGPU {
	protected readonly canvas: HTMLCanvasElement
	/** Grid size in cells. */
	protected readonly width: number
	protected readonly height: number
	/** Cell size in screen pixels (1–4). */
	protected readonly resolution: number
	protected readonly colorsCount: number
	protected readonly colors: Cell[]
	/** Steps encoded per submit at most. Langton raises it: its steps are one loop on the GPU. */
	protected readonly maxStepsPerSubmit: number = MAX_STEPS_PER_SUBMIT

	// Set in init(), which the factory awaits right after the constructor.
	protected device!: GPUDevice
	private context!: GPUCanvasContext
	protected stateBuffers!: [GPUBuffer, GPUBuffer]
	/** Index of the buffer that holds the current state. */
	protected readIndex = 0
	private paletteBuffer!: GPUBuffer
	private seedBuffer!: GPUBuffer
	private readonly seeds = new Uint32Array(
		MAX_STEPS_PER_SUBMIT * SEED_STRIDE_U32,
	)
	private stepCount = 0
	private computePipeline!: GPUComputePipeline
	private computeBindGroups!: [GPUBindGroup, GPUBindGroup]
	private renderPipeline!: GPURenderPipeline
	private renderBindGroups!: [GPUBindGroup, GPUBindGroup]

	private stepsPerFrame = 1
	private frameId: number | undefined

	/** WGSL that defines `fn rule(x: i32, y: i32) -> u32`. */
	protected abstract getComputeSource(): string

	/** Algorithm-specific value, read in WGSL as `param`. Default: 0. */
	protected getParam(): number {
		return 0
	}

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		colorsCount: number,
		paletteColors?: RGB[],
		resolution = 1,
	) {
		this.canvas = canvasEl
		this.resolution = clampCellSize(resolution)
		const displayWidth = Math.max(
			this.resolution,
			width - (width % this.resolution),
		)
		const displayHeight = Math.max(
			this.resolution,
			height - (height % this.resolution),
		)
		this.width = displayWidth / this.resolution
		this.height = displayHeight / this.resolution
		this.colorsCount = colorsCount
		this.colors = pickColors(colorsCount, paletteColors)
		canvasEl.width = displayWidth
		canvasEl.height = displayHeight
		canvasEl.style.margin = "auto"
	}

	/** Gets the shared device, configures the canvas, creates buffers and pipelines, then draws. */
	async init(): Promise<void> {
		this.device = await getGpuDevice()
		const context = this.canvas.getContext("webgpu")
		if (!context) throw new Error("Could not get a WebGPU canvas context")
		this.context = context
		const format = navigator.gpu.getPreferredCanvasFormat()
		context.configure({ device: this.device, format, alphaMode: "opaque" })

		this.stateBuffers = [this.createStateBuffer(), this.createStateBuffer()]
		const palette = paletteToFloat32(this.colors)
		this.paletteBuffer = this.device.createBuffer({
			size: palette.byteLength,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		})
		this.device.queue.writeBuffer(this.paletteBuffer, 0, palette)

		this.initSimulation()
		this.initDisplay(format)
		this.fillInitialState()
		this.draw()
	}

	/** Values of the GRID_WGSL overrides, for every pipeline of this automaton. */
	protected gridConstants(): Record<string, number> {
		return {
			width: this.width,
			height: this.height,
			colorsCount: this.colorsCount,
			param: this.getParam(),
			cellSize: this.resolution,
		}
	}

	private createStateBuffer(): GPUBuffer {
		return this.device.createBuffer({
			size: this.width * this.height * 4,
			// COPY_SRC lets tests and the bench read the state back.
			usage:
				GPUBufferUsage.STORAGE |
				GPUBufferUsage.COPY_DST |
				GPUBufferUsage.COPY_SRC,
		})
	}

	/** Creates the compute pipeline and its two bind groups (A→B and B→A). */
	protected initSimulation(): void {
		this.seedBuffer = this.device.createBuffer({
			size: this.seeds.byteLength,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		})
		const layout = this.device.createBindGroupLayout({
			entries: [
				{
					binding: 0,
					visibility: GPUShaderStage.COMPUTE,
					buffer: { type: "read-only-storage" },
				},
				{
					binding: 1,
					visibility: GPUShaderStage.COMPUTE,
					buffer: { type: "storage" },
				},
				{
					binding: 2,
					visibility: GPUShaderStage.COMPUTE,
					buffer: { type: "uniform", hasDynamicOffset: true },
				},
			],
		})
		const code = `${SIM_PRELUDE}\n${this.getComputeSource()}\n${SIM_MAIN}`
		this.computePipeline = this.device.createComputePipeline({
			layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
			compute: {
				module: this.device.createShaderModule({ code }),
				constants: this.gridConstants(),
			},
		})
		const bindGroup = (from: GPUBuffer, to: GPUBuffer): GPUBindGroup =>
			this.device.createBindGroup({
				layout,
				entries: [
					{ binding: 0, resource: { buffer: from } },
					{ binding: 1, resource: { buffer: to } },
					{ binding: 2, resource: { buffer: this.seedBuffer, size: 16 } },
				],
			})
		this.computeBindGroups = [
			bindGroup(this.stateBuffers[0], this.stateBuffers[1]),
			bindGroup(this.stateBuffers[1], this.stateBuffers[0]),
		]
	}

	private initDisplay(format: GPUTextureFormat): void {
		const module = this.device.createShaderModule({ code: DISPLAY_WGSL })
		const layout = this.device.createBindGroupLayout({
			entries: [
				{
					binding: 0,
					visibility: GPUShaderStage.FRAGMENT,
					buffer: { type: "read-only-storage" },
				},
				{
					binding: 1,
					visibility: GPUShaderStage.FRAGMENT,
					buffer: { type: "read-only-storage" },
				},
			],
		})
		this.renderPipeline = this.device.createRenderPipeline({
			layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
			vertex: { module, entryPoint: "vs", constants: this.gridConstants() },
			fragment: {
				module,
				entryPoint: "fs",
				targets: [{ format }],
				constants: this.gridConstants(),
			},
		})
		const bindGroup = (state: GPUBuffer): GPUBindGroup =>
			this.device.createBindGroup({
				layout,
				entries: [
					{ binding: 0, resource: { buffer: state } },
					{ binding: 1, resource: { buffer: this.paletteBuffer } },
				],
			})
		this.renderBindGroups = [
			bindGroup(this.stateBuffers[0]),
			bindGroup(this.stateBuffers[1]),
		]
	}

	/** Initial state: random color ids. Langton overrides it with an empty grid. */
	protected fillInitialState(): void {
		const ids = new Uint32Array(this.width * this.height)
		for (let i = 0; i < ids.length; i++) {
			ids[i] = Math.floor(Math.random() * this.colorsCount)
		}
		this.device.queue.writeBuffer(this.stateBuffers[this.readIndex], 0, ids)
	}

	/** Overwrites cells of the current state, starting at cell index `offset` (row-major, row 0 on top). */
	protected writeCells(offset: number, ids: Uint32Array): void {
		this.device.queue.writeBuffer(
			this.stateBuffers[this.readIndex],
			offset * 4,
			ids,
		)
	}

	/**
	 * Encodes n simulation steps (n ≤ maxStepsPerSubmit). Each dispatch is its own usage scope,
	 * so the steps run in order in a single pass.
	 */
	protected encodeSteps(encoder: GPUCommandEncoder, n: number): void {
		for (let k = 0; k < n; k++) {
			this.seeds[k * SEED_STRIDE_U32] = ++this.stepCount
		}
		this.device.queue.writeBuffer(
			this.seedBuffer,
			0,
			this.seeds,
			0,
			n * SEED_STRIDE_U32,
		)
		const pass = encoder.beginComputePass()
		pass.setPipeline(this.computePipeline)
		const x = Math.ceil(this.width / WORKGROUP_X)
		const y = Math.ceil(this.height / WORKGROUP_Y)
		for (let k = 0; k < n; k++) {
			pass.setBindGroup(0, this.computeBindGroups[this.readIndex], [
				k * SEED_STRIDE_BYTES,
			])
			pass.dispatchWorkgroups(x, y)
			this.readIndex = 1 - this.readIndex
		}
		pass.end()
	}

	private encodeDisplay(encoder: GPUCommandEncoder): void {
		const pass = encoder.beginRenderPass({
			colorAttachments: [
				{
					view: this.context.getCurrentTexture().createView(),
					loadOp: "clear",
					storeOp: "store",
					clearValue: { r: 0, g: 0, b: 0, a: 1 },
				},
			],
		})
		pass.setPipeline(this.renderPipeline)
		pass.setBindGroup(0, this.renderBindGroups[this.readIndex])
		pass.draw(3)
		pass.end()
	}

	/** n steps then one draw, in a single submit. */
	private stepAndDraw(n: number): void {
		const encoder = this.device.createCommandEncoder()
		this.encodeSteps(encoder, n)
		this.encodeDisplay(encoder)
		this.device.queue.submit([encoder.finish()])
	}

	/** Steps run on each animation frame. Takes effect on the next frame, no reset needed. */
	setStepsPerFrame(n: number): void {
		this.stepsPerFrame = Math.min(
			this.maxStepsPerSubmit,
			Math.max(1, Math.round(n)),
		)
	}

	/** Bench API: run n simulation steps without drawing. */
	stepMany(n: number): void {
		let remaining = n
		while (remaining > 0) {
			const k = Math.min(remaining, this.maxStepsPerSubmit)
			const encoder = this.device.createCommandEncoder()
			this.encodeSteps(encoder, k)
			this.device.queue.submit([encoder.finish()])
			remaining -= k
		}
	}

	/** Draws the current state. */
	draw(): void {
		const encoder = this.device.createCommandEncoder()
		this.encodeDisplay(encoder)
		this.device.queue.submit([encoder.finish()])
	}

	/** Bench API: resolve once the GPU has finished all submitted work. */
	finish(): Promise<void> {
		return this.device.queue.onSubmittedWorkDone()
	}

	private stop(): void {
		if (this.frameId !== undefined) {
			cancelAnimationFrame(this.frameId)
			this.frameId = undefined
		}
	}

	/** Stops the loop and empties the grid. */
	clear(): void {
		this.stop()
		const encoder = this.device.createCommandEncoder()
		encoder.clearBuffer(this.stateBuffers[this.readIndex])
		this.device.queue.submit([encoder.finish()])
		this.draw()
	}

	/**
	 * Runs stepsPerFrame steps on each animation frame. `_intervalMs` is ignored: the speed is the
	 * steps per frame. `maxIterations` counts frames, so a higher speed does not shorten the run.
	 */
	start(_intervalMs: number, maxIterations = Number.POSITIVE_INFINITY): void {
		this.stop()
		let frames = 0
		const frame = (): void => {
			this.stepAndDraw(this.stepsPerFrame)
			this.frameId =
				++frames < maxIterations ? requestAnimationFrame(frame) : undefined
		}
		this.frameId = requestAnimationFrame(frame)
	}

	/** Releases the GPU resources. The shared device stays alive. */
	dispose(): void {
		this.stop()
		this.paletteBuffer?.destroy()
		this.seedBuffer?.destroy()
		for (const buffer of this.stateBuffers ?? []) buffer.destroy()
		this.context?.unconfigure()
	}
}
