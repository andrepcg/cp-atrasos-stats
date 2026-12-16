import { error, handleApi } from './api.ts';
import type { Env } from './env.ts';
import { tick } from './tick.ts';

/** Anything but this machine would be sent CP's keys. */
const localOnly = (url: string | undefined) => (url && ['localhost', '127.0.0.1', '[::1]'].includes(URL.parse(url)?.hostname ?? '') ? url : undefined);

export default {
	async scheduled(controller, env) {
		const started = Date.now();
		const result = await tick(env.DB, controller.scheduledTime, { stub: localOnly(env.STUB_URL) });
		const line = JSON.stringify({ ...result, ms: Date.now() - started });
		if (result.outcome !== 'failed') console.log(line);
		else console.error(line);
	},

	async fetch(req, env, ctx) {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			return error(405, 'method not allowed', { Allow: 'GET, HEAD' });
		}
		try {
			const res = await handleApi(req, env, ctx);
			if (!res) return env.ASSETS.fetch(req);
			return req.method === 'HEAD' ? new Response(null, res) : res;
		} catch (e) {
			console.error(JSON.stringify({ route: new URL(req.url).pathname, error: e instanceof Error ? e.message : 'unknown' }));
			return error(500, 'internal error');
		}
	},
} satisfies ExportedHandler<Env>;
