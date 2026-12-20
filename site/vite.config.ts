import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { SITE_URL, buildSitemap } from './src/lib/sitemap.ts';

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

/** Writes sitemap.xml from the agg/ files that the pipeline put in public/ before the build. */
function sitemap(): Plugin {
	let publicDir = '';
	const read = (file: string) => {
		try {
			return JSON.parse(readFileSync(join(publicDir, 'agg', file), 'utf8'));
		} catch {
			return null;
		}
	};
	return {
		name: 'sitemap',
		apply: 'build',
		configResolved(config) {
			publicDir = config.publicDir;
		},
		generateBundle() {
			const meta = read('meta.json');
			if (!meta) this.warn('no agg/meta.json, the sitemap lists the fixed pages only');
			const source = buildSitemap(process.env.SITE_URL || SITE_URL, meta, read('trains/index.json'), read('stations/index.json'));
			this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source });
		},
	};
}

export default defineConfig({
	plugins: [react(), tailwindcss(), preloadFont(), sitemap()],
	// the CSP has no data: sources, so nothing may be inlined
	build: { assetsInlineLimit: 0, target: 'es2023' },
	server: {
		port: 5173,
		strictPort: true,
		proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:8787' },
	},
});
