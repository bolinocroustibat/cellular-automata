import { execSync } from "node:child_process"
import { defineConfig } from "vite"

// CI passes APP_VERSION, so the build and the Sentry release share the same version.
function readAppVersion(): string {
	if (process.env.APP_VERSION) return process.env.APP_VERSION
	try {
		return execSync("git describe --tags", {
			stdio: ["ignore", "pipe", "ignore"],
		})
			.toString()
			.trim()
	} catch {
		return "dev"
	}
}

export default defineConfig({
	base: "",
	define: {
		__APP_VERSION__: JSON.stringify(readAppVersion()),
	},
})
