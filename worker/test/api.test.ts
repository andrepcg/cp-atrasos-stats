import { serviceDay, type ExportTripsResponse } from '@cp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serviceDayStart } from '../src/api.ts';
import type { Env } from '../src/env.ts';
import worker from '../src/index.ts';
import { tick } from '../src/tick.ts';
import { testD1, type TestD1 } from './d1.ts';
import { answer, FakeCp, info } from './fake.ts';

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

/** `count` trains at noon of 2026-12-16 */
async function seed(count = 3, at = '2026-12-16T12:00:00Z') {
	const cp = new FakeCp();
	cp.list = Array.from({ length: count }, (_, i) => info(i + 1));
	for (const t of cp.list) cp.answers[t.trainNumber] = answer({ delay: t.trainNumber * 60, arr: [null, 60] });
	await tick(db.d1, () => cp, Date.parse(at));
	await tick(db.d1, () => cp, Date.parse(at) + 60_000);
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
					serviceCode: 'IC',
					serviceName: 'Intercidades',
					originCode: 'A',
					originName: 'Alfa',
					destinationCode: 'C',
					destinationName: 'Charlie',
					status: 'IN_TRANSIT',
					delay: 60,
					maxDelay: 60,
					hasDisruptions: false,
					occupancy: null,
					units: ['u1'],
					firstSeen: '2026-12-16T12:01:00.000Z',
					lastSeen: '2026-12-16T12:01:00.000Z',
					stops: [
						{ code: 'A', arr: null, dep: '11:30', arrDelay: null, depDelay: null, platform: '1' },
						{ code: 'B', arr: '12:10', dep: '12:11', arrDelay: null, depDelay: null, platform: '2' },
						{ code: 'C', arr: '13:00', dep: null, arrDelay: 60, depDelay: null, platform: null },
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
	it('cuts at the service day, 04:00 Lisbon, in winter and summer', () => {
		expect(serviceDayStart('2026-12-16')).toBe('2026-12-16T04:00:00.000Z');
		expect(serviceDayStart('2026-07-16')).toBe('2026-07-16T03:00:00.000Z');
		for (const d of ['2026-03-29', '2026-10-25']) {
			const start = Date.parse(serviceDayStart(d));
			expect(serviceDay(new Date(start))).toBe(d);
			expect(serviceDay(new Date(start - 1))).not.toBe(d);
		}
	});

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
		expect(await (await call('/export/stations', auth())).json()).toEqual({ stations: [{ code: 'A', name: 'Alfa', lat: 41, lon: -8, railways: ['1'] }] });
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

	it('health: ok only within ten minutes of a success', async () => {
		expect((await call('/api/health')).status).toBe(503);
		await seed(1, new Date(Date.now() - 9 * 60_000).toISOString());
		const ok = await call('/api/health');
		expect(ok.status).toBe(200);
		expect(await ok.json()).toMatchObject({ ok: true, consecutiveFailures: 0, lastUpstreamStatus: null });
		vi.setSystemTime(Date.now() + 10 * 60_000);
		const stale = await call('/api/health');
		vi.useRealTimers();
		expect(stale.status).toBe(503);
		expect(await stale.json()).toMatchObject({ ok: false });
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
