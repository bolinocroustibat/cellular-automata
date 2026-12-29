import * as Sentry from "@sentry/browser"

/** Thrown when the browser has no WebGPU, or no adapter for it. */
export class WebGPUUnavailableError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "WebGPUUnavailableError"
	}
}

let devicePromise: Promise<GPUDevice> | undefined

/**
 * One WebGPU device for the whole app, shared by every GPU automaton (2D now, 3D later),
 * so a reset or a resize does not request a new one. A lost device is requested again
 * on the next call.
 */
export function getGpuDevice(): Promise<GPUDevice> {
	devicePromise ??= requestDevice().catch((error: unknown) => {
		devicePromise = undefined
		throw error
	})
	return devicePromise
}

async function requestDevice(): Promise<GPUDevice> {
	if (!navigator.gpu)
		throw new WebGPUUnavailableError("navigator.gpu is missing")
	const adapter = await navigator.gpu.requestAdapter()
	if (!adapter) throw new WebGPUUnavailableError("No WebGPU adapter")

	Sentry.setTag("gpu.vendor", adapter.info.vendor || "unknown")
	Sentry.setTag("gpu.architecture", adapter.info.architecture || "unknown")

	const device = await adapter.requestDevice()
	void device.lost.then((info) => {
		devicePromise = undefined
		if (info.reason !== "destroyed") {
			Sentry.captureMessage(`WebGPU device lost: ${info.message}`, "error")
		}
	})
	device.addEventListener("uncapturederror", (event) => {
		const { error } = event as GPUUncapturedErrorEvent
		console.error("WebGPU error:", error.message)
		Sentry.captureException(new Error(`WebGPU: ${error.message}`))
	})
	return device
}

const MESSAGE_ID = "webgpu-required"

/** Shows a "WebGPU required" notice over the page. */
export function showWebGPURequired(): void {
	if (document.getElementById(MESSAGE_ID)) return
	const message = document.createElement("p")
	message.id = MESSAGE_ID
	message.textContent =
		"WebGPU required: this automaton needs a browser with WebGPU (recent Chrome, Edge, Safari or Firefox)."
	document.body.append(message)
}

export function hideWebGPURequired(): void {
	document.getElementById(MESSAGE_ID)?.remove()
}
