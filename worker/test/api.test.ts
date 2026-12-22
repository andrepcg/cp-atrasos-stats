import { formatHm, lisbonTime, type ExportTripsResponse } from '@cp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env.ts';
import worker from '../src/index.ts';
import { tick } from '../src/tick.ts';
import { testD1, type TestD1 } from './d1.ts';
import { StubUpstream } from './stub-cp.ts';

const TOKEN = 'correct horse battery staple';
let db: TestD1;
let env: Env;
let cache: Map<string, Response>;

beforeEach(() => {
	db = testD1();
	cache = new Map();
	vi.stubGlobal('caches', {
		default: {
			match: async (r: Request) => cache.get(r.url)?.clone(),
			put: async (r: Request, res: Response) => void cache.set(r.url, res),
		},
	});
	env = { DB: db.d1, EXPORT_TOKEN: TOKEN, ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher };
});

async function call(path: string, init: RequestInit = {}) {
	const pending: Promise<unknown>[] = [];
	const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext;
	const res = await worker.fetch!(new Request(`https://x.test${path}`, init) as never, env, ctx);
	await Promise.all(pending);
	return res;
}
const auth = (token = TOKEN) => ({ headers: { Authorization: `Bearer ${token}` } });

/** Ten minutes of collecting that end at `end`, with `count` trains that departed five minutes before. */
async function seed(count = 3, end = Date.parse('2026-12-16T12:00:00Z')) {
	const cp = new StubUpstream(0);
	const { date, hour, minute } = lisbonTime(new Date(end - 5 * 60_000));
	for (let n = 1; n <= count; n++) cp.add(n, date, formatHm(hour * 60 + minute), [n, n, n]);
	// list, live feed and stations, schedules, then the next live feed after the departure
	for (let t = end - 16 * 60_000; t <= end; t += 60_000) {
		cp.now = t;
		await tick(db.d1, t, { fetcher: cp.fetch });
	}
}

describe('export authorisation', () => {
	it.each([
		['no header', {}],
		['a wrong token', auth('wrong')],
		['a prefix of the token', auth(TOKEN.slice(0, -1))],
		['an empty token', { headers: { Authorization: 'Bearer ' } }],
		['another scheme', { headers: { Authorization: `Basic ${TOKEN}` } }],
		['the bare token', { headers: { Authorization: TOKEN } }],
	])('refuses %s on every route', async (_, init) => {
		for (const path of ['/export/trips?date=2026-12-16', '/export/network?date=2026-12-16', '/export/stations', '/export/trips?date=x']) {
			const res = await call(path, init);
			expect(res.status).toBe(401);
			expect(await res.json()).toEqual({ error: 'unauthorized' });
		}
	});

	it.each([undefined, ''])('refuses everyone while the secret is %j', async (secret) => {
		env.EXPORT_TOKEN = secret;
		for (const init of [{}, auth(''), auth('undefined'), auth()]) expect((await call('/export/stations', init)).status).toBe(401);
	});

	it('does not accept the token in the URL', async () => {
		expect((await call(`/export/stations?token=${encodeURIComponent(TOKEN)}`)).status).toBe(401);
	});
});

describe('/export/trips', () => {
	it.each([
		'', '?date=', '?date=2026-02-30', '?date=2026-12-16T00:00', "?date=2026-12-16'--", '?date=16-12-2026', '?date=2026-12-16&date=2026-12-17',
		'?date=2026-12-16&limit=0', '?date=2026-12-16&limit=501', '?date=2026-12-16&limit=1e2', '?date=2026-12-16&limit=', '?date=2026-12-16&limit=-1',
		'?date=2026-12-16&after=x', '?date=2026-12-16&after=-1', '?date=2026-12-16&after=1.5', '?date=2026-12-16&after=99999999999',
	])('answers 400 to %j', async (query) => {
		const res = await call(`/export/trips${query}`, auth());
		expect(res.status).toBe(400);
		expect(res.headers.get('Cache-Control')).toBe('no-store');
	});

	it('pages through a day in train-number order', async () => {
		await seed(5);
		const seen: number[] = [];
		let after = 0;
		for (let pages = 1; ; pages++) {
			const res = await call(`/export/trips?date=2026-12-16&limit=2&after=${after}`, auth());
			const page = (await res.json()) as ExportTripsResponse;
			seen.push(...page.trips.map((t) => t.trainNumber));
			if (page.next === null) {
				expect(pages).toBe(3);
				break;
			}
			after = page.next;
		}
		expect(seen).toEqual([1, 2, 3, 4, 5]);
	});

	it('ends with next = null when the last page is exactly full', async () => {
		await seed(4);
		const page = (await (await call('/export/trips?date=2026-12-16&limit=2&after=2', auth())).json()) as ExportTripsResponse;
		expect(page.trips).toHaveLength(2);
		expect(page.next).toBeNull();
	});

	it('returns complete TripRecords and is never cached', async () => {
		await seed(1);
		const res = await call('/export/trips?date=2026-12-16', auth());
		expect(res.headers.get('Cache-Control')).toBe('no-store');
		expect(await res.json()).toEqual({
			date: '2026-12-16',
			next: null,
			trips: [
				{
					runDate: '2026-12-16',
					trainNumber: 1,
					serviceCode: '4',
					serviceName: 'Regional',
					originCode: '94-1',
					originName: 'Estação 1',
					destinationCode: '94-3',
					destinationName: 'Estação 3',
					status: 'AT_ORIGIN',
					delay: 60,
					maxDelay: 60,
					hasDisruptions: false,
					occupancy: null,
					units: [],
					firstSeen: '2026-12-16T11:46:00.000Z',
					lastSeen: '2026-12-16T11:55:00.000Z',
					stops: [
						{ code: '94-1', arr: null, dep: '11:55', arrDelay: null, depDelay: null, platform: '1' },
						{ code: '94-2', arr: '12:05', dep: '12:05', arrDelay: null, depDelay: null, platform: '2' },
						{ code: '94-3', arr: '12:15', dep: null, arrDelay: null, depDelay: null, platform: '3' },
					],
				},
			],
		});
	});

	it('answers an unknown day with an empty list', async () => {
		expect(await (await call('/export/trips?date=2020-01-01', auth())).json()).toEqual({ date: '2020-01-01', trips: [], next: null });
	});
});

describe('/export/network and /export/stations', () => {
	it('serves the minutes of one service day', async () => {
		for (const ts of ['2026-12-16T03:59', '2026-12-16T04:00', '2026-12-17T03:59', '2026-12-17T04:00']) {
			db.sqlite.prepare('INSERT INTO network_minute VALUES (?, 1, 0, NULL, 2, 3, 4, 5)').run(`${ts}:00.000Z`);
		}
		const body = (await (await call('/export/network?date=2026-12-16', auth())).json()) as { minutes: { ts: string }[] };
		expect(body.minutes.map((m) => m.ts)).toEqual(['2026-12-16T04:00:00.000Z', '2026-12-17T03:59:00.000Z']);
		expect(body.minutes[0]).toEqual({ ts: '2026-12-16T04:00:00.000Z', running: 1, cancelled: 0, avgDelay: null, medianDelay: 2, p90Delay: 3, maxDelay: 4, delayed5: 5 });
		expect((await call('/export/network?date=nope', auth())).status).toBe(400);
	});

	it('serves the stations', async () => {
		await seed();
		const { stations } = (await (await call('/export/stations', auth())).json()) as { stations: unknown[] };
		expect(stations).toHaveLength(464);
		expect(stations[0]).toEqual({ code: '94-1000', name: 'Estação 1000', lat: 37, lon: -9, railways: ['1'] });
	});

	it('never serves the keys', async () => {
		await seed();
		expect(db.sqlite.prepare("SELECT value_json FROM state WHERE key = 'keys'").get()).toMatchObject({ value_json: expect.stringContaining('stub-v1') });
		for (const p of ['/api/today', '/api/health', '/export/stations', '/export/trips?date=2026-12-16', '/export/network?date=2026-12-16']) {
			expect(await (await call(p, auth())).text()).not.toContain('stub-v1');
		}
	});
});

describe('/api', () => {
	it('today: 503 before the first tick, then cached for a minute whatever the query string', async () => {
		expect((await call('/api/today')).status).toBe(503);
		expect(cache.size).toBe(0);
		await seed();
		const res = await call('/api/today?x=1');
		expect(res.status).toBe(200);
		expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
		expect(await res.json()).toMatchObject({ runDate: '2026-12-16', running: 3, worst: [{ trainNumber: 3, delay: 180 }, {}, {}] });
		db.sqlite.exec('DELETE FROM state');
		expect((await call('/api/today?x=2')).status).toBe(200);
	});

	it('health: ok only while both sides work', async () => {
		const at = async (minutes: number) => {
			vi.setSystemTime(started + minutes * 60_000);
			const res = await call('/api/health');
			vi.useRealTimers();
			return [res.status, ((await res.json()) as { ok: boolean }).ok];
		};
		const started = Date.parse('2026-12-16T12:00:00Z');
		expect(await at(0)).toEqual([503, false]);
		await seed(1, started);
		expect(await at(9)).toEqual([200, true]);
		expect(await at(11)).toEqual([503, false]);

		const set = (patch: object) => {
			const { value_json } = db.sqlite.prepare("SELECT value_json FROM state WHERE key = 'memory'").get() as { value_json: string };
			db.sqlite.prepare("UPDATE state SET value_json = ? WHERE key = 'memory'").run(JSON.stringify({ ...JSON.parse(value_json), ...patch }));
		};
		set({ liveSuccess: '2026-12-16T10:30:00.000Z' });
		expect(await at(1)).toEqual([200, true]);
		set({ liveSuccess: '2026-12-16T10:00:00.000Z' });
		expect(await at(1)).toEqual([503, false]);
		set({ liveSuccess: '2026-12-16T12:00:00.000Z', listSuccess: '2026-12-13T12:00:00.000Z' });
		expect(await at(1)).toEqual([503, false]);
	});

	it('health: shows the contract fields only', async () => {
		await seed(1);
		expect(await (await call('/api/health')).json()).toEqual({
			ok: false,
			lastSuccess: '2026-12-16T12:00:00.000Z',
			lastAttempt: '2026-12-16T12:00:00.000Z',
			consecutiveFailures: 0,
			lastUpstreamStatus: null,
			lastLiveSuccess: '2026-12-16T11:55:00.000Z',
			liveFallback: false,
		});
	});
});

describe('everything else', () => {
	it('answers 404 to unknown API paths, token or not', async () => {
		for (const p of ['/api/nope', '/api/today/', '/export/nope', '/export/trips/']) expect((await call(p, auth())).status).toBe(404);
	});
	it('allows only GET and HEAD', async () => {
		for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
			for (const p of ['/api/today', '/export/trips', '/']) expect((await call(p, { method })).status).toBe(405);
		}
		const head = await call('/export/stations', { method: 'HEAD', ...auth() });
		expect([head.status, await head.text()]).toEqual([200, '']);
	});
	it('leaves the rest to the assets', async () => {
		for (const p of ['/', '/comboios/121', '/apiary', '/agg/meta.json']) expect(await (await call(p)).text()).toBe('asset');
	});
	it('hides internal errors', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		db.sqlite.exec('DROP TABLE state');
		const res = await call('/api/health');
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: 'internal error' });
		log.mockRestore();
	});
});
