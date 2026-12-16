import { defineConfig } from "@lovable.dev/vite-tanstack-config/dist/index.js";
import { nitro } from "nitro/vite";
import { loadEnv } from "vite";
import { fileURLToPath } from "node:url";

const env = {
	...process.env,
	...loadEnv(process.env.NODE_ENV || "development", process.cwd(), ""),
};

const rawApiUrl = env.VITE_API_URL || env.BACKEND_URL || "";

const getProxyTarget = (url: string) => {
	let cleaned = url.trim().replace(/\/+$/, "");

	// If the user specified a URL that ends with /v1, strip it so the /api/** match works correctly
	if (cleaned.endsWith("/v1")) {
		cleaned = cleaned.substring(0, cleaned.length - 3);
	}

	// Ensure it ends with /api (without trailing slash)
	if (!cleaned.endsWith("/api")) {
		cleaned = cleaned + "/api";
	}

	return cleaned + "/**";
};

const proxyTarget = rawApiUrl ? getProxyTarget(rawApiUrl) : "";
if (proxyTarget) {
	console.log("Setting Nitro proxy target to:", proxyTarget);
}

const routeRules: Record<string, any> = {};
if (proxyTarget && !rawApiUrl.includes("localhost") && !rawApiUrl.includes("127.0.0.1")) {
	routeRules["/api/**"] = {
		proxy: proxyTarget,
	};
}

export default defineConfig({
	cloudflare: false,
	plugins: [
		nitro({
			preset: process.env.VERCEL ? "vercel" : undefined,
			routeRules,
		}),
	],
	vite: {
		root: fileURLToPath(new URL(".", import.meta.url)),
		resolve: {
			alias: {
				"@": fileURLToPath(new URL("./src", import.meta.url)),
			},
		},
		server: {
			// Local dev proxy – only used during `npm run dev`
			proxy: rawApiUrl
				? {
					'/api': {
						target: rawApiUrl.replace(/\/api\/v1\/?$/, '').replace(/\/api\/?$/, ''),
						changeOrigin: true,
						secure: false,
					},
				}
				: undefined,
		},
		build: {
			// Split vendor libraries into separately cached chunks.
			// Once a chunk is cached by the browser, re-deploys only invalidate
			// chunks that actually changed — not the entire bundle.
			rollupOptions: {
				output: {
					manualChunks(id: string) {
						// React core — almost never changes, cache for a long time
						if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
							return "vendor-react";
						}
						// TanStack (router + query) — cached separately
						if (id.includes("node_modules/@tanstack/")) {
							return "vendor-tanstack";
						}
						// Icon libraries — large but stable
						if (id.includes("node_modules/react-icons/") || id.includes("node_modules/lucide-react/")) {
							return "vendor-icons";
						}
						// Animation libraries
						if (id.includes("node_modules/framer-motion/") || id.includes("node_modules/gsap/")) {
							return "vendor-animation";
						}
						// Heavy charting & 3D libraries (lazy-loaded on demand, cached independently)
						if (id.includes("node_modules/recharts/") || id.includes("node_modules/d3-")) {
							return "vendor-charts";
						}
						if (id.includes("node_modules/three/")) {
							return "vendor-three";
						}
						// Utilities
						if (id.includes("node_modules/axios/") || id.includes("node_modules/sonner/") || id.includes("node_modules/zustand/")) {
							return "vendor-utils";
						}
					},
				},
			},
		},
	},
});
