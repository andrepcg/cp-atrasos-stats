import { describe, expect, it } from 'vitest';
import { decodeLive, decodeRoster, encodeLive, encodeRoster } from '../src/codec.ts';
import {
	applyPolls,
	choosePolls,
	clockAt,
	emptyLive,
	mergeTrip,
	parsePoll,
	pickWrites,
	replaceRoster,
	rowBudget,
	sameTrip,
	summarise,
	type Live,
	type Roster,
	type StoredTrip,
} from '../src/collect.ts';
import { answer, info, type AnswerOptions } from './fake.ts';

const at = (iso: string) => clockAt(Date.parse(iso));
const noon = at('2026-12-16T12:00:30Z');
const roster = (...n: number[]): Roster => new Map(n.map((x) => [x, info(x)]));
const plenty = { pace: 1000, burst: 1000 };

/** Feeds one answer and returns the merged row, or undefined when nothing would be written. */
function feed(live: Live, o: AnswerOptions, prev: StoredTrip | null = null, clock = noon): StoredTrip | undefined {
	const { changes } = applyPolls(live, [1], { 1: answer(o) }, roster(1), clock);
	const [c] = pickWrites(changes, plenty, clock);
	return c && mergeTrip(c, prev, info(1), clock);
}

describe('clock', () => {
	it('floors to the minute and knows both the calendar and the service day', () => {
		expect(noon.iso).toBe('2026-12-16T12:00:00.000Z');
		expect(at('2026-07-01T00:30:00Z')).toMatchObject({ date: '2026-07-01', minute: 90, day: '2026-06-30' });
	});
});

describe('parsePoll', () => {
	it.each([
		['nothing', undefined],
		['null', null],
		['text', 'x'],
		['no status', { status: null, stops: {} }],
		['a bad run date', { status: { runDate: 'soon', status: 'IN_TRANSIT' } }],
		['a run date from another era', { status: { runDate: '2099-01-01', status: 'IN_TRANSIT' } }],
		['a numeric status', { status: { runDate: '2026-12-16', status: 4 } }],
		['an injected status', { status: { runDate: '2026-12-16', status: "X'); DROP" } }],
	])('rejects %s', (_, raw) => expect(parsePoll(1, raw, noon)).toBeNull());

	it('keeps what is usable of a half broken entry', () => {
		const live = emptyLive();
		const raw = {
			status: { runDate: '2026-12-16', status: 'IN_TRANSIT', delay: 'late', units: 'x', occupancy: NaN },
			stops: { A: null, B: { arrival: 7, arrDelay: 1e9, depDelay: '5' }, C: { arrival: '25:99', arrDelay: 61.4 } },
			platforms: [],
		};
		const { changes } = applyPolls(live, [1], { 1: raw }, roster(1), noon);
		expect(mergeTrip(changes[0]!, null, undefined, noon)).toMatchObject({
			delay: null,
			hasDisruptions: false,
			units: [],
			serviceName: '',
			stops: [
				{ code: 'B', arr: null, arrDelay: null, depDelay: null },
				{ code: 'C', arr: null, arrDelay: 61 },
			],
		});
	});

	it('accepts a status it has never heard of, polls it, but does not count it as running', () => {
		const live = emptyLive();
		feed(live, { status: 'TELEPORTING' });
		expect(choosePolls(live, roster(1), noon, false).numbers).toEqual([1]);
		expect(summarise(live, roster(1), null, noon).network.running).toBe(0);
	});

	it('does not mistake another key order for a change', () => {
		const live = emptyLive();
		const a = answer({ arr: [60, 90] });
		feed(live, { arr: [60, 90] });
		const reversed = { ...a, stops: Object.fromEntries(Object.entries(a.stops!).reverse()) };
		expect(applyPolls(live, [1], { 1: reversed }, roster(1), noon).changes).toEqual([]);
	});
});

describe('merging', () => {
	it('orders the stops and normalises the times', () => {
		expect(feed(emptyLive(), { arr: [60, 120] })!.stops).toEqual([
			{ code: 'A', arr: null, dep: '11:30', arrDelay: null, depDelay: null, platform: '1' },
			{ code: 'B', arr: '12:10', dep: '12:11', arrDelay: 60, depDelay: null, platform: '2' },
			{ code: 'C', arr: '13:00', dep: null, arrDelay: 120, depDelay: null, platform: null },
		]);
	});

	it('never lets null replace a known delay', () => {
		const live = emptyLive();
		const first = feed(live, { delay: 300, arr: [60, 120] })!;
		const second = feed(live, { status: 'COMPLETED', delay: null, arr: [null, null] }, first)!;
		expect(second).toMatchObject({ status: 'COMPLETED', delay: 300, maxDelay: 300 });
		expect(second.stops.map((s) => s.arrDelay)).toEqual([null, 60, 120]);
	});

	it('keeps zero and negative delays as values', () => {
		const live = emptyLive();
		const first = feed(live, { delay: 300, arr: [60, 120] })!;
		expect(feed(live, { delay: 0, arr: [-30, 0] }, first)).toMatchObject({ delay: 0, maxDelay: 300, stops: [{}, { arrDelay: -30 }, { arrDelay: 0 }] });
	});

	it('takes the latest prediction, lower ones too', () => {
		const live = emptyLive();
		const first = feed(live, { arr: [null, 600] })!;
		expect(feed(live, { arr: [null, 240] }, first)!.stops[2]!.arrDelay).toBe(240);
	});

	it('keeps stops CP stopped listing, in running order', () => {
		const live = emptyLive();
		const first = feed(live, { arr: [60, 120] })!;
		const second = feed(live, { stops: { C: { arrival: '13:00', arrDelay: 180 } } }, first)!;
		expect(second.stops.map((s) => [s.code, s.arrDelay])).toEqual([['A', null], ['B', 60], ['C', 180]]);
		expect(feed(live, { stops: null }, second)!.stops).toEqual(second.stops);
	});

	it('remembers a peak that passed while the write was waiting', () => {
		const live = emptyLive();
		const first = feed(live, { delay: 0 })!;
		applyPolls(live, [1], { 1: answer({ delay: 900 }) }, roster(1), noon); // not written
		expect(feed(live, { delay: 60 }, first)).toMatchObject({ delay: 60, maxDelay: 900 });
	});

	it('tracks firstSeen, lastSeen and the moment of the final status', () => {
		const live = emptyLive();
		const later = at('2026-12-16T12:05:00Z');
		const first = feed(live, {})!;
		expect(first).toMatchObject({ firstSeen: noon.iso, lastSeen: noon.iso, finalizedAt: null });
		expect(feed(live, { status: 'CANCELLED' }, first, later)).toMatchObject({ firstSeen: noon.iso, lastSeen: later.iso, finalizedAt: later.iso });
	});

	it('keeps the names stored with the run when the train list has moved on', () => {
		const live = emptyLive();
		const first = feed(live, {})!;
		const { changes } = applyPolls(live, [1], { 1: answer({ delay: 60 }) }, roster(1), noon);
		expect(mergeTrip(changes[0]!, first, info(1, { destinationCode: 'Z', destinationName: 'Zulu' }), noon).destinationName).toBe('Charlie');
	});

	it('recognises a row that would not change', () => {
		const first = feed(emptyLive(), { arr: [60, 120] })!;
		const again = feed(emptyLive(), { arr: [60, null] }, first, at('2026-12-16T12:01:00Z'))!;
		expect(sameTrip(first, again)).toBe(true);
		expect(sameTrip(first, { ...again, delay: 1 })).toBe(false);
	});
});

describe('choosing trains', () => {
	it('rotates through all waiting trains and wraps around', () => {
		const r = roster(...Array.from({ length: 300 }, (_, i) => i + 1));
		const live = emptyLive();
		const seen = new Set<number>();
		const sizes: number[] = [];
		for (let i = 0; i < 3; i++) {
			const { numbers, cursor } = choosePolls(live, r, noon);
			expect(new Set(numbers).size).toBe(numbers.length);
			numbers.forEach((n) => seen.add(n));
			sizes.push(numbers.length);
			live.cursor = cursor;
		}
		expect(sizes).toEqual([120, 120, 120]);
		expect(seen.size).toBe(300);
		expect(live.cursor).toBe(60);
	});

	it('polls active trains every tick, and NOT_STARTED ones once departure is near', () => {
		const live = emptyLive();
		const r = roster(1, 2, 3);
		applyPolls(live, [1, 2, 3], {
			1: answer(),
			2: answer({ status: 'NOT_STARTED', start: '12:04' }),
			3: answer({ status: 'NOT_STARTED', start: '15:00' }),
		}, r, noon);
		expect(choosePolls(live, r, noon, false).numbers).toEqual([1, 2]);
		expect(choosePolls(live, r, noon).numbers).toEqual([1, 2, 3]);
	});

	it('polls a final train once more, then never again that day', () => {
		const live = emptyLive();
		const r = roster(1);
		feed(live, { status: 'COMPLETED', arr: [60, 60] });
		expect(choosePolls(live, r, noon).numbers).toEqual([1]);
		feed(live, { status: 'COMPLETED', arr: [60, 90] }); // late correction arrives with the confirmation
		expect(choosePolls(live, r, noon).numbers).toEqual([]);
	});

	it('does not confirm while the final row is still waiting to be written', () => {
		const live = emptyLive();
		const r = roster(1);
		for (let i = 0; i < 3; i++) pickWrites(applyPolls(live, [1], { 1: answer({ status: 'COMPLETED' }) }, r, noon).changes, { pace: 0, burst: 0 }, noon);
		expect(choosePolls(live, r, noon).numbers).toEqual([1]);
	});

	it('gives up on a final train CP no longer answers for', () => {
		const live = emptyLive();
		feed(live, { status: 'COMPLETED' });
		applyPolls(live, [1], {}, roster(1), noon);
		expect(choosePolls(live, roster(1), noon).numbers).toEqual([]);
	});

	it('stops treating a frozen train as running after three hours', () => {
		const live = emptyLive();
		feed(live, { delay: 60 });
		const later = at('2026-12-16T15:01:00Z');
		applyPolls(live, [1], { 1: answer({ delay: 60 }) }, roster(1), later);
		expect(choosePolls(live, roster(1), later, false).numbers).toEqual([]);
		expect(summarise(live, roster(1), null, later).network.running).toBe(0);
	});

	it('bounds the payload when everything claims to be active', () => {
		const r = roster(...Array.from({ length: 1500 }, (_, i) => i + 1));
		const live = emptyLive();
		applyPolls(live, [...r.keys()], Object.fromEntries([...r.keys()].map((n) => [n, answer()])), r, noon);
		const seen = new Set<number>();
		for (let m = 0; m < 5; m++) choosePolls(live, r, clockAt((noon.tick + m) * 60_000), false).numbers.forEach((n) => seen.add(n));
		expect(seen.size).toBe(1500);
	});
});

describe('midnight', () => {
	const late = at('2026-12-16T23:55:00Z');
	const after = at('2026-12-17T00:20:00Z');

	it('follows yesterday’s run to its end, then picks up today’s run of the same number', () => {
		const live = emptyLive();
		const r = roster(1);
		const row = feed(live, { start: '23:00', delay: 600 }, null, late)!;
		expect(choosePolls(live, r, after, false).numbers).toEqual([1]);

		const done = feed(live, { start: '23:00', status: 'COMPLETED', delay: 700 }, row, after)!;
		expect(done).toMatchObject({ runDate: '2026-12-16', status: 'COMPLETED', firstSeen: late.iso, maxDelay: 700 });
		feed(live, { start: '23:00', status: 'COMPLETED', delay: 700 }, done, after);
		expect(summarise(live, r, null, after).today).toMatchObject({ runDate: '2026-12-16', completed: 1 });

		// settled, but the number runs again today
		expect(choosePolls(live, r, after).numbers).toEqual([1]);
		const next = feed(live, { run: '2026-12-17', start: '23:00', status: 'NOT_STARTED', delay: null }, null, after)!;
		expect(next).toMatchObject({ runDate: '2026-12-17', delay: null, maxDelay: null, firstSeen: after.iso });
		// still counted for the service day it belonged to
		expect(summarise(live, r, null, after).today).toMatchObject({ runDate: '2026-12-16', completed: 1, notStarted: 0 });
		const morning = at('2026-12-17T04:00:00Z');
		expect(summarise(live, r, null, morning).today).toMatchObject({ runDate: '2026-12-17', completed: 0, notStarted: 1 });
	});

	it('ignores an answer about the previous run once the next one was seen', () => {
		const live = emptyLive();
		feed(live, { run: '2026-12-17', status: 'NOT_STARTED' }, null, after);
		expect(feed(live, { run: '2026-12-16', status: 'COMPLETED' }, null, after)).toBeUndefined();
		expect(live.trains.get(1)!.run).toBe('2026-12-17');
	});

	it('keeps following a running train CP dropped from the new list, and forgets settled ones later', () => {
		const live = emptyLive();
		const old = roster(1, 2);
		applyPolls(live, [1, 2], { 1: answer({ delay: 60 }), 2: answer({ status: 'COMPLETED' }) }, old, late);
		live.trains.get(2)!.confirmed = true;
		const r = replaceRoster(live, old, [info(3)], after);
		expect([...r.keys()].sort()).toEqual([1, 2, 3]);
		expect(choosePolls(live, r, after, false).numbers).toEqual([1]);
		const morning = at('2026-12-17T04:30:00Z');
		expect([...replaceRoster(live, r, [info(3)], morning).keys()]).toEqual([3]);
		expect(live.trains.size).toBe(0);
	});
});

describe('write budget', () => {
	it('never adds up to more than the daily limit, even if everything always changes', () => {
		const rows = { day: '2026-12-16', n: 0 };
		for (let m = 0; m < 1440; m++) {
			const { pace, burst } = rowBudget(rows, clockAt(Date.parse('2026-12-16T00:00:00Z') + m * 60_000));
			expect(burst).toBeGreaterThanOrEqual(pace);
			rows.n += burst + 5;
		}
		expect(rows.n).toBeLessThanOrEqual(88_000);
	});

	it('starts over with the UTC day', () => {
		expect(rowBudget({ day: '2026-12-15', n: 88_000 }, noon).pace).toBeGreaterThan(50);
		expect(rowBudget({ day: '2026-12-16', n: 88_000 }, noon)).toEqual({ pace: 0, burst: 0 });
	});

	it('prefers final rows, then new facts, then the delay that waited longest', () => {
		const live = emptyLive();
		const r = roster(1, 2, 3, 4);
		const first = { 1: answer(), 2: answer(), 3: answer(), 4: answer() };
		const { changes } = applyPolls(live, [1, 2, 3, 4], first, r, noon);
		pickWrites(changes, plenty, noon);
		live.trains.get(2)!.written -= 5;
		const second = { 1: answer({ delay: 9 }), 2: answer({ delay: 9 }), 3: answer({ arr: [60, null] }), 4: answer({ status: 'COMPLETED' }) };
		const next = applyPolls(live, [1, 2, 3, 4], second, r, noon).changes;
		expect(pickWrites(next, { pace: 3, burst: 9 }, noon).map((c) => c.poll.trainNumber)).toEqual([4, 3, 2]);
		// the one left out is still different from what is stored
		expect(applyPolls(live, [1], { 1: answer({ delay: 9 }) }, r, noon).changes).toHaveLength(1);
	});
});

describe('summary', () => {
	it('counts cancelled trains apart and leaves them out of the delays', () => {
		const live = emptyLive();
		const r = roster(1, 2, 3, 4);
		applyPolls(live, [1, 2, 3, 4], {
			1: answer({ delay: 600 }),
			2: answer({ delay: 60 }),
			3: answer({ status: 'CANCELLED', delay: 5000 }),
			4: answer({ status: 'AT_ORIGIN', delay: null }),
		}, r, noon);
		const { network, today } = summarise(live, r, null, noon);
		expect(network).toEqual({ ts: noon.iso, running: 3, cancelled: 1, avgDelay: 330, medianDelay: 600, p90Delay: 600, maxDelay: 600, delayed5: 1 });
		expect(today.worst.map((w) => w.trainNumber)).toEqual([1, 2]);
		expect(today.byService).toEqual([{ code: 'IC', name: 'Intercidades', running: 3, avgDelay: 330, delayed5: 1, cancelled: 1 }]);
	});

	it('adds one series point per quarter of an hour and starts over with the service day', () => {
		const live = emptyLive();
		let today = null;
		for (let m = 0; m < 31; m++) today = summarise(live, roster(), today, clockAt((noon.tick + m) * 60_000)).today;
		expect(today!.series.map((p) => p.ts.slice(11, 16))).toEqual(['12:00', '12:15', '12:30']);
		expect(summarise(live, roster(), today, at('2026-12-17T04:00:00Z')).today.series).toHaveLength(1);
	});

	it('reports null, not zero, when nothing runs', () => {
		expect(summarise(emptyLive(), roster(), null, noon).network).toMatchObject({ running: 0, avgDelay: null, medianDelay: null, p90Delay: null, maxDelay: null });
	});
});

describe('state rows', () => {
	it('survive a round trip', () => {
		const live = emptyLive();
		const r = roster(1, 2, 3);
		feed(live, { status: 'NOT_STARTED', delay: null });
		applyPolls(live, [2, 3], { 2: answer({ status: 'COMPLETED', delay: -20 }), 3: answer() }, r, noon);
		live.trains.get(2)!.confirmed = true;
		live.tick = noon.tick;
		expect(decodeLive(encodeLive(live))).toEqual(live);
		expect(decodeRoster(encodeRoster(r, 5))).toEqual({ roster: r, tick: 5 });
	});
	it.each([undefined, '', '{', 'null', '{"v":0}'])('are rebuilt when unreadable: %s', (json) => {
		expect(decodeLive(json)).toEqual(emptyLive());
		expect(decodeRoster(json).roster.size).toBe(0);
	});
});
