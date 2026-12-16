import { describe, expect, it } from 'vitest';
import {
	addDays,
	emptyHist,
	finalDelay,
	fromCsv,
	histAtLeast,
	histBin,
	HIST_EDGES_MIN,
	histQuantile,
	isDate,
	orderStops,
	serviceDay,
	toCsv,
	weekday,
	type StopRecord,
} from '../src/index.ts';

const stop = (code: string, arrDelay: number | null): StopRecord => ({
	code,
	arr: null,
	dep: null,
	arrDelay,
	depDelay: null,
	platform: null,
});

describe('histogram', () => {
	it('counts exactly 5 min as late and 4:59 as on time', () => {
		const h = emptyHist();
		h[histBin(300)]!++;
		h[histBin(299)]!++;
		expect(histAtLeast(h, 5)).toBe(1);
	});
	it('handles the open ends', () => {
		expect(histBin(-9999)).toBe(0);
		expect(histBin(999999)).toBe(HIST_EDGES_MIN.length - 1);
	});
	it('interpolates quantiles', () => {
		const h = emptyHist();
		h[histBin(0)] = 10;
		expect(histQuantile(h, 0.5)).toBe(30);
		expect(histQuantile(emptyHist(), 0.5)).toBeNull();
	});
});

describe('time', () => {
	it('keeps the previous service day until 04:00 Lisbon, in winter and summer', () => {
		expect(serviceDay(new Date('2026-12-16T03:59:00Z'))).toBe('2026-12-15');
		expect(serviceDay(new Date('2026-12-16T04:00:00Z'))).toBe('2026-12-16');
		expect(serviceDay(new Date('2026-07-16T02:59:00Z'))).toBe('2026-07-15');
		expect(serviceDay(new Date('2026-07-16T03:00:00Z'))).toBe('2026-07-16');
	});
	it('validates dates', () => {
		expect(isDate('2026-02-29')).toBe(false);
		expect(isDate('2028-02-29')).toBe(true);
		expect(isDate("2026-01-01' OR 1")).toBe(false);
	});
	it('does calendar arithmetic', () => {
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
		expect(weekday('2026-12-14')).toBe(0);
	});
	it('orders stops, including across midnight', () => {
		const s = [{ arrival: '00:20' }, { departure: '23:10' }, { arrival: '23:55:00' }, { arrival: '01:05' }];
		expect(orderStops(s)).toEqual([s[1], s[2], s[0], s[3]]);
	});
});

describe('finalDelay', () => {
	it('prefers the arrival at the destination', () => {
		const stops = [stop('a', null), stop('b', 420)];
		expect(finalDelay({ status: 'COMPLETED', delay: 60, destinationCode: 'b', stops })).toBe(420);
	});
	it('falls back to the trip delay only for completed trains', () => {
		const stops = [stop('a', 10), stop('b', null)];
		expect(finalDelay({ status: 'COMPLETED', delay: 60, destinationCode: 'b', stops })).toBe(60);
		expect(finalDelay({ status: 'IN_TRANSIT', delay: 60, destinationCode: 'b', stops })).toBeNull();
		expect(finalDelay({ status: 'CANCELLED', delay: 60, destinationCode: 'b', stops })).toBeNull();
	});
});

it('round-trips CSV', () => {
	const csv = toCsv(['a', 'b'], [['x, "y"', 1], [null, 'linha\nnova']]);
	expect(fromCsv(csv)).toEqual([
		{ a: 'x, "y"', b: '1' },
		{ a: '', b: 'linha\nnova' },
	]);
});
