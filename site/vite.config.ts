import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Preloads the one font file every page needs, so text does not reflow when it arrives. */
function preloadFont(): Plugin {
	return {
		name: 'preload-font',
		apply: 'build',
		transformIndexHtml: {
			order: 'post',
			handler(_html, ctx) {
				const file = Object.keys(ctx.bundle ?? {}).find((f) => /archivo-latin-wdth-normal.*\.woff2$/.test(f));
				if (!file) return [];
				return [
					{
						tag: 'link',
						attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${file}` },
						injectTo: 'head',
					},
				];
			},
		},
	};
}

export default defineConfig({
	plugins: [react(), tailwindcss(), preloadFont()],
	// the CSP has no data: sources, so nothing may be inlined
	build: { assetsInlineLimit: 0, target: 'es2023' },
	server: {
		port: 5173,
		strictPort: true,
		proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:8787' },
	},
});
