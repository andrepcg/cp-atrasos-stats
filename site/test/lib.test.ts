import { emptyHist, type DailyRow, type DayCoverage } from '@cp/shared';
import { describe, expect, it } from 'vitest';
import { classCounts, delayClass, heatLevel } from '../src/lib/delay.ts';
import { resolveFilters } from '../src/lib/filters.ts';
import { fold, formatAvg, formatDelay, formatPct } from '../src/lib/format.ts';
import { groupDaily, hourCells, monthsIn, previousSlice, sumDaily, timeline, worstHour } from '../src/lib/stats.ts';

const hist = (bins: Record<number, number>) => Object.assign(emptyHist(), bins) as number[];
const row = (date: string, service: string, over: Partial<DailyRow> = {}): DailyRow => ({
	date,
	service,
	trips: 10,
	cancelled: 1,
	measured: 9,
	sumDelay: 900,
	maxDelay: 400,
	hist: hist({ 2: 7, 6: 2 }),
	...over,
});
const day = (date: string, status: DayCoverage['status'] = 'ok'): DayCoverage => ({ date, status, trips: 10, minutes: 1440 });
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('format', () => {
	it('writes delays', () => {
		expect([0, 59, 60, 299, 2580, 4340, -125, null].map((s) => plain(formatDelay(s)))).toEqual([
			'à tabela',
			'à tabela',
			'+1 min',
			'+4 min',
			'+43 min',
			'+1 h 12',
			'−2 min',
			'—',
		]);
		expect(plain(formatAvg(217))).toBe('3,6 min');
	});
	it('never rounds a real share to 0% or 100%', () => {
		expect([0, 0.0001, 0.882, 0.9999, 1, null].map((p) => formatPct(p))).toEqual(['0%', '<0,1%', '88,2%', '99,9%', '100,0%', '—']);
		expect(formatPct(0.998, 0)).toBe('99%');
	});
	it('folds accents', () => expect(fold('Évora São Bento')).toBe('evora sao bento'));
});

describe('delay scale', () => {
	it('counts exactly 5 min as late', () => expect([299, 300, 899, 900, 1800, 3600].map(delayClass)).toEqual([0, 1, 1, 2, 3, 4]));
	it('splits a histogram', () => expect(classCounts(hist({ 0: 1, 5: 2, 6: 3, 9: 4, 11: 5, 13: 6, 16: 7 }))).toEqual([3, 3, 4, 5, 13]));
	it('bins shares', () => expect([0, 0.05, 0.2, 0.5, 1].map(heatLevel)).toEqual([0, 1, 3, 5, 5]));
});

describe('stats', () => {
	it('adds rows', () => {
		const t = sumDaily([row('2026-01-01', '1'), row('2026-01-02', '1', { maxDelay: null })]);
		expect(t).toMatchObject({ trips: 20, cancelled: 2, measured: 18, onTime: 14, sumDelay: 1800, maxDelay: 400 });
	});
	it('compares only with a complete previous window', () => {
		const days = ['01', '02', '03', '04'].map((d) => day(`2026-01-${d}`));
		const s = { from: '2026-01-03', to: '2026-01-04', service: null };
		expect(previousSlice(s, days)).toMatchObject({ from: '2026-01-01', to: '2026-01-02' });
		expect(previousSlice(s, days.with(0, day('2026-01-01', 'missing')))).toBeNull();
		expect(previousSlice(s, days.slice(1))).toBeNull();
	});
	it('keeps missing days in the timeline and groups weeks from Monday', () => {
		const days = [day('2026-01-04'), day('2026-01-05', 'missing'), day('2026-01-06')];
		const by = groupDaily([row('2026-01-04', '1'), row('2026-01-06', '1')], (r) => r.date);
		expect(timeline(days, by, false).map((b) => [b.status, b.totals.measured])).toEqual([
			['ok', 9],
			['missing', 0],
			['ok', 9],
		]);
		expect(timeline(days, by, true).map((b) => [b.from, b.to, b.status, b.totals.onTime])).toEqual([
			['2026-01-04', '2026-01-04', 'ok', 7],
			['2026-01-05', '2026-01-06', 'partial', 7],
		]);
	});
	it('prefers a surely bad hour to a small unlucky one', () => {
		const cells = hourCells(
			[
				['2026-01-04', '1', 8, 30, 0, 30, 19, 0],
				['2026-01-05', '1', 18, 400, 0, 400, 268, 0],
			],
			{ from: '2026-01-01', to: '2026-01-31', service: null },
		);
		expect(worstHour(cells, 30)).toMatchObject({ weekday: 0, hour: 18 });
	});
	it('lists months across a year', () => expect(monthsIn('2025-11-30', '2026-02-01')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']));
});

describe('filters', () => {
	const meta = {
		firstDate: '2026-01-01',
		lastDate: '2026-02-28',
		days: [],
		services: [{ code: '2', name: 'Intercidades', trips: 1 }],
	};
	const f = (q: string) => resolveFilters(new URLSearchParams(q), meta);
	it('reads the URL and ignores nonsense', () => {
		expect(f('').slice).toEqual({ from: '2026-01-30', to: '2026-02-28', service: null });
		expect(f('periodo=7&servico=2')).toMatchObject({ period: '7', slice: { from: '2026-02-22', service: '2' }, serviceName: 'Intercidades' });
		expect(f('periodo=x&servico=99')).toMatchObject({ period: '30', slice: { service: null } });
		expect(f('de=2025-12-01&ate=2026-01-10')).toMatchObject({ period: 'datas', slice: { from: '2026-01-01', to: '2026-01-10' } });
		expect(f('de=2026-02-30&ate=2026-03-01').period).toBe('30');
	});
	it('says so when the archive is shorter than the period', () => expect(f('periodo=90').when).toBe('desde 1 de janeiro de 2026'));
});
