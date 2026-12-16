/** The HTTP routes of shared/src/api.ts. */
import {
	addDays,
	isDate,
	serviceDay,
	SERVICE_DAY_START_HOUR,
	type ErrorResponse,
	type ExportNetworkResponse,
	type ExportStationsResponse,
	type HealthResponse,
} from '@cp/shared';
import type { Env } from './env.ts';
import { exportTrips, readNetwork, readState, readStations } from './store.ts';
import { safeHealth } from './tick.ts';

const HEALTHY_MS = 10 * 60_000;

function json(body: string, status: number, headers: Record<string, string>): Response {
	return new Response(body, {
		status,
		headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers },
	});
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export function error(status: number, message: string, headers: Record<string, string> = {}): Response {
	return json(JSON.stringify({ error: message } satisfies ErrorResponse), status, { ...NO_STORE, ...headers });
}

/** Null when the path is not one of ours. */
export async function handleApi(req: Request, env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>, now = Date.now()): Promise<Response | null> {
	const url = new URL(req.url);
	if (!/^\/(api|export)\//.test(url.pathname)) return null;
	switch (url.pathname) {
		case '/api/today':
			return today(url, env, ctx);
		case '/api/health':
			return health(env, now);
		case '/export/trips':
		case '/export/network':
		case '/export/stations':
			if (!(await authorised(req, env.EXPORT_TOKEN))) return error(401, 'unauthorized', { 'WWW-Authenticate': 'Bearer' });
			return exportRoute(url, env);
		default:
			return error(404, 'not found');
	}
}

async function today(url: URL, env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>): Promise<Response> {
	// Without the query string: a random one must not reach D1.
	const key = new Request(`${url.origin}/api/today`);
	const hit = await caches.default.match(key);
	if (hit) return hit;
	const { today } = await readState(env.DB, ['today']);
	if (!today) return error(503, 'no data yet');
	const res = json(today, 200, { 'Cache-Control': 'public, max-age=60' });
	ctx.waitUntil(caches.default.put(key, res.clone()));
	return res;
}

async function health(env: Env, now: number): Promise<Response> {
	const h = safeHealth((await readState(env.DB, ['health'])).health);
	const ok = h.lastSuccess !== null && now - Date.parse(h.lastSuccess) < HEALTHY_MS;
	return json(JSON.stringify({ ok, ...h } satisfies HealthResponse), ok ? 200 : 503, NO_STORE);
}

/** Compares digests, so neither content nor length of the token shows in the timing. */
async function authorised(req: Request, token: string | undefined): Promise<boolean> {
	if (!token) return false;
	const given = /^Bearer (.+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
	const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
	const [a, b] = await Promise.all([digest(given), digest(token)]);
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
	return diff === 0;
}

/** The parameter's only value; undefined when absent, null when given twice. */
function param(url: URL, name: string): string | undefined | null {
	const all = url.searchParams.getAll(name);
	return all.length > 1 ? null : all[0];
}

/** NaN when malformed. */
function integer(v: string | undefined | null, fallback: number): number {
	if (v === undefined) return fallback;
	return v !== null && /^\d{1,9}$/.test(v) ? Number(v) : NaN;
}

async function exportRoute(url: URL, env: Env): Promise<Response> {
	if (url.pathname === '/export/stations') {
		return json(JSON.stringify({ stations: await readStations(env.DB) } satisfies ExportStationsResponse), 200, NO_STORE);
	}
	const date = param(url, 'date');
	if (!isDate(date)) return error(400, 'invalid date');
	if (url.pathname === '/export/network') {
		const minutes = await readNetwork(env.DB, serviceDayStart(date), serviceDayStart(addDays(date, 1)));
		return json(JSON.stringify({ date, minutes } satisfies ExportNetworkResponse), 200, NO_STORE);
	}
	const after = integer(param(url, 'after'), 0);
	const limit = integer(param(url, 'limit'), 200);
	if (Number.isNaN(after)) return error(400, 'invalid after');
	if (!(limit >= 1 && limit <= 500)) return error(400, 'invalid limit');
	const { trips, next } = await exportTrips(env.DB, date, after, limit);
	// same shape as ExportTripsResponse
	return json(`{"date":"${date}","trips":[${trips.join()}],"next":${next}}`, 200, NO_STORE);
}

/** UTC ISO instant at which serviceDay() turns to `date`: Lisbon is at UTC+0 or UTC+1. */
export function serviceDayStart(date: string): string {
	const winter = Date.parse(`${date}T00:00:00Z`) + SERVICE_DAY_START_HOUR * 3_600_000;
	const summer = winter - 3_600_000;
	return new Date(serviceDay(new Date(summer)) === date ? summer : winter).toISOString();
}
