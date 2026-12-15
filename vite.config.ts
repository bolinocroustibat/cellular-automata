import { defineConfig } from "vite"

export default defineConfig({
	base: "",
	define: {
		__APP_VERSION__: JSON.stringify(
			process.env.APP_VERSION || process.env.npm_package_version,
		),
	},
})
