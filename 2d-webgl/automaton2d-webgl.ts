import type { Cell } from "../types/Cell"
import type { RGB } from "../types/RGB"
import { pickColors } from "../utils/pickColors"

// Fullscreen quad vertex shader (GLSL ES 3.00). Passes through NDC positions and maps them to
// texture coordinates in [0, 1]: a_position in [-1, 1] → v_uv in [0, 1].
const VERT = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

// Display fragment shader (GLSL ES 3.00): samples the state texture (R channel = color id in [0,1]),
// decodes the id, looks up RGB in the 1D palette texture. Flips v_uv.y so that
// state row 0 appears at the top of the screen (same as Canvas 2D).
// Snaps to cell centers so each cell covers an integer block of screen pixels.
const DISPLAY_FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_state;
uniform sampler2D u_palette;
uniform float u_colorsCount;
uniform vec2 u_gridSize;
in vec2 v_uv;
out vec4 out_color;
void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 cell = (floor(uv * u_gridSize) + 0.5) / u_gridSize;
  float v = texture(u_state, cell).r;
  float id = floor(v * u_colorsCount + 0.5);
  float u = (id + 0.5) / u_colorsCount;
  out_color = vec4(texture(u_palette, vec2(u, 0.5)).rgb, 1.0);
}
`

// Fullscreen quad as two triangles in NDC: two triangles covering [-1,1]×[-1,1] (xy per vertex).
const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1])

function createProgram(
	gl: WebGL2RenderingContext,
	vertSource: string,
	fragSource: string,
): WebGLProgram {
	const vert = gl.createShader(gl.VERTEX_SHADER)
	if (!vert) throw new Error("Could not create vertex shader")
	gl.shaderSource(vert, vertSource)
	gl.compileShader(vert)
	if (!gl.getShaderParameter(vert, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(vert)
		gl.deleteShader(vert)
		throw new Error(`Vertex shader: ${log}`)
	}
	const frag = gl.createShader(gl.FRAGMENT_SHADER)
	if (!frag) throw new Error("Could not create fragment shader")
	gl.shaderSource(frag, fragSource)
	gl.compileShader(frag)
	if (!gl.getShaderParameter(frag, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(frag)
		gl.deleteShader(vert)
		gl.deleteShader(frag)
		throw new Error(`Fragment shader: ${log}`)
	}
	const program = gl.createProgram()
	if (!program) throw new Error("Could not create program")
	gl.attachShader(program, vert)
	gl.attachShader(program, frag)
	gl.linkProgram(program)
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		const log = gl.getProgramInfoLog(program)
		gl.deleteProgram(program)
		gl.deleteShader(vert)
		gl.deleteShader(frag)
		throw new Error(`Program link: ${log}`)
	}
	gl.deleteShader(vert)
	gl.deleteShader(frag)
	return program
}

function createPaletteTexture(
	gl: WebGL2RenderingContext,
	colors: Cell[],
): WebGLTexture {
	const data = new Uint8Array(colors.length * 3)
	for (let i = 0; i < colors.length; i++) {
		const [r, g, b] = colors[i].colorRgb
		data[i * 3] = Math.round(r)
		data[i * 3 + 1] = Math.round(g)
		data[i * 3 + 2] = Math.round(b)
	}
	const tex = gl.createTexture()
	if (!tex) throw new Error("Could not create palette texture")
	gl.bindTexture(gl.TEXTURE_2D, tex)
	gl.texImage2D(
		gl.TEXTURE_2D,
		0,
		gl.RGB8,
		colors.length,
		1,
		0,
		gl.RGB,
		gl.UNSIGNED_BYTE,
		data,
	)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
	gl.bindTexture(gl.TEXTURE_2D, null)
	return tex
}

/** Encode color id 0..N-1 as R channel id/N so shader floor(v*N+0.5) recovers id. */
function stateIdsToRgbaUpload(
	stateIds: Uint8Array,
	colorsCount: number,
): Uint8Array {
	const rgba = new Uint8Array(stateIds.length * 4)
	for (let i = 0; i < stateIds.length; i++) {
		const id = Math.min(stateIds[i], colorsCount - 1)
		const norm = id / colorsCount
		rgba[i * 4] = Math.min(255, Math.round(norm * 255))
		rgba[i * 4 + 1] = 0
		rgba[i * 4 + 2] = 0
		rgba[i * 4 + 3] = 255
	}
	return rgba
}

/** Yields without the 4 ms clamp of nested setTimeout calls. */
function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => {
		const channel = new MessageChannel()
		channel.port1.onmessage = () => resolve()
		channel.port2.postMessage(null)
	})
}

/** Cell size in screen pixels. WebGL resolution stays in 1–4. */
function clampCellSize(resolution: number): number {
	const rounded = Math.round(resolution)
	if (!Number.isFinite(rounded) || rounded < 1) return 1
	if (rounded > 4) return 4
	return rounded
}

/**
 * Abstract base for 2D WebGL automatons. Subclasses provide the simulation shader via
 * getSimFragSource() and optional algorithm-specific uniforms via setSimUniforms().
 * The simulation grid is one cell per texel. Resolution is the cell size in screen pixels (1–4).
 */
export abstract class Automaton2DWebGL {
	protected gl: WebGL2RenderingContext
	/** Grid size in cells. Simulation textures and steps use these, not screen pixels. */
	protected width: number
	protected height: number
	protected resolution: number
	private displayWidth: number
	private displayHeight: number
	protected displayProgram: WebGLProgram
	protected simProgram: WebGLProgram
	protected quadBuffer: WebGLBuffer
	protected stateTextures: [WebGLTexture, WebGLTexture]
	protected fbos: [WebGLFramebuffer, WebGLFramebuffer]
	protected readIndex: number
	protected paletteTexture: WebGLTexture
	protected stateIds: Uint8Array
	protected colors: Cell[]
	protected colorsCount: number
	renderInterval: NodeJS.Timeout | undefined

	/** Subclasses return the simulation fragment shader source (GLSL ES 3.00). */
	protected abstract getSimFragSource(): string

	/** Subclasses override to set algorithm-specific uniforms before the sim draw. Default: no-op. */
	protected setSimUniforms(_program: WebGLProgram): void {}

	constructor(
		canvasEl: HTMLCanvasElement,
		width: number,
		height: number,
		colorsCount: number,
		paletteColors?: RGB[],
		resolution = 1,
	) {
		const gl = canvasEl.getContext("webgl2")
		if (!gl) throw new Error("WebGL2 not supported")
		this.gl = gl

		this.resolution = clampCellSize(resolution)
		this.displayWidth = width - (width % this.resolution)
		this.displayHeight = height - (height % this.resolution)
		if (this.displayWidth < this.resolution) this.displayWidth = this.resolution
		if (this.displayHeight < this.resolution)
			this.displayHeight = this.resolution
		this.width = this.displayWidth / this.resolution
		this.height = this.displayHeight / this.resolution
		this.colorsCount = colorsCount
		canvasEl.width = this.displayWidth
		canvasEl.height = this.displayHeight
		canvasEl.style.margin = "auto"

		this.colors = pickColors(this.colorsCount, paletteColors)
		this.displayProgram = createProgram(this.gl, VERT, DISPLAY_FRAG)
		this.simProgram = createProgram(this.gl, VERT, this.getSimFragSource())

		const quadBuffer = this.gl.createBuffer()
		if (!quadBuffer) throw new Error("Could not create buffer")
		this.quadBuffer = quadBuffer
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quadBuffer)
		this.gl.bufferData(this.gl.ARRAY_BUFFER, QUAD, this.gl.STATIC_DRAW)

		this.stateIds = new Uint8Array(this.width * this.height)
		this.stateTextures = [this.createStateTexture(), this.createStateTexture()]
		const fbo0 = this.gl.createFramebuffer()
		const fbo1 = this.gl.createFramebuffer()
		if (!fbo0 || !fbo1) throw new Error("Could not create framebuffers")
		this.fbos = [fbo0, fbo1]
		for (let i = 0; i < 2; i++) {
			this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbos[i])
			this.gl.framebufferTexture2D(
				this.gl.FRAMEBUFFER,
				this.gl.COLOR_ATTACHMENT0,
				this.gl.TEXTURE_2D,
				this.stateTextures[i],
				0,
			)
		}
		this.readIndex = 0
		this.paletteTexture = createPaletteTexture(this.gl, this.colors)

		this.fillRandomAndDraw()
	}

	private createStateTexture(): WebGLTexture {
		const tex = this.gl.createTexture()
		if (!tex) throw new Error("Could not create state texture")
		this.gl.bindTexture(this.gl.TEXTURE_2D, tex)
		this.gl.texImage2D(
			this.gl.TEXTURE_2D,
			0,
			this.gl.RGBA8,
			this.width,
			this.height,
			0,
			this.gl.RGBA,
			this.gl.UNSIGNED_BYTE,
			null,
		)
		this.gl.texParameteri(
			this.gl.TEXTURE_2D,
			this.gl.TEXTURE_MIN_FILTER,
			this.gl.NEAREST,
		)
		this.gl.texParameteri(
			this.gl.TEXTURE_2D,
			this.gl.TEXTURE_MAG_FILTER,
			this.gl.NEAREST,
		)
		this.gl.texParameteri(
			this.gl.TEXTURE_2D,
			this.gl.TEXTURE_WRAP_S,
			this.gl.REPEAT,
		)
		this.gl.texParameteri(
			this.gl.TEXTURE_2D,
			this.gl.TEXTURE_WRAP_T,
			this.gl.REPEAT,
		)
		this.gl.bindTexture(this.gl.TEXTURE_2D, null)
		return tex
	}

	protected uploadStateToTexture(tex: WebGLTexture): void {
		const rgba = stateIdsToRgbaUpload(this.stateIds, this.colorsCount)
		this.gl.bindTexture(this.gl.TEXTURE_2D, tex)
		this.gl.texImage2D(
			this.gl.TEXTURE_2D,
			0,
			this.gl.RGBA8,
			this.width,
			this.height,
			0,
			this.gl.RGBA,
			this.gl.UNSIGNED_BYTE,
			rgba,
		)
		this.gl.bindTexture(this.gl.TEXTURE_2D, null)
	}

	/** Override in subclasses (e.g. Langton) to use custom step logic. Default: runSimStep(). */
	protected performSimStep(): void {
		this.runSimStep()
	}

	/** One sim step on GPU: read stateTextures[readIndex], write to the other, then swap. */
	private runSimStep(): void {
		const writeIndex = 1 - this.readIndex
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbos[writeIndex])
		this.gl.viewport(0, 0, this.width, this.height)
		this.gl.useProgram(this.simProgram)
		this.gl.activeTexture(this.gl.TEXTURE0)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.stateTextures[this.readIndex])
		this.gl.uniform1i(this.gl.getUniformLocation(this.simProgram, "u_state"), 0)
		this.gl.uniform2f(
			this.gl.getUniformLocation(this.simProgram, "u_texelSize"),
			1 / this.width,
			1 / this.height,
		)
		this.setSimUniforms(this.simProgram)
		const posLoc = this.gl.getAttribLocation(this.simProgram, "a_position")
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quadBuffer)
		this.gl.enableVertexAttribArray(posLoc)
		this.gl.vertexAttribPointer(posLoc, 2, this.gl.FLOAT, false, 0, 0)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 6)
		this.readIndex = writeIndex
	}

	protected drawDisplay(): void {
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		this.gl.viewport(0, 0, this.displayWidth, this.displayHeight)
		this.gl.useProgram(this.displayProgram)
		this.gl.activeTexture(this.gl.TEXTURE0)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.stateTextures[this.readIndex])
		this.gl.activeTexture(this.gl.TEXTURE1)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.paletteTexture)
		this.gl.uniform1i(
			this.gl.getUniformLocation(this.displayProgram, "u_state"),
			0,
		)
		this.gl.uniform1i(
			this.gl.getUniformLocation(this.displayProgram, "u_palette"),
			1,
		)
		this.gl.uniform1f(
			this.gl.getUniformLocation(this.displayProgram, "u_colorsCount"),
			this.colorsCount,
		)
		this.gl.uniform2f(
			this.gl.getUniformLocation(this.displayProgram, "u_gridSize"),
			this.width,
			this.height,
		)
		const posLoc = this.gl.getAttribLocation(this.displayProgram, "a_position")
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quadBuffer)
		this.gl.enableVertexAttribArray(posLoc)
		this.gl.vertexAttribPointer(posLoc, 2, this.gl.FLOAT, false, 0, 0)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 6)
	}

	/** Bench API: run n simulation steps without drawing. */
	stepMany(n: number): void {
		for (let i = 0; i < n; i++) this.performSimStep()
	}

	/** Bench API: draw the current state. */
	draw(): void {
		this.drawDisplay()
	}

	/**
	 * Bench API: resolve once the GPU has finished all submitted work. Waits on a fence:
	 * gl.finish() and a readback of the screen do not reliably wait for offscreen draws.
	 */
	async finish(): Promise<void> {
		const gl = this.gl
		const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
		if (!sync) return
		gl.flush()
		while (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) {
			await yieldToEventLoop()
		}
		gl.deleteSync(sync)
	}

	private fillRandomAndDraw(): void {
		for (let i = 0; i < this.stateIds.length; i++) {
			this.stateIds[i] = Math.floor(Math.random() * this.colorsCount)
		}
		this.uploadStateToTexture(this.stateTextures[this.readIndex])
		this.drawDisplay()
	}

	private fillUniformAndDraw(): void {
		this.stateIds.fill(0)
		this.uploadStateToTexture(this.stateTextures[this.readIndex])
		this.drawDisplay()
	}

	private stepAndDisplay(): void {
		this.performSimStep()
		this.drawDisplay()
	}

	clear(): void {
		if (this.renderInterval) {
			clearInterval(this.renderInterval)
			this.renderInterval = undefined
		}
		this.fillUniformAndDraw()
	}

	start(intervalMs: number, maxIterations: number): void {
		let i = 0
		this.renderInterval = setInterval(() => {
			this.stepAndDisplay()
			if (++i >= maxIterations && this.renderInterval) {
				clearInterval(this.renderInterval)
				this.renderInterval = undefined
			}
		}, intervalMs)
	}
}
