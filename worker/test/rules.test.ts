import { serviceDay } from '@cp/shared';
import { describe, expect, it } from 'vitest';
import { parseTimetable, type Timetable } from '../src/cp.ts';
import { applyRead, backoff, believable, callBudget, clockAt, expired, lisbonTick, planRun, postpone, scheduleOf, serviceDayStart, watched, type Run } from '../src/rules.ts';
import real from './fixtures.json' with { type: 'json' };

const DAY = '2026-12-16';
/** Lisbon is at UTC in December. */
const at = (hm: string, date = DAY) => Date.parse(`${date}T${hm}:00Z`) / 60_000;

/** Train 120, 07:31 → 10:30, as it really ran: 11 min late at the destination. */
const done = parseTimetable(real.completed)!;
const bare: Timetable = {
	...done,
	status: null,
	delay: null,
	lastStation: null,
	signature: null,
	stops: done.stops.map((s) => ({ ...s, arrDelay: null, depDelay: null })),
};
const onTime: Timetable = {
	...done,
	delay: 0,
	signature: 'on-time',
	trivial: true,
	stops: done.stops.map((s) => ({ ...s, arrDelay: s.arr ? 0 : null, depDelay: s.dep ? 0 : null })),
};
const moving = (delay: number, over: Partial<Timetable> = {}): Timetable => ({
	...done,
	status: 'IN_TRANSIT',
	lastStation: '94-31039',
	signature: `moving-${delay}`,
	delay,
	stops: done.stops.map((s, i) => (i === 5 ? { ...s, arrDelay: delay } : s)),
	...over,
});
const plan = (t: Timetable = bare, tick = at('04:10')): Run => planRun(DAY, t, [['1', 'Alfa Pendular']], tick);

describe('clock', () => {
	it('knows the service day and the small hours', () => {
		expect(clockAt(Date.parse('2026-12-16T12:00:30Z'))).toEqual({ tick: at('12:00'), iso: '2026-12-16T12:00:00.000Z', day: DAY, smallHours: null });
		expect(clockAt(Date.parse('2026-07-01T00:30:00Z'))).toMatchObject({ day: '2026-06-30', smallHours: '2026-07-01' });
	});
	it('finds the start of every service day, also when the clocks change', () => {
		expect(serviceDayStart(DAY)).toBe('2026-12-16T04:00:00.000Z');
		expect(serviceDayStart('2026-07-16')).toBe('2026-07-16T03:00:00.000Z');
		for (const d of ['2026-03-29', '2026-10-25']) {
			const start = Date.parse(serviceDayStart(d));
			expect(serviceDay(new Date(start))).toBe(d);
			expect(serviceDay(new Date(start - 1))).not.toBe(d);
		}
	});
});

describe('schedule', () => {
	const s = (arr: string | null, dep: string | null) => ({ arr, dep });
	it('crosses midnight', () => {
		expect(scheduleOf(DAY, [s(null, '23:40'), s('23:58', '00:01'), s('00:35', null)])).toEqual({ depAt: at('23:40'), arrAt: at('00:35', '2026-12-17') });
	});
	it('uses summer time', () => {
		expect(scheduleOf('2026-07-16', [s(null, '10:00'), s('11:00', null)])).toEqual({ depAt: at('09:00', '2026-07-16'), arrAt: at('10:00', '2026-07-16') });
		expect(lisbonTick('2026-07-16', 4 * 60)).toBe(at('03:00', '2026-07-16'));
	});
	it('follows the clock through the nights it changes', () => {
		expect(scheduleOf('2026-03-29', [s(null, '00:40'), s('02:10', null)])).toEqual({ depAt: at('00:40', '2026-03-29'), arrAt: at('01:10', '2026-03-29') });
		expect(scheduleOf('2026-03-28', [s(null, '23:30'), s('02:10', null)])).toEqual({ depAt: at('23:30', '2026-03-28'), arrAt: at('01:10', '2026-03-29') });
		expect(scheduleOf('2026-10-25', [s(null, '00:40'), s('02:10', null)])).toEqual({ depAt: at('23:40', '2026-10-24'), arrAt: at('02:10', '2026-10-25') });
	});
	it('does not take sloppy times for another day', () => {
		expect(scheduleOf(DAY, [s(null, '10:00'), s('10:20', '10:19'), s('10:30', null)])).toEqual({ depAt: at('10:00'), arrAt: at('10:30') });
	});
	it('makes a run that ignores the delays of the previous one but remembers them', () => {
		const run = planRun(DAY, done, [['1', 'Alfa Pendular']], at('04:10'));
		expect(run).toMatchObject({
			status: 'NOT_STARTED',
			delay: null,
			maxDelay: null,
			originName: 'Porto Campanhã',
			destinationName: 'Lisboa Santa Apolónia',
			serviceCode: '1',
			serviceName: 'Alfa Pendular',
			due: at('10:33'),
			overlay: done.signature,
		});
		expect(run.stops.every((s) => s.arrDelay === null && s.depDelay === null)).toBe(true);
		// once it has departed there is no telling whose delays those are
		expect(planRun(DAY, done, [], at('07:31'))).toMatchObject({ overlay: null, serviceCode: 'AP' });
	});
});

describe('final read', () => {
	it('stores a finished train', () => {
		const r = applyRead(plan(), done, at('10:44'), true);
		expect(r).toMatchObject({ status: 'COMPLETED', delay: 720, maxDelay: 720, due: null });
		expect(r.stops.at(-1)).toEqual({ code: '94-30007', arr: '10:30', dep: null, arrDelay: 660, depDelay: null, platform: '1' });
	});

	it('never lets null replace a known delay', () => {
		const first = applyRead(plan(), moving(600), at('10:33'), true);
		const wiped: Timetable = { ...done, delay: null, stops: done.stops.map((s) => ({ ...s, arrDelay: null, depDelay: null, platform: null })) };
		const last = applyRead(first, wiped, at('10:50'), true);
		expect(last).toMatchObject({ status: 'COMPLETED', delay: 600 });
		expect(last.stops).toEqual(first.stops);
	});

	it('follows a late train with growing pauses, from its expected arrival', () => {
		let run = applyRead(plan(), moving(1800), at('10:33'), true);
		expect(run).toMatchObject({ status: 'IN_TRANSIT', reads: 1, due: at('11:03') });
		const pauses = [];
		for (let i = 0; i < 6; i++) {
			const now = run.due!;
			run = applyRead(run, moving(1800), now, true); // overdue without news
			pauses.push(run.due! - now);
		}
		expect(pauses).toEqual([6, 12, 24, 30, 60, 60]);
	});

	it('gives up on a running train ten hours after the scheduled arrival', () => {
		const late = applyRead(plan(), moving(35_600), at('10:33'), true);
		expect(late.due).toBe(at('20:27'));
		expect(applyRead(late, moving(36_000), at('20:27'), true).due).toBe(at('20:30'));
		expect(applyRead(late, moving(36_000), at('20:30'), true)).toMatchObject({ status: 'IN_TRANSIT', due: null });
		expect(applyRead(late, moving(36_000, { lastStation: '94-30007' }), at('20:30'), true)).toMatchObject({ status: 'COMPLETED', due: null });
		expect(applyRead(late, moving(0, { status: 'NOT_STARTED' }), at('20:30'), true)).toMatchObject({ status: 'UNTRACKED', due: null });
	});

	it('keeps asking when CP answers without a timetable', () => {
		let run = plan();
		for (const _ of [1, 2, 3, 4]) run = applyRead(run, null, run.due!, true);
		expect(run).toMatchObject({ status: 'NOT_STARTED', due: at('13:00') });
		expect(applyRead(run, done, run.due!, true)).toMatchObject({ status: 'COMPLETED', due: null });
		expect(applyRead(run, null, at('14:30'), true)).toMatchObject({ status: 'UNTRACKED', due: null });
	});

	it('gives no final delay to a train that skipped its destination', () => {
		const short = { ...done, stops: done.stops.map((s, i) => (i === done.stops.length - 1 ? { ...s, arrDelay: null, skipped: true } : s)) };
		expect(applyRead(plan(), short, at('10:44'), true)).toMatchObject({ status: 'COMPLETED', delay: null, due: null });
	});

	it('asks three times about a train without data, then calls it untracked', () => {
		const a = applyRead(plan(), bare, at('10:33'), true);
		expect(a).toMatchObject({ status: 'NOT_STARTED', due: at('10:45') });
		const b = applyRead(a, null, a.due!, true);
		expect(b.due).toBe(at('11:30'));
		expect(applyRead(b, bare, b.due!, true)).toMatchObject({ status: 'UNTRACKED', due: null });
		expect(applyRead(b, done, b.due!, true)).toMatchObject({ status: 'COMPLETED', due: null });
	});

	it('does not wait for a train that should have arrived long ago', () => {
		expect(applyRead(plan(), bare, at('15:00'), true)).toMatchObject({ status: 'UNTRACKED', due: null });
	});

	it('believes the live feed about a cancellation unless CP has delays', () => {
		const cancelled: Run = { ...plan(), status: 'CANCELLED' };
		expect(applyRead(cancelled, bare, at('10:33'), true)).toMatchObject({ status: 'CANCELLED', due: null });
		expect(applyRead(cancelled, done, at('10:44'), true)).toMatchObject({ status: 'COMPLETED', due: null });
		// nothing shows that those delays are today's
		expect(applyRead({ ...cancelled, overlay: null }, done, at('10:44'), false)).toMatchObject({ status: 'CANCELLED', due: null });
		// cancelled on its way: CP stays at the last known position
		const stuck = applyRead(cancelled, moving(60), at('10:33'), true);
		expect(stuck).toMatchObject({ status: 'CANCELLED', due: at('10:36') });
		expect(applyRead(stuck, moving(60), at('20:30'), true)).toMatchObject({ status: 'CANCELLED', due: null });
	});

	it('takes a supression of the whole train as a cancellation, with or without status', () => {
		for (const t of [bare, moving(60)]) {
			expect(applyRead(plan(), { ...t, suppressed: true }, at('10:33'), true)).toMatchObject({ status: 'CANCELLED', due: null });
		}
	});

	it('keeps the last status when the data vanish', () => {
		const seen = { ...plan(), status: 'IN_TRANSIT', misses: 2 };
		expect(applyRead(seen, bare, at('12:00'), true)).toMatchObject({ status: 'IN_TRANSIT', due: null });
	});

	it('prefers the seconds of the live feed over rounded minutes', () => {
		expect(applyRead({ ...plan(), maxDelay: 691 }, done, at('10:44'), true).maxDelay).toBe(691);
		expect(applyRead({ ...plan(), maxDelay: 400 }, done, at('10:44'), true).maxDelay).toBe(720);
	});

	it('accepts a status it has never heard of', () => {
		expect(applyRead(plan(), moving(0, { status: 'TELEPORTING' }), at('10:33'), true)).toMatchObject({ status: 'TELEPORTING', due: at('10:36') });
	});
});

describe('stale delays', () => {
	/** CP still showed yesterday's run in the morning. */
	const known = plan(done);
	it('are those seen before the departure', () => {
		expect(believable(known, done, at('10:44'), true)).toBe(false);
		expect(applyRead(known, done, at('10:44'), true)).toMatchObject({ status: 'NOT_STARTED', misses: 1, delay: null });
	});
	it('are not those that changed since', () => expect(believable(known, moving(60), at('10:44'), true)).toBe(true));
	it('are not those of a run the live feed saw moving', () => {
		expect(believable({ ...known, maxDelay: 691 }, done, at('10:44'), true)).toBe(true);
	});
	it('are those of any run that has not departed', () => {
		expect(believable(plan(), moving(60), at('07:30'), true)).toBe(false);
		expect(believable(plan(), moving(60), at('07:31'), true)).toBe(true);
	});
	it('are those that claim an arrival in the future', () => {
		const midday = plan(bare, at('08:00')); // first deploy: nothing known from before the departure
		expect(believable(midday, done, at('10:30'), false)).toBe(false);
		expect(believable(midday, done, at('10:41'), false)).toBe(true);
	});
	it('are those of a run planned late that the live feed should have shown', () => {
		const late = (seen: boolean, settled: string | null) => planRun(DAY, done, [], at('11:00'), { seen, settled });
		expect(believable(late(false, null), done, at('11:00'), true)).toBe(false);
		expect(believable(late(true, null), done, at('11:00'), true)).toBe(true);
		expect(believable(late(false, done.signature), done, at('11:00'), false)).toBe(false);
		expect(believable(late(false, 'yesterday'), done, at('11:00'), true)).toBe(true);
	});
	it('can be told only when the feed was read during the run', () => {
		expect(watched(known, [at('07:31'), at('10:30')])).toBe(false);
		expect(watched(known, [at('07:31'), at('07:40')])).toBe(true);
	});
	it('may be on time throughout: then the live feed decides, and without it they are believed', () => {
		const run = plan(onTime);
		expect(believable(run, onTime, at('10:33'), true)).toBe(false);
		expect(believable(run, onTime, at('10:33'), false)).toBe(true);
		expect(believable({ ...run, maxDelay: 12 }, onTime, at('10:33'), true)).toBe(true);
	});
});

describe('postponing with the live feed', () => {
	const run = plan();
	const live = (over = {}) => ({ run: DAY, status: 'IN_TRANSIT', delay: 1232 as number | null, ...over });
	it('waits for the expected arrival', () => expect(postpone(run, live(), at('10:33'))).toBe(at('10:54')));
	it.each([
		['absent', undefined],
		['on another date', live({ run: '2026-12-15' })],
		['cancelled', live({ status: 'CANCELLED' })],
		['on time', live({ delay: -60 })],
		['without a delay', live({ delay: null })],
	])('asks CP when the train is %s', (_, t) => expect(postpone(run, t, at('10:33'))).toBeNull());
	it('stops waiting ten hours after the scheduled arrival', () => {
		expect(postpone(run, live({ delay: 40_000 }), at('10:33'))).toBe(at('20:30'));
		expect(postpone(run, live({ delay: 40_000 }), at('20:30'))).toBeNull();
	});
	it('never asks when the next run may have departed', () => {
		expect(expired(run, at('06:30', '2026-12-17'))).toBe(false);
		expect(expired(run, at('06:31', '2026-12-17'))).toBe(true);
	});
});

describe('pacing', () => {
	it('backs off exponentially up to a limit', () => expect([0, 1, 2, 3, 9, 5000].map((n) => backoff(5, n, 120))).toEqual([5, 10, 20, 40, 120, 120]));
	it('slows down when the quota runs out', () => expect([null, 2000, 199, 0].map(callBudget)).toEqual([25, 25, 12, 12]));
});
