import { beforeEach, describe, expect, it } from 'vitest';
import { cpSource, parseStations, parseTrains, UpstreamError } from '../src/cp.ts';
import type { Env } from '../src/env.ts';
import { tick, type Health } from '../src/tick.ts';
import { testD1, type TestD1 } from './d1.ts';
import { answer, FakeCp, info } from './fake.ts';

let db: TestD1;
let cp: FakeCp;
let now: number;

beforeEach(() => {
	db = testD1();
	cp = new FakeCp();
	cp.list = [info(1)];
	now = Date.parse('2026-12-16T12:00:00Z');
});

/** Runs the tick of the current minute and moves on to the next. */
async function run() {
	const r = await tick(db.d1, () => cp, now);
	now += 60_000;
	return r;
}
/** The very first tick only fetches the train list. */
async function prime(...trains: number[]) {
	cp.list = trains.map((n) => info(n));
	now -= 60_000;
	await run();
	db.sqlite.exec('DELETE FROM network_minute');
}
const rows = (sql: string) => db.sqlite.prepare(sql).all() as Record<string, unknown>[];
const trip = (n = 1) => rows(`SELECT * FROM trips WHERE train_number = ${n}`)[0]!;
const health = () => JSON.parse(rows("SELECT value_json FROM state WHERE key = 'health'")[0]!.value_json as string) as Health;

describe('tick', () => {
	it('stores a run from first sight to the confirmed end', async () => {
		await prime(1);
		cp.answers[1] = answer({ delay: 300, arr: [240, 300] });
		expect(await run()).toMatchObject({ outcome: 'ok', polled: 1, written: 1 });
		cp.answers[1] = answer({ status: 'COMPLETED', delay: null, arr: [null, null] });
		await run();
		expect(await run()).toMatchObject({ polled: 1, written: 0 }); // confirmation
		expect(await run()).toMatchObject({ polled: 0, written: 0 });
		expect(trip()).toMatchObject({
			status: 'COMPLETED',
			delay: 300,
			max_delay: 300,
			cancelled: 0,
			destination_name: 'Charlie',
			first_seen: '2026-12-16T12:00:00.000Z',
			finalized_at: '2026-12-16T12:01:00.000Z',
		});
		expect(JSON.parse(trip().stops_json as string)[2]).toEqual({ code: 'C', arr: '13:00', dep: null, arrDelay: 300, depDelay: null, platform: null });
		expect(rows('SELECT * FROM network_minute')).toHaveLength(4);
	});

	it('writes no trip row when nothing changed', async () => {
		await prime(1);
		cp.answers[1] = answer();
		await run();
		expect(await run()).toMatchObject({ polled: 1, valid: 1, changed: 0, written: 0 });
	});

	it('stores cancelled trains', async () => {
		await prime(1);
		cp.answers[1] = answer({ status: 'CANCELLED', delay: null });
		await run();
		expect(trip()).toMatchObject({ status: 'CANCELLED', cancelled: 1, delay: null });
	});

	it('is not thrown off by malformed neighbours', async () => {
		await prime(1, 2, 3, 4);
		cp.answers = { 1: answer({ delay: 60 }), 2: null, 3: { status: 'x' }, 4: { status: { runDate: 5 } } };
		expect(await run()).toMatchObject({ outcome: 'ok', polled: 4, valid: 1, written: 1 });
	});

	it('does nothing when the same tick is delivered twice, or late', async () => {
		await prime(1);
		cp.answers[1] = answer();
		await run();
		expect(await tick(db.d1, () => cp, now - 60_000)).toMatchObject({ outcome: 'duplicate' });
		expect(await tick(db.d1, () => cp, now - 120_000)).toMatchObject({ outcome: 'duplicate' });
		expect(cp.asked).toHaveLength(1);
	});

	it('lets the newer of two overlapping ticks win', async () => {
		await run();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const slow = new FakeCp();
		slow.answers[1] = answer({ delay: 900 });
		const details = slow.details.bind(slow);
		slow.details = async (n) => (await gate, details(n));
		const older = tick(db.d1, () => slow, now);
		cp.answers[1] = answer({ delay: 60 });
		await tick(db.d1, () => cp, now + 60_000);
		release();
		await older;
		expect(trip()).toMatchObject({ delay: 60, last_seen: '2026-12-16T12:02:00.000Z' });
		expect(rows("SELECT updated_at FROM state WHERE key <> 'roster'").map((r) => r.updated_at)).toEqual(Array(3).fill('2026-12-16T12:02:00.000Z'));
		// and the next tick carries on
		expect(await tick(db.d1, () => cp, now + 120_000)).toMatchObject({ outcome: 'ok', written: 0 });
	});

	it('recovers from lost state without touching known delays', async () => {
		cp.answers[1] = answer({ delay: 300, arr: [240, 300] });
		await run();
		const before = trip();
		db.sqlite.exec('DELETE FROM state');
		cp.answers[1] = answer({ delay: null, arr: [null, 300] });
		await run();
		expect(trip()).toEqual(before);
	});

	it('refreshes the train list every 30 minutes and the stations once a day', async () => {
		cp.answers[1] = answer({ status: 'NOT_STARTED', start: '23:00' });
		for (let i = 0; i < 61; i++) await run();
		expect(cp.calls).toEqual({ trains: 3, stations: 1 });
		expect(rows('SELECT code, name, railways_json FROM stations')).toEqual([{ code: 'A', name: 'Alfa', railways_json: '["1"]' }]);
	});
});

describe('upstream failures', () => {
	it('only touch the health, then recover', async () => {
		await prime(1);
		cp.answers[1] = answer();
		await run();
		const before = [rows('SELECT * FROM trips'), rows('SELECT * FROM network_minute'), rows("SELECT * FROM state WHERE key <> 'health'")];
		cp.fail.details = 503;
		expect(await run()).toMatchObject({ outcome: 'failed', errors: ['CP details: HTTP 503'] });
		await run();
		expect([rows('SELECT * FROM trips'), rows('SELECT * FROM network_minute'), rows("SELECT * FROM state WHERE key <> 'health'")]).toEqual(before);
		expect(health()).toEqual({
			lastSuccess: '2026-12-16T12:00:00.000Z',
			lastAttempt: '2026-12-16T12:02:00.000Z',
			consecutiveFailures: 2,
			lastUpstreamStatus: 503,
		});
		cp.fail = {};
		await run();
		expect(health()).toMatchObject({ consecutiveFailures: 0, lastSuccess: '2026-12-16T12:03:00.000Z' });
	});

	it('treat a suspiciously empty answer as one', async () => {
		cp.list = Array.from({ length: 30 }, (_, i) => info(i + 1));
		await run(); // only the train list
		expect(await run()).toMatchObject({ outcome: 'failed', errors: ['CP details: no usable entries'] });
		expect(health().lastUpstreamStatus).toBeNull();
	});

	it('carry on with the old train list, and turn unhealthy when it gets too old', async () => {
		cp.answers[1] = answer();
		await run();
		cp.fail.trains = 500;
		now += 30 * 60_000;
		expect(await run()).toMatchObject({ outcome: 'degraded', polled: 1 });
		expect(health()).toMatchObject({ consecutiveFailures: 0, lastUpstreamStatus: 500 });
		const calls = cp.calls.trains;
		await run();
		expect(cp.calls.trains).toBe(calls); // backs off
		now += 6 * 60 * 60_000;
		expect(await run()).toMatchObject({ outcome: 'degraded' });
		expect(health().consecutiveFailures).toBe(1);
	});

	it('do not stop the tick when only the stations fail', async () => {
		cp.answers[1] = answer();
		cp.fail.stations = 500;
		await run();
		expect(await run()).toMatchObject({ outcome: 'degraded', errors: ['CP stations: HTTP 500'] });
		expect(health().consecutiveFailures).toBe(0);
	});

	it('include missing keys', async () => {
		const r = await tick(db.d1, () => cpSource({ TRAVEL_API_KEY: 'k' } as Env), now);
		expect(r.outcome).toBe('failed');
		expect(health().consecutiveFailures).toBe(1);
		expect(rows('SELECT * FROM network_minute')).toEqual([]);
	});
});

describe('CP client', () => {
	const env = {
		TRAVEL_API_KEY: 'key-T',
		TRAVEL_CONNECT_ID: 'id-T',
		TRAVEL_CONNECT_SECRET: 'sec-T',
		REALTIME_API_KEY: 'key-R',
		REALTIME_CONNECT_ID: 'id-R',
		REALTIME_CONNECT_SECRET: 'sec-R',
		USER_AGENT: 'agent',
		CP_BASE_URL: 'http://stub',
	} as Env;
	const replying = (res: () => Response | Promise<Response>) => {
		const seen: { url: string; init: RequestInit }[] = [];
		const source = cpSource(env, (async (url: string, init: RequestInit) => {
			seen.push({ url, init });
			return res();
		}) as unknown as typeof fetch);
		return { source, seen };
	};

	it('sends each API its own keys and never follows redirects', async () => {
		const { source, seen } = replying(() => Response.json({}));
		await source.details([1, 2]);
		expect(seen[0]).toMatchObject({
			url: 'http://stub/cp/services/realtime-api/trains/details',
			init: { method: 'POST', body: '[1,2]', redirect: 'manual', headers: { 'x-api-key': 'key-R', 'x-cp-connect-id': 'id-R', 'x-cp-connect-secret': 'sec-R', 'User-Agent': 'agent' } },
		});
		await expect(source.trains()).rejects.toThrow('CP trains: no usable entries');
		expect(seen[1]!.init.headers).toMatchObject({ 'x-api-key': 'key-T' });
	});

	it.each([
		['an HTTP error', () => new Response('key-R sec-R', { status: 403 }), 'CP details: HTTP 403', 403],
		['a redirect', () => new Response(null, { status: 302, headers: { Location: 'http://evil' } }), 'CP details: HTTP 302', 302],
		['a page instead of JSON', () => new Response('<html>key-R'), 'CP details: invalid JSON', null],
		['a list instead of an object', () => Response.json([]), 'CP details: unexpected payload', null],
		['a network error', () => Promise.reject(new TypeError('connect failed with key-R')), 'CP details: network error', null],
		['a timeout', () => Promise.reject(new DOMException('key-R', 'TimeoutError')), 'CP details: timeout', null],
	])('reports %s without leaking anything', async (_, res, message, status) => {
		const e = await replying(res).source.details([1]).catch((e: unknown) => e);
		expect(e).toBeInstanceOf(UpstreamError);
		expect(e).toMatchObject({ message, status });
	});

	it('names missing secrets but shows no value', () => {
		expect(() => cpSource({ ...env, REALTIME_API_KEY: '' })).toThrow('CP config: missing REALTIME_API_KEY');
	});

	it('skips unusable list entries', () => {
		const good = { trainNumber: 121, trainService: { code: 'AP', designation: ' Alfa Pendular ' }, trainOrigin: null, trainDestination: { code: '94-1' } };
		expect(parseTrains([null, 'x', {}, { trainNumber: -1 }, { trainNumber: 1.5 }, good, { ...good, trainOrigin: { code: 'dup' } }])).toEqual([
			{ trainNumber: 121, serviceCode: 'AP', serviceName: 'Alfa Pendular', originCode: '', originName: '', destinationCode: '94-1', destinationName: '' },
		]);
		expect(parseTrains({ error: 'x' })).toEqual([]);
		const station = { code: '94-1', designation: 'Um', latitude: '41.1', longitude: '-8.5', railways: ['1', 2] };
		expect(parseStations([null, { ...station, latitude: 'x' }, { ...station, code: 7 }, station])).toEqual([
			{ code: '94-1', name: 'Um', lat: 41.1, lon: -8.5, railways: ['1', '2'] },
		]);
	});
});
