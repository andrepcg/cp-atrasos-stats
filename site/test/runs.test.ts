import type { DayCoverage, TrainFile } from '@cp/shared';
import { describe, expect, it } from 'vitest';
import { gaps, neighbours, networkSlots, serviceStart } from '../src/components/day/coverage.ts';
import { byWeekday, journey, runText, tally, worstLeg } from '../src/components/train/runs.ts';

const run = (date: string, delay: number | null, status = 'COMPLETED') => ({ date, status, delay, maxDelay: delay });
const stop = (name: string, medianDelay: number | null, measured = 20): TrainFile['stops'][number] => ({
	code: name,
	name,
	arrival: null,
	departure: null,
	measured,
	avgDelay: medianDelay,
	medianDelay,
	p90Delay: medianDelay,
});
const plain = (s: string) => s.replace(/[  ]/g, ' ');

describe('runs', () => {
	const runs = [
		run('2026-12-14', 120),
		run('2026-12-07', 600),
		run('2026-12-08', null, 'CANCELLED'),
		run('2026-12-09', null, 'UNTRACKED'),
		run('2026-12-10', null, 'IN_TRANSIT'),
	];
	it('keeps apart suppressed, untracked and lost runs', () => {
		expect(tally(runs)).toEqual({ measured: 2, cancelled: 1, untracked: 1, lost: 1 });
		expect(runs.map((r) => plain(runText(r)))).toEqual([
			'chegou com 2 min de atraso',
			'chegou com 10 min de atraso',
			'suprimido',
			'sem tempo real',
			'chegada não registada',
		]);
	});
	it('groups by weekday without counting unmeasured runs as on time', () => {
		const w = byWeekday(runs);
		expect(w[0]).toMatchObject({ trips: 2, measured: 2, onTime: 1, cancelled: 0 });
		expect(w[1]).toMatchObject({ trips: 1, measured: 0, onTime: 0, cancelled: 1 });
		expect(w[2]).toMatchObject({ trips: 1, measured: 0, onTime: 0, cancelled: 0 });
	});
	it('finds where time is lost, skipping small samples', () => {
		expect(worstLeg([stop('A', 0), stop('B', 900, 3), stop('C', 60), stop('D', 180), stop('E', 170)])).toMatchObject({
			from: { name: 'C' },
			to: { name: 'D' },
			lost: 120,
		});
		expect(worstLeg([stop('A', 60), stop('B', 100), stop('C', null)])).toBeNull();
	});
	it('measures journeys across midnight', () => {
		expect([journey('23:30', '00:15'), journey('10:00', '12:30'), journey(null, '12:30')]).toEqual([2700, 9000, null]);
	});
});

describe('coverage', () => {
	it('starts the service day at 04:00 in Lisbon, also when the clock changes', () => {
		expect(new Date(serviceStart('2026-12-15')).toISOString()).toBe('2026-12-15T04:00:00.000Z');
		expect(new Date(serviceStart('2026-07-15')).toISOString()).toBe('2026-07-15T03:00:00.000Z');
		expect([networkSlots('2026-12-15', []).length, networkSlots('2026-10-24', []).length, networkSlots('2026-03-28', []).length]).toEqual([288, 300, 276]);
	});
	it('names the holes between 05:00 and 01:00', () => {
		const at = (h: number, m: number) => Date.parse('2026-12-15T00:00:00Z') + (h * 60 + m) * 60_000;
		const network = networkSlots('2026-12-15', [])
			.filter((s) => s.at < at(10, 0) || s.at >= at(12, 30))
			.filter((s) => s.at !== at(15, 0) && s.at < at(26, 0))
			.map((s) => ({ ts: new Date(s.at).toISOString(), running: 1, medianDelay: 0, delayed5: 0 }));
		expect(gaps(networkSlots('2026-12-15', network))).toEqual([{ from: at(10, 0), to: at(12, 30) }]);
		expect(gaps(networkSlots('2026-12-15', []))).toEqual([{ from: at(5, 0), to: at(25, 0) }]);
	});
	it('skips missing days and works outside of the archive', () => {
		const day = (n: number, status: DayCoverage['status'] = 'ok'): DayCoverage => ({ date: `2026-12-0${n}`, status, trips: 1, minutes: 1 });
		const days = [day(1), day(2, 'missing'), day(3, 'missing'), day(4, 'partial'), day(5)];
		expect(neighbours(days, '2026-12-04')).toEqual({ prev: { date: '2026-12-01', skipped: 2 }, next: { date: '2026-12-05', skipped: 0 } });
		expect(neighbours(days, '2026-12-02').next).toEqual({ date: '2026-12-04', skipped: 1 });
		expect(neighbours(days, '2027-01-01')).toEqual({ prev: { date: '2026-12-05', skipped: 0 }, next: null });
		expect(neighbours(days, '2026-11-01')).toEqual({ prev: null, next: { date: '2026-12-01', skipped: 0 } });
	});
});
