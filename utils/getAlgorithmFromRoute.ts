const VALID_ALGOS = [
	"cca-1D",
	"cca-2D",
	"cca-2D-webgpu",
	"cca-3D",
	"conway",
	"conway-webgpu",
	"immigration",
	"immigration-webgpu",
	"quadlife",
	"quadlife-webgpu",
	"langton",
	"langton-webgpu",
	"entropy",
	"entropy-webgpu",
	"entropy-3D",
	"rule30",
	"rule90",
	"rule110",
] as const

/** Ids from before the WebGPU conversion (`conway-webgl`), kept so shared links still work. */
const LEGACY_SUFFIX = /-webgl$/

export function getAlgorithmFromRoute(): string {
	const path = window.location.pathname.slice(1).toLowerCase()
	const isLegacy = LEGACY_SUFFIX.test(path)
	const id = path.replace(LEGACY_SUFFIX, "-webgpu")
	const match = VALID_ALGOS.find((algo) => algo.toLowerCase() === id)
	if (match && isLegacy) window.history.replaceState({}, "", `/${match}`)
	return match ?? "cca-2D-webgpu"
}
