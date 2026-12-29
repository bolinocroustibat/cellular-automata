import { OrbitControls } from "three/examples/jsm/controls/OrbitControls"
import {
	Fn,
	float,
	instancedArray,
	instanceIndex,
	positionLocal,
	select,
	storage,
	uint,
	uniform,
	vertexStage,
} from "three/tsl"
import * as THREE from "three/webgpu"
import type { Cell } from "../types/Cell"
import type { RGB } from "../types/RGB"
import { getGpuDevice, WebGPUUnavailableError } from "../utils/gpuDevice"
import { pickColors } from "../utils/pickColors"

/** A uint node of the TSL graph. */
export type UintNode = ReturnType<typeof uint>

type StorageNode = ReturnType<typeof instancedArray>

/**
 * Base for the 3D automata, on WebGPU only. The state lives in a GPU storage buffer of color ids,
 * `index = x + y * N + z * N²`, with room for two generations: a compute shader reads the
 * current half and writes the next one into the other half, and the instanced cubes read their
 * color from the current half. Nothing goes back to the CPU.
 */
export abstract class Automaton3D {
	protected canvasEl: HTMLCanvasElement
	protected width: number
	protected height: number
	protected cubeDimension: number
	protected readonly halfCubeDimension: number
	protected cellSize: number
	protected cellFilling: number
	protected colors: Cell[]
	/** Color id per cell for two generations: the current one starts at `offset`. */
	protected state!: StorageNode
	/** Start of the current generation in state: 0 or N³. Swapped after each step. */
	protected readonly offset = uniform(0, "uint")
	/** Start of the next generation in state: N³ or 0. */
	private readonly nextOffset = uniform(0, "uint")
	private stepNode!: THREE.ComputeNode
	private initialRotationSpeed: number
	private rotationDirectionX: number
	private rotationDirectionY: number
	private rotationDirectionZ: number
	protected scene: THREE.Scene
	protected cellGroup: THREE.Group
	/** One instance per cell: a single draw call for the whole cube. */
	protected cells!: THREE.InstancedMesh
	protected camera: THREE.PerspectiveCamera
	protected controls!: OrbitControls
	private isUserInteracting = false
	protected renderer!: THREE.WebGPURenderer
	private device!: GPUDevice
	private animationFrameId?: number
	renderInterval: NodeJS.Timeout

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		resolution: number,
		colorsCount: number,
		paletteColors?: RGB[],
	) {
		this.canvasEl = canvasEl
		this.width = width
		this.height = height
		this.cubeDimension = resolution
		this.cellSize = Math.min(width, height) / resolution / 4
		this.cellFilling = 1.0
		this.colors = pickColors(colorsCount, paletteColors)
		this.initialRotationSpeed = 0.0001

		this.halfCubeDimension = this.cubeDimension / 2

		this.scene = new THREE.Scene()
		this.cellGroup = new THREE.Group()
		this.cellGroup.position.set(0, 0, 0)
		this.scene.add(this.cellGroup)

		this.camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000)
		this.camera.position.set(200, 200, 300)
		this.camera.lookAt(0, 0, 0)
	}

	/** Async setup, awaited by Automaton.create(). Throws WebGPUUnavailableError without WebGPU. */
	async init(): Promise<void> {
		// Getting the device first means WebGPURenderer never falls back to WebGL 2 on its own.
		this.device = await getGpuDevice()
		this.renderer = new THREE.WebGPURenderer({
			canvas: this.canvasEl,
			device: this.device,
			// Opaque black background, like WebGLRenderer's default.
			alpha: false,
		})
		await this.renderer.init()
		const backend = this.renderer.backend as { isWebGPUBackend?: boolean }
		if (!backend.isWebGPUBackend)
			throw new WebGPUUnavailableError("WebGPURenderer is not on WebGPU")
		this.renderer.setSize(this.width, this.height)

		this.controls = new OrbitControls(this.camera, this.canvasEl)
		this.controls.enableDamping = true
		this.controls.dampingFactor = 0.05
		this.controls.rotateSpeed = 0.5

		this.controls.addEventListener("start", () => {
			this.isUserInteracting = true
		})

		this.setInitialState()
		this.stepNode = this.createStepNode()
		this.renderer.render(this.scene, this.camera)
		this.setRandomRotationDirections()
		this.animate()
	}

	clear = (): void => {
		if (this.animationFrameId) {
			cancelAnimationFrame(this.animationFrameId)
			this.animationFrameId = undefined
		}

		if (this.renderInterval) {
			clearInterval(this.renderInterval)
		}

		this.controls?.dispose()

		if (this.cells) {
			this.cells.geometry.dispose()
			if (this.cells.material instanceof THREE.Material) {
				this.cells.material.dispose()
			}
			this.cells.dispose()
		}

		if (this.scene) {
			this.scene.remove(this.cellGroup)
		}

		// The shared device stays: the renderer only destroys a device it created.
		this.renderer?.dispose()
	}

	private setRandomRotationDirections(): void {
		this.rotationDirectionX = Math.random() < 0.5 ? 1 : -1
		this.rotationDirectionY = Math.random() < 0.5 ? 1 : -1
		this.rotationDirectionZ = Math.random() < 0.5 ? 1 : -1
	}

	private animate = (): void => {
		this.animationFrameId = requestAnimationFrame(this.animate)
		this.controls.update()

		if (!this.isUserInteracting) {
			this.cellGroup.rotation.x +=
				this.initialRotationSpeed * this.rotationDirectionX
			this.cellGroup.rotation.y +=
				this.initialRotationSpeed * this.rotationDirectionY
			this.cellGroup.rotation.z +=
				this.initialRotationSpeed * this.rotationDirectionZ
		}

		this.renderer.render(this.scene, this.camera)
	}

	start = (stateUpdatesPerSecond: number): void => {
		if (this.renderInterval) {
			clearInterval(this.renderInterval)
		}

		const intervalMs = 1000 / stateUpdatesPerSecond
		this.renderInterval = setInterval(() => {
			this.step()
		}, intervalMs)
	}

	/** One generation on the GPU: the rule writes the next half, which becomes the current one. */
	step(): void {
		this.beforeStep()
		this.renderer.compute(this.stepNode)
		;[this.offset.value, this.nextOffset.value] = [
			this.nextOffset.value,
			this.offset.value,
		]
	}

	/** Bench API: stops the render loop, so timings only see the bench's own GPU work. */
	pauseRendering(): void {
		if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId)
		this.animationFrameId = undefined
	}

	/** Bench API: restarts the render loop. */
	resumeRendering(): void {
		if (!this.animationFrameId) this.animate()
	}

	/** Bench API: draws one frame. */
	draw(): void {
		this.renderer.render(this.scene, this.camera)
	}

	/** Bench API: resolves once the GPU has finished the submitted work. */
	finish(): Promise<void> {
		return this.device.queue.onSubmittedWorkDone()
	}

	/**
	 * The rule, as a TSL expression: the next color id of a cell from its own id and the ids of
	 * its 26 neighbors (wrapped on every axis).
	 */
	protected abstract rule(current: UintNode, neighbors: UintNode[]): UintNode

	/** Runs before each step, e.g. to change a per-step uniform. */
	protected beforeStep(): void {}

	private createStepNode(): THREE.ComputeNode {
		const n = this.cubeDimension
		const count = n * n * n
		const state = this.state
		const current = (index: UintNode): UintNode =>
			state.element(this.offset.add(index))

		return Fn(() => {
			const i = instanceIndex
			const x = i.mod(uint(n)).toVar()
			const y = i.div(uint(n)).mod(uint(n)).toVar()
			const z = i.div(uint(n * n)).toVar()
			// Wrapped coordinates of the previous, current and next slice on each axis.
			const wrapped = (v: UintNode): UintNode[] => [
				select(v.equal(uint(0)), uint(n - 1), v.sub(uint(1))).toVar(),
				v,
				select(v.equal(uint(n - 1)), uint(0), v.add(uint(1))).toVar(),
			]
			const xs = wrapped(x)
			const ys = wrapped(y).map((v) => v.mul(uint(n)).toVar())
			const zs = wrapped(z).map((v) => v.mul(uint(n * n)).toVar())
			const neighbors: UintNode[] = []
			for (let dz = 0; dz < 3; dz++) {
				for (let dy = 0; dy < 3; dy++) {
					for (let dx = 0; dx < 3; dx++) {
						if (dz === 1 && dy === 1 && dx === 1) continue
						neighbors.push(current(xs[dx].add(ys[dy]).add(zs[dz])).toVar())
					}
				}
			}
			state
				.element(this.nextOffset.add(i))
				.assign(this.rule(current(i), neighbors))
		})().compute(count)
	}

	protected setInitialState = (): void => {
		const n = this.cubeDimension
		const count = n * n * n
		this.state = instancedArray(count * 2, "uint")
		this.offset.value = 0
		this.nextOffset.value = count
		const ids = this.state.value.array as Uint32Array

		const size = this.cellSize * this.cellFilling
		const geometry = new THREE.BoxGeometry(size, size, size)
		const material = new THREE.MeshBasicNodeMaterial({
			transparent: true,
			opacity: 0.1,
			depthWrite: false,
		})
		// Palette in the working color space, as THREE.Color reads it: one vec4 per color id.
		const color = new THREE.Color()
		const paletteRgba = new Float32Array(this.colors.length * 4)
		for (const { id, colorRgb } of this.colors) {
			color.setRGB(colorRgb[0] / 255, colorRgb[1] / 255, colorRgb[2] / 255)
			paletteRgba.set([color.r, color.g, color.b, 1], id * 4)
		}
		const palette = instancedArray(paletteRgba, "vec4").toReadOnly()
		// A vertex shader can only read storage buffers: use a read-only view of the state.
		const ids3d = storage(this.state.value, "uint").toReadOnly()
		const id = ids3d.element(this.offset.add(instanceIndex))
		material.colorNode = vertexStage(palette.element(id).xyz)
		// Color id 0 is empty: its cube shrinks to a point, so it is neither seen nor drawn.
		material.positionNode = positionLocal.mul(
			select(id.equal(uint(0)), float(0), float(1)),
		)
		this.cells = new THREE.InstancedMesh(geometry, material, count)

		const matrix = new THREE.Matrix4()
		for (let z = 0; z < n; z++) {
			for (let y = 0; y < n; y++) {
				for (let x = 0; x < n; x++) {
					const i = x + y * n + z * n * n
					ids[i] = Math.floor(Math.random() * this.colors.length)
					matrix.makeTranslation(
						(x - this.halfCubeDimension) * this.cellSize,
						(y - this.halfCubeDimension) * this.cellSize,
						(z - this.halfCubeDimension) * this.cellSize,
					)
					this.cells.setMatrixAt(i, matrix)
				}
			}
		}

		this.cellGroup.add(this.cells)
	}
}
