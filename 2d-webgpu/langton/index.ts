import type { RGB } from "../../types/RGB"
import { Automaton2DWebGPU, GRID_WGSL } from "../automaton2d-webgpu"

/** Langton runs its steps as one loop on the GPU, so a frame can hold many of them. */
const MAX_STEPS_PER_FRAME = 100_000

// One GPU thread moves the ant `run.steps` times over a single state buffer, updated in place.
// White (0) turns 90° clockwise, black (1) counter-clockwise; the cell flips, the ant moves on.
// Neighbors wrap on both axes. Row 0 is the top row of the screen.
const ANT_WGSL = /* wgsl */ `
${GRID_WGSL}
@group(0) @binding(0) var<storage, read_write> state: array<u32>;
struct Ant {
  x: i32,
  y: i32,
  dx: i32,
  dy: i32,
}
@group(0) @binding(1) var<storage, read_write> ant: Ant;
struct Run {
  steps: u32,
}
@group(0) @binding(2) var<uniform> run: Run;

@compute @workgroup_size(1)
fn main() {
  let w = i32(width);
  let h = i32(height);
  var a = ant;
  for (var i = 0u; i < run.steps; i++) {
    let index = u32(a.y) * width + u32(a.x);
    let isWhite = state[index] == 0u;
    state[index] = select(0u, 1u, isWhite);
    let dx = a.dx;
    let dy = a.dy;
    if (isWhite) {
      a.dx = -dy;
      a.dy = dx;
    } else {
      a.dx = dy;
      a.dy = -dx;
    }
    a.x = (a.x + a.dx + w) % w;
    a.y = (a.y + a.dy + h) % h;
  }
  ant = a;
}
`

/** Langton's ant on WebGPU, entirely on the GPU: no readback. */
export class Langton2DWebGPU extends Automaton2DWebGPU {
	protected readonly maxStepsPerSubmit = MAX_STEPS_PER_FRAME
	private antBuffer!: GPUBuffer
	private runBuffer!: GPUBuffer
	private antPipeline!: GPUComputePipeline
	private antBindGroup!: GPUBindGroup

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		paletteColors?: RGB[],
		resolution = 2,
	) {
		super(canvasEl, width, height, 2, paletteColors, resolution)
	}

	protected getComputeSource(): string {
		return ANT_WGSL
	}

	/** One pipeline over stateBuffers[0] only: the ant updates the grid in place. */
	protected initSimulation(): void {
		this.antBuffer = this.device.createBuffer({
			size: 16,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		})
		this.runBuffer = this.device.createBuffer({
			size: 16,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		})
		this.antPipeline = this.device.createComputePipeline({
			layout: "auto",
			compute: {
				module: this.device.createShaderModule({
					code: this.getComputeSource(),
				}),
				constants: this.gridConstants(),
			},
		})
		this.antBindGroup = this.device.createBindGroup({
			layout: this.antPipeline.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: { buffer: this.stateBuffers[0] } },
				{ binding: 1, resource: { buffer: this.antBuffer } },
				{ binding: 2, resource: { buffer: this.runBuffer } },
			],
		})
	}

	/** Empty grid, ant at the center facing left (like 2d/langton). */
	protected fillInitialState(): void {
		this.device.queue.writeBuffer(
			this.antBuffer,
			0,
			Int32Array.of(
				Math.floor(this.width / 2),
				Math.floor(this.height / 2),
				-1,
				0,
			),
		)
		const encoder = this.device.createCommandEncoder()
		encoder.clearBuffer(this.stateBuffers[0])
		this.device.queue.submit([encoder.finish()])
	}

	protected encodeSteps(encoder: GPUCommandEncoder, n: number): void {
		this.device.queue.writeBuffer(this.runBuffer, 0, Uint32Array.of(n))
		const pass = encoder.beginComputePass()
		pass.setPipeline(this.antPipeline)
		pass.setBindGroup(0, this.antBindGroup)
		pass.dispatchWorkgroups(1)
		pass.end()
	}

	/** Empty grid, as the base does, and the ant back at the center. */
	clear(): void {
		super.clear()
		this.fillInitialState()
	}

	dispose(): void {
		super.dispose()
		this.antBuffer?.destroy()
		this.runBuffer?.destroy()
	}
}
