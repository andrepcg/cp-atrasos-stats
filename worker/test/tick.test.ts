/** Whole ticks against the stub: what ends up in D1, and how the upstreams are treated. */
import { beforeEach, describe, expect, it } from 'vitest';
import { BOARDS } from '../src/boards.ts';
import { healthOf, readMemory } from '../src/memory.ts';
import { clockAt } from '../src/rules.ts';
import { tick } from '../src/tick.ts';
import { testD1, type TestD1 } from './d1.ts';
import { StubUpstream } from './stub-cp.ts';

const DAY = '2026-12-16';
let db: TestD1;
let cp: StubUpstream;
let now: number;

const ms = (hm: string, date = DAY) => Date.parse(`${date}T${hm}:00Z`);

beforeEach(() => {
	db = testD1();
	cp = new StubUpstream(0);
	now = ms('04:00');
});

/** Runs the tick of the current minute and moves on to the next. */
async function run(fetcher = cp.fetch) {
	cp.now = now;
	const r = await tick(db.d1, now, { fetcher });
	now += 60_000;
	return r;
}
async function until(hm: string, date = DAY) {
	const results = [];
	while (now < ms(hm, date)) results.push(await run());
	return results;
}
const rows = (sql: string) => db.sqlite.prepare(sql).all() as Record<string, unknown>[];
const trip = (n: number, date = DAY) => {
	const r = rows(`SELECT * FROM trips WHERE train_number = ${n} AND run_date = '${date}'`)[0]!;
	const stops = JSON.parse(r.stops_json as string) as { arrDelay: number | null; depDelay: number | null }[];
	return { ...(r as { status: string; max_delay: number | null }), stops };
};
const stateOf = (key: string) => rows(`SELECT value_json FROM state WHERE key = '${key}'`)[0]?.value_json as string | undefined;
const memory = () => readMemory(stateOf('memory'));
const health = () => healthOf(stateOf('memory'), now);

describe('a day', () => {
	it('fetches keys and the train list, then the stations, then the timetables', async () => {
		cp.add(1, DAY, '10:00');
		expect(await run()).toMatchObject({ outcome: 'ok', kind: 'list', cpCalls: 1, live: null });
		expect(await run()).toMatchObject({ outcome: 'ok', kind: 'stations' });
		expect(await run()).toMatchObject({ outcome: 'ok', kind: 'trains', planned: 1 });
		expect(await run()).toMatchObject({ kind: 'trains', cpCalls: 0 });
		expect(cp.calls).toMatchObject({ config: 1, trains: 1, stations: 1, timetable: 1, refused: 0 });
		expect(rows('SELECT count(*) AS n FROM stations')).toEqual([{ n: 464 }]);
		expect(trip(1)).toMatchObject({ status: 'NOT_STARTED', service_code: '4', service_name: 'Regional', origin_name: 'Estação 1', destination_name: 'Estação 3' });
	});

	it('follows a run from its schedule to its arrival with two calls', async () => {
		cp.add(1, DAY, '10:00', [1, 4, 7]);
		await until('10:40');
		expect(cp.asked).toEqual([1, 1]);
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 420, due: null, first_seen: '2026-12-16T04:02:00.000Z', last_seen: '2026-12-16T10:28:00.000Z' });
		// the live feed last said 257 s, then the final 7 min beat that
		expect(trip(1).max_delay).toBe(420);
		expect(trip(1).stops.map((s) => [s.arrDelay, s.depDelay])).toEqual([[null, 60], [240, 240], [420, null]]);
	});

	it('gives a train that crosses midnight, and the service day, its final read under its own date', async () => {
		cp.add(1, DAY, '23:50', [0, 0, 20]);
		cp.add(1, '2026-12-17', '23:50', [0, 0, 0]);
		cp.add(2, DAY, '23:00', Array(29).fill(45)); // due 03:40, arrives 04:25
		now = ms('23:40');
		await until('06:00', '2026-12-17');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 1200 });
		expect(trip(1, '2026-12-17')).toMatchObject({ status: 'NOT_STARTED', delay: null });
		expect(trip(2)).toMatchObject({ status: 'COMPLETED', delay: 2700 });
	});

	it('asks for trains of the small hours before they depart, under the date they depart on', async () => {
		cp.add(1, DAY, '00:40', [0, 0, 5]);
		cp.add(1, '2026-12-17', '00:40', [0, 0, 9]);
		await until('01:30', '2026-12-17');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 300 });
		expect(trip(1, '2026-12-17')).toMatchObject({ status: 'COMPLETED', delay: 540, first_seen: '2026-12-17T00:00:00.000Z' });
	});

	it('asks only once a day about trains that do not run', async () => {
		cp.add(1, DAY, '10:00');
		cp.add(2, '2026-12-14', '10:00');
		await until('09:00');
		expect(cp.asked.filter((n) => n === 2)).toHaveLength(1);
		expect(rows('SELECT train_number FROM trips')).toEqual([{ train_number: 1 }]);
	});

	it('reads a train that arrived before the first deploy with a single call', async () => {
		cp.add(1, DAY, '10:00', [0, 2, 3]);
		now = ms('12:00');
		await until('12:05');
		expect(cp.asked).toEqual([1]);
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 180, due: null });
	});

	it('plans the trains of the live feed first, then by the usual departure', async () => {
		cp.add(1, DAY, '18:00');
		cp.add(2, DAY, '05:00');
		cp.add(3, DAY, '11:55');
		now = ms('11:58');
		await until('12:01');
		expect(cp.asked).toEqual([3, 1, 2]);
		for (const n of [1, 2, 3]) cp.add(n, '2026-12-17', `${18 - 4 * n}:00`);
		cp.asked = [];
		now = ms('04:00', '2026-12-17');
		await until('04:03', '2026-12-17');
		expect(cp.asked.slice(-3)).toEqual([2, 3, 1]); // after the reads still owed to the day before
	});

	it('adds trains that run without being listed', async () => {
		cp.add(1, DAY, '10:00');
		await until('09:00');
		cp.add(77, DAY, '09:00', [0, 1, 2, 3]);
		await until('10:00');
		expect(trip(77)).toMatchObject({ status: 'COMPLETED', delay: 180, service_name: 'Regional' });
	});
});

describe('trains without usable data', () => {
	it('become UNTRACKED after three reads', async () => {
		cp.add(1, DAY, '10:00', [0, 0, 0], 'untracked');
		await until('11:19');
		expect(trip(1)).toMatchObject({ status: 'NOT_STARTED', misses: 2 });
		await until('12:00');
		expect(trip(1)).toMatchObject({ status: 'UNTRACKED', delay: null, max_delay: null, due: null });
		expect(cp.asked).toHaveLength(4);
	});

	it('are not credited with the delays of the day before', async () => {
		cp.add(1, '2026-12-15', '10:00', [3, 4, 5]);
		cp.add(1, DAY, '10:00', [0, 0, 0], 'untracked');
		await until('12:00');
		expect(trip(1)).toMatchObject({ status: 'UNTRACKED', delay: null });
		expect(trip(1).stops.every((s) => s.arrDelay === null && s.depDelay === null)).toBe(true);
	});

	it('are told apart from a run that repeats the delays of the day before', async () => {
		cp.add(1, '2026-12-15', '10:00', [3, 4, 5]);
		cp.add(1, DAY, '10:00', [3, 4, 5]);
		await until('12:00');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 300 });
	});

	it('are CANCELLED when the live feed says so, even though it forgets them', async () => {
		cp.add(1, '2026-12-15', '10:00', [3, 4, 5]);
		cp.add(1, DAY, '10:00', [0, 0, 0], 'cancelled');
		await until('09:40');
		expect(trip(1)).toMatchObject({ status: 'CANCELLED', max_delay: null });
		await until('15:00');
		expect(trip(1)).toMatchObject({ status: 'CANCELLED', due: null, max_delay: null });
		expect(cp.asked).toEqual([1, 1]);
		expect(rows('SELECT cancelled FROM network_minute ORDER BY ts DESC LIMIT 1')).toEqual([{ cancelled: 1 }]);
		expect(JSON.parse(stateOf('today')!)).toMatchObject({ cancelled: 1, running: 0, notStarted: 0 });
	});
});

describe('repeated and overlapping ticks', () => {
	it('do nothing when delivered twice or late', async () => {
		cp.add(1, DAY, '10:00');
		await until('04:05');
		const calls = { ...cp.calls };
		for (const back of [1, 2]) expect(await tick(db.d1, now - back * 60_000, { fetcher: cp.fetch })).toMatchObject({ outcome: 'duplicate' });
		expect(cp.calls).toEqual(calls);
	});

	it('let the newer one win', async () => {
		cp.add(1, DAY, '10:00', [0, 0, 30]);
		await until('10:23');
		const before = trip(1);
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const slow = (async (url: string, init: RequestInit) => {
			const answer = await cp.fetch(url, init);
			await gate;
			return answer;
		}) as unknown as typeof fetch;
		cp.now = now;
		db.sqlite.exec(`UPDATE trips SET due = ${now / 60_000}`);
		const older = tick(db.d1, now, { fetcher: slow }); // reads the train as still running
		await new Promise((r) => setTimeout(r, 20));
		now = ms('10:51');
		await run();
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 1800 });
		const settled = trip(1);
		release();
		await older;
		expect(trip(1)).toEqual(settled);
		expect(before.status).toBe('IN_TRANSIT');
		expect(rows("SELECT updated_at FROM state WHERE key IN ('memory', 'tick')")).toEqual(Array(2).fill({ updated_at: '2026-12-16T10:51:00.000Z' }));
	});
});

describe('keys', () => {
	it('are renewed at once when CP replaces them', async () => {
		cp.add(1, DAY, '10:00');
		await until('10:00');
		cp.rotateKeys();
		const results = await until('10:40');
		expect(results.every((r) => r.outcome === 'ok')).toBe(true);
		expect(trip(1)).toMatchObject({ status: 'COMPLETED' });
		expect(cp.calls).toMatchObject({ config: 2, refused: 1 });
		expect(health()).toMatchObject({ ok: true, consecutiveFailures: 0 });
	});

	it('are refreshed every day', async () => {
		cp.add(1, DAY, '10:00');
		await until('04:01', '2026-12-17');
		expect(cp.calls).toMatchObject({ config: 2, trains: 2 });
	});

	it('that stay refused lead to long pauses, not to insistence', async () => {
		cp.add(1, DAY, '10:00', [0, 0, 0]);
		await until('10:00');
		cp.calls.config = cp.calls.timetable = 0;
		cp.fail.cp = 403;
		const results = await until('14:00');
		expect(health()).toMatchObject({ ok: false, lastUpstreamStatus: 403 });
		expect(health().consecutiveFailures).toBe(cp.calls.timetable);
		// 10:23, then 5, 10, 20, 40, 80 min apart
		expect(cp.calls.timetable).toBe(6);
		expect(cp.calls.config).toBe(6);
		expect(results.filter((r) => r.kind === 'waiting').length).toBeGreaterThan(200);
		// the live side never noticed
		expect(rows(`SELECT count(*) AS n FROM network_minute WHERE ts >= '2026-12-16T10:00'`)).toEqual([{ n: 240 }]);
	});

	it('are never needed from a config that is down, once known', async () => {
		cp.add(1, DAY, '10:00');
		cp.add(1, '2026-12-17', '10:00', [0, 1, 2]);
		await until('12:00');
		cp.fail.config = 500;
		await until('12:00', '2026-12-17');
		expect(trip(1, '2026-12-17')).toMatchObject({ status: 'COMPLETED', delay: 120 });
		expect(health().ok).toBe(true);
	});

	it('are waited for when there are none', async () => {
		cp.fail.config = 'garbage';
		await until('05:00');
		expect(cp.calls.config).toBeLessThanOrEqual(12);
		expect(cp.calls.trains).toBe(0);
		expect(health()).toMatchObject({ ok: false, lastSuccess: null, lastUpstreamStatus: null });
		cp.fail = {};
		cp.add(1, DAY, '10:00');
		await until('06:00');
		expect(trip(1)).toMatchObject({ status: 'NOT_STARTED' });
	});

	it('appear in no result and no table but their own', async () => {
		cp.add(1, DAY, '10:00');
		const results = JSON.stringify(await until('04:10'));
		expect(results).not.toContain('stub-v1');
		expect(rows("SELECT key FROM state WHERE value_json LIKE '%stub-v1%'")).toEqual([{ key: 'keys' }]);
		expect(stateOf('keys')).not.toContain('must-not-be-used');
	});
});

describe('upstream trouble', () => {
	it('429 stops all CP calls and honours Retry-After', async () => {
		for (let n = 1; n <= 40; n++) cp.add(n, DAY, '10:00');
		await until('04:02');
		const limited = (async (url: string, init: RequestInit) =>
			url.includes('timetable') ? new Response('', { status: 429, headers: { 'Retry-After': '1800' } }) : cp.fetch(url, init)) as unknown as typeof fetch;
		expect(await run(limited)).toMatchObject({ outcome: 'failed', errors: ['CP timetable: HTTP 429'] });
		expect(memory()).toMatchObject({ lastUpstreamStatus: 429, consecutiveFailures: 1, cpRetry: ms('04:32') / 60_000 });
		const before = cp.calls.timetable;
		await until('04:32');
		expect(cp.calls.timetable).toBe(before);
		await until('04:36');
		expect(rows('SELECT count(*) AS n FROM trips')).toEqual([{ n: 40 }]);
		expect(health()).toMatchObject({ ok: true, consecutiveFailures: 0 });
	});

	it('keeps what was answered before a failure and carries on', async () => {
		for (let n = 1; n <= 40; n++) cp.add(n, DAY, '10:00');
		await until('04:02');
		let calls = 0;
		const flaky = (async (url: string, init: RequestInit) => {
			if (url.includes('timetable') && ++calls === 10) throw new DOMException('slow', 'TimeoutError');
			return cp.fetch(url, init);
		}) as unknown as typeof fetch;
		expect(await run(flaky)).toMatchObject({ outcome: 'failed', errors: ['CP timetable: timeout'] });
		const n = rows('SELECT count(*) AS n FROM trips')[0]!.n as number;
		expect(n).toBeGreaterThanOrEqual(9);
		expect(n).toBeLessThan(25);
		expect(health().consecutiveFailures).toBe(0);
		await until('04:06');
		expect(rows('SELECT count(*) AS n FROM trips')).toEqual([{ n: 40 }]);
	});

	it('takes error answers for every train as an outage, not as news about the trains', async () => {
		for (let n = 1; n <= 10; n++) cp.add(n, DAY, '10:00');
		await until('04:02');
		const broken = (async (url: string, init: RequestInit) =>
			url.includes('timetable') ? Response.json({ error: 'SIV:SCH:01' }, { status: 500 }) : cp.fetch(url, init)) as unknown as typeof fetch;
		expect(await run(broken)).toMatchObject({ outcome: 'failed', unusable: 10 });
		expect(memory()).toMatchObject({ consecutiveFailures: 1, lastUpstreamStatus: 500 });
		expect(rows('SELECT count(*) AS n FROM roster WHERE fails > 0 OR day IS NOT NULL')).toEqual([{ n: 0 }]);
	});

	it('gives up for the day on a single train CP cannot look up', async () => {
		cp.add(1, DAY, '10:00');
		cp.add(2, DAY, '10:00');
		let asked = 0;
		const odd = (async (url: string, init: RequestInit) =>
			url.includes('/trains/2/') ? (asked++, Response.json({ error: 'SIV:SCH:01' }, { status: 500 })) : cp.fetch(url, init)) as unknown as typeof fetch;
		while (now < ms('09:00')) await run(odd);
		expect(asked).toBe(4);
		expect(rows('SELECT train_number, day, fails FROM roster ORDER BY 1')).toEqual([
			{ train_number: 1, day: DAY, fails: 0 },
			{ train_number: 2, day: DAY, fails: 0 },
		]);
		expect(health().ok).toBe(true);
	});

	it('keeps working with the old train list', async () => {
		cp.add(1, DAY, '10:00');
		cp.add(1, '2026-12-17', '10:00');
		await until('04:00', '2026-12-17');
		const noList = (async (url: string, init: RequestInit) => (url.endsWith('/trains') ? new Response('[]') : cp.fetch(url, init))) as unknown as typeof fetch;
		expect(await run(noList)).toMatchObject({ outcome: 'failed', kind: 'list', errors: ['CP trains: no usable entries'] });
		while (now < ms('04:05', '2026-12-17')) await run(noList);
		expect(trip(1, '2026-12-17')).toMatchObject({ status: 'NOT_STARTED' });
		expect(health()).toMatchObject({ ok: true, consecutiveFailures: 0 });
		expect(memory().listDay).toBe(DAY);
	});

	it('rejects a list that lost half of its trains', async () => {
		for (let n = 1; n <= 10; n++) cp.add(n, DAY, '10:00');
		await until('04:00', '2026-12-17');
		const short = (async (url: string, init: RequestInit) =>
			url.endsWith('/trains') ? Response.json([{ trainNumber: 1, trainService: { code: '4' } }]) : cp.fetch(url, init)) as unknown as typeof fetch;
		expect(await run(short)).toMatchObject({ outcome: 'failed', errors: ['CP trains: list is suspiciously short'] });
		expect(rows('SELECT count(*) AS n FROM roster')).toEqual([{ n: 10 }]);
	});
});

describe('the two sides are independent', () => {
	it('CP carries on without the live feed, which is then asked less and less', async () => {
		cp.fail.live = 503;
		cp.add(1, DAY, '10:00', [1, 2, 30]);
		await until('11:15');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 1800, max_delay: 1800 });
		expect(cp.calls.live).toBeLessThan(14);
		// the station boards took over
		expect(rows('SELECT max(running) AS r, max(max_delay) AS d FROM network_minute')).toEqual([{ r: 1, d: 120 }]); // the 30 min only come with the arrival
		expect(health()).toMatchObject({ ok: true, liveFallback: true, consecutiveFailures: 0, lastSuccess: '2026-12-16T11:14:00.000Z' });
	});

	it('the live feed carries on without CP', async () => {
		cp.add(1, DAY, '10:00', [5, 5, 5]);
		await until('09:00');
		cp.fail.cp = 500;
		await until('12:00');
		expect(trip(1)).toMatchObject({ status: 'IN_TRANSIT', max_delay: 317 });
		expect(rows('SELECT max(running) AS r FROM network_minute')).toEqual([{ r: 1 }]);
		expect(health().ok).toBe(false);
		cp.fail = {};
		await until('12:40');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 300 });
	});

	it('every minute gets a network row while the snapshot is fresh', async () => {
		cp.add(1, DAY, '10:00');
		await until('05:00');
		expect(rows('SELECT count(*) AS n FROM network_minute')).toEqual([{ n: 59 }]); // from 04:01 on
		cp.fail.live = 500;
		cp.fail.boards = 500;
		await until('05:30');
		expect(rows('SELECT max(ts) AS ts FROM network_minute')).toEqual([{ ts: '2026-12-16T05:12:00.000Z' }]); // read at 04:51
	});

	it('one failed fetch leaves no gap', async () => {
		cp.add(1, DAY, '10:00');
		await until('05:00');
		const calls = cp.calls.live;
		cp.fail.live = 500;
		await until('05:02');
		expect(cp.calls.live).toBe(calls + 1);
		cp.fail = {};
		await until('05:30');
		expect(rows(`SELECT count(*) AS n FROM network_minute WHERE ts >= '2026-12-16T05:00'`)).toEqual([{ n: 30 }]);
	});

	describe('when the live feed is empty while trains run', () => {
		const empty = (async (url: string, init: RequestInit) => (url.includes('/api/vehicles') ? (cp.calls.live++, Response.json({ vehicles: [] })) : cp.fetch(url, init))) as typeof fetch;
		const emptyUntil = async (hm: string) => {
			while (now < ms(hm)) await run(empty);
		};

		it('stores no zeros, says so, and recovers', async () => {
			for (let n = 1; n <= 6; n++) cp.add(n, DAY, '10:00', [0, 0, 0, 0, 0, 0, 0]);
			await until('09:55');
			expect(health().ok).toBe(true);
			const calls = cp.calls.live;
			cp.fail.boards = 500;
			await emptyUntil('10:40');
			expect(cp.calls.live - calls).toBeLessThanOrEqual(5); // still every 10 min
			expect(memory().liveDown).toBe(true);
			expect(JSON.parse(stateOf('today')!)).toMatchObject({ running: null, delayed5: null });
			expect(memory().consecutiveFailures).toBe(0); // boards that fail do not stop the timetables
			// a row a minute all the same: the collector was at work
			expect(rows("SELECT count(*) AS n, count(running) AS known, count(delayed_5m) AS late FROM network_minute WHERE ts >= '2026-12-16T10:15' AND ts < '2026-12-16T10:40'")).toEqual([{ n: 25, known: 0, late: 0 }]);
			await emptyUntil('12:30');
			// nothing runs any more, yet the feed has not shown that it works
			expect(memory().liveDown).toBe(true);
			expect(health()).toMatchObject({ ok: false, consecutiveFailures: 0, lastSuccess: '2026-12-16T12:29:00.000Z' });
			cp.add(9, DAY, '12:00', Array(60).fill(0));
			await until('12:45');
			expect(memory().liveDown).toBe(false);
			expect(health().ok).toBe(true);
			expect(rows("SELECT running FROM network_minute WHERE ts = '2026-12-16T12:44:00.000Z'")).toEqual([{ running: 1 }]);
		});

		it('does not hold it against trains that repeat the delays of the day before', async () => {
			const PREV = '2026-12-15';
			for (let n = 1; n <= 6; n++) for (const d of [PREV, DAY]) cp.add(n, d, '10:00', [0, 0, 0]);
			now = ms('04:00', PREV);
			await until('12:00', PREV);
			while (now < ms('12:00')) await run(empty);
			await emptyUntil('16:00');
			for (let n = 1; n <= 6; n++) expect(trip(n)).toMatchObject({ status: 'COMPLETED', delay: 0 });
		});
	});

	it('reads the live feed every 10 min', async () => {
		cp.add(1, DAY, '10:00');
		await until('08:01');
		expect(cp.calls.live).toBe(24);
	});
});

describe('trouble at CP does not turn into wrong data', () => {
	/** [train, stored status, true status] of every run of the day that is not as it really was */
	const wrong = (date: string) =>
		[...cp.day(date).values()]
			.filter((r) => r.start >= 240)
			.map((r) => [r.info.trainNumber, rows(`SELECT status FROM trips WHERE run_date = '${date}' AND train_number = ${r.info.trainNumber}`)[0]?.status, cp.truth(r).status])
			.filter(([, is, was]) => is !== was);
	const invented = (date: string) => wrong(date).filter(([, is]) => is === 'COMPLETED');
	const NEXT = '2026-12-17';

	it('when it is down all morning', async () => {
		cp = new StubUpstream(400);
		await until('03:50', NEXT);
		cp.fail.cp = 503;
		await until('09:00', NEXT);
		cp.fail = {};
		await until('12:00', '2026-12-18');
		expect(invented(NEXT)).toEqual([]);
		expect(wrong(NEXT).length).toBeLessThan(8);
	}, 30_000);

	it('when it is down for more than a day', async () => {
		cp = new StubUpstream(400);
		await until('20:00');
		cp.fail.cp = 503;
		await until('09:00', '2026-12-18');
		cp.fail = {};
		await until('12:00', '2026-12-19');
		expect(invented('2026-12-18')).toEqual([]);
		expect(wrong('2026-12-18').length).toBeLessThan(12);
	}, 30_000);

	it('when it says for hours that no train runs', async () => {
		cp = new StubUpstream(400);
		await until('09:00');
		const off = (async (url: string, init: RequestInit) =>
			url.includes('/timetable/') ? Response.json({ status: 500, error: 'SIV:TSU:10' }, { status: 500 }) : cp.fetch(url, init)) as typeof fetch;
		while (now < ms('11:30')) await run(off);
		await until('12:00', NEXT);
		expect(wrong(DAY).length).toBeLessThan(4);
	}, 30_000);

	it('when a train runs after all', async () => {
		const off = cp.add(1, '2026-12-14', '10:00');
		cp.add(2, DAY, '09:00');
		await until('09:00');
		expect(rows('SELECT * FROM trips WHERE train_number = 1')).toEqual([]);
		cp.add(1, DAY, '10:00', [0, 1, 2]);
		expect(off.date).not.toBe(DAY);
		await until('11:00');
		expect(trip(1)).toMatchObject({ status: 'COMPLETED', delay: 120 });
	});
});

describe('station boards in place of comboios.live', () => {
	const empty = (async (url: string, init: RequestInit) => (url.includes('/api/vehicles') ? Response.json({ vehicles: [] }) : cp.fetch(url, init))) as typeof fetch;
	/** trains with real-time data that are really on their way */
	const running = (date: string, at: number) =>
		[...cp.day(date).values()].filter((r) => r.kind === 'tracked' && at >= r.start && at < r.end + Math.max(0, r.stops.at(-1)!.delay)).length;

	it('show the trains that run, all day long, and leave the trips as they really were', async () => {
		cp = new StubUpstream(300);
		const results = [];
		const off: number[] = [];
		while (now < ms('12:00', '2026-12-17')) {
			results.push(await run(empty));
			const minute = (now - ms('00:00')) / 60_000;
			// from the end of the first round on, once the timetables are known
			if (minute % 30 || minute < 420 || minute > 1430) continue;
			const today = JSON.parse(stateOf('today')!) as { running: number };
			off.push(Math.abs(today.running - running(DAY, minute)));
		}
		expect(off).toHaveLength(34);
		expect(Math.max(...off)).toBeLessThanOrEqual(4); // what came and went in the last 10 min
		expect(health()).toMatchObject({ ok: true, liveFallback: true });
		expect(Math.max(...results.map((r) => r.cpCalls))).toBeLessThanOrEqual(12);
		expect(Math.max(...results.map((r) => r.d1.queries))).toBeLessThan(25);
		expect(rows("SELECT count(*) AS n, count(running) AS known FROM network_minute WHERE ts >= '2026-12-16T07:00' AND ts < '2026-12-17T01:00'")).toEqual([{ n: 1080, known: 1080 }]);
		for (const real of cp.day(DAY).values()) {
			const { status, arrival } = cp.truth(real);
			const r = trip(real.info.trainNumber);
			expect([real.info.trainNumber, r.status, r.stops.at(-1)!.arrDelay]).toEqual([real.info.trainNumber, status, arrival]);
		}
	}, 60_000);

	it('are not read while comboios.live works, nor once it is back', async () => {
		for (let n = 1; n <= 6; n++) cp.add(n, DAY, '10:00', Array(20).fill(2));
		await until('10:30');
		expect(cp.calls.boards).toBe(0);
		while (now < ms('11:00')) await run(empty);
		const { boards } = cp.calls;
		expect(boards).toBeGreaterThanOrEqual(BOARDS.length);
		expect(boards).toBeLessThanOrEqual(3 * BOARDS.length);
		expect(JSON.parse(stateOf('today')!)).toMatchObject({ running: 6, delayed5: 0, medianDelay: 120, worst: [{ delay: 120, serviceName: 'Regional', originName: 'Estação 1' }, {}, {}, {}, {}, {}] });
		await until('11:11');
		const { boards: last } = cp.calls;
		await until('12:00');
		expect(cp.calls.boards).toBe(last);
		expect(health()).toMatchObject({ ok: true, liveFallback: false });
	});

	it('take over from a feed that only answers with errors, and stop with the other calls when CP refuses', async () => {
		for (let n = 1; n <= 6; n++) cp.add(n, DAY, '10:00', Array(20).fill(7));
		await until('10:30');
		cp.fail.live = 503;
		await until('11:00');
		expect(JSON.parse(stateOf('today')!)).toMatchObject({ running: 6, delayed5: 6 });
		cp.fail.boards = 429;
		const { boards } = cp.calls;
		await until('11:14');
		expect(cp.calls.boards - boards).toBeLessThanOrEqual(3);
		expect(memory().cpRetry).toBeGreaterThan(0);
	});

	it('without a single delay while trains run are as good as an empty feed', async () => {
		for (let n = 1; n <= 6; n++) cp.add(n, DAY, '10:00', Array(20).fill(0), 'untracked');
		await until('09:00');
		while (now < ms('11:00')) await run(empty);
		expect(JSON.parse(stateOf('today')!)).toMatchObject({ running: null });
	});
});

describe('a whole simulated network', () => {
	it('ends up as it really was, within the limits', async () => {
		cp = new StubUpstream(250);
		cp.quota = 0;
		const results = await until('06:00', '2026-12-18');
		expect(results.filter((r) => r.outcome !== 'ok')).toEqual([]);
		expect(Math.max(...results.map((r) => r.cpCalls))).toBeLessThanOrEqual(12);
		expect(Math.max(...results.map((r) => r.d1.queries))).toBeLessThan(20);
		for (const date of [DAY, '2026-12-17']) {
			const got = new Map(rows(`SELECT train_number, status, stops_json FROM trips WHERE run_date = '${date}'`).map((r) => [r.train_number, r]));
			expect(got.size).toBe(cp.day(date).size);
			for (const [n, real] of cp.day(date)) {
				const { status, arrival } = cp.truth(real);
				const r = got.get(n)!;
				expect([date, n, r.status, JSON.parse(r.stops_json as string).at(-1).arrDelay]).toEqual([date, n, status, arrival]);
			}
		}
		expect(clockAt(now).day).toBe('2026-12-18');
	}, 60_000);
});
