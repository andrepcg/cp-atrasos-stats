/** Pure aggregation over the additive files (daily.json, hourly/*.json). No React here. */
import {
	addDays,
	emptyHist,
	histAtLeast,
	histQuantile,
	MIN_SAMPLE,
	ON_TIME_LIMIT_S,
	weekday,
	type DailyRow,
	type DayCoverage,
	type DayFile,
	type HourlyRow,
} from '@cp/shared';

export interface Totals {
	trips: number;
	cancelled: number;
	measured: number;
	onTime: number;
	sumDelay: number;
	maxDelay: number | null;
	hist: number[];
}

export interface Slice {
	from: string;
	to: string;
	/** service code, null = all */
	service: string | null;
}

export const inSlice = (r: { date: string; service: string }, s: Slice) =>
	r.date >= s.from && r.date <= s.to && (s.service === null || r.service === s.service);

export function sumDaily(rows: readonly DailyRow[]): Totals {
	const t: Totals = { trips: 0, cancelled: 0, measured: 0, onTime: 0, sumDelay: 0, maxDelay: null, hist: emptyHist() };
	for (const r of rows) {
		t.trips += r.trips;
		t.cancelled += r.cancelled;
		t.measured += r.measured;
		t.sumDelay += r.sumDelay;
		if (r.maxDelay !== null) t.maxDelay = Math.max(t.maxDelay ?? r.maxDelay, r.maxDelay);
		for (let i = 0; i < t.hist.length; i++) t.hist[i]! += r.hist[i] ?? 0;
	}
	t.onTime = t.measured - histAtLeast(t.hist, 5);
	return t;
}

const share = (a: number, b: number) => (b > 0 ? a / b : null);
export const punctuality = (t: { onTime: number; measured: number }) => share(t.onTime, t.measured);
export const lateShare = (t: { onTime: number; measured: number }) => share(t.measured - t.onTime, t.measured);
export const cancelledShare = (t: { cancelled: number; trips: number }) => share(t.cancelled, t.trips);
export const avgDelay = (t: { sumDelay: number; measured: number }) => share(t.sumDelay, t.measured);
/** Estimated from the histogram, so it can differ by a few seconds from the exact median of the pipeline. */
export const medianDelay = (t: { hist: number[] }) => histQuantile(t.hist, 0.5);

export function groupDaily<K>(rows: readonly DailyRow[], key: (r: DailyRow) => K): Map<K, Totals> {
	const groups = new Map<K, DailyRow[]>();
	for (const r of rows) {
		const k = key(r);
		const g = groups.get(k);
		if (g) g.push(r);
		else groups.set(k, [r]);
	}
	return new Map([...groups].map(([k, g]) => [k, sumDaily(g)]));
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Window of the same length right before the slice; null when the archive does not fully cover it. */
export function previousSlice(s: Slice, days: readonly DayCoverage[]): Slice | null {
	const n = daysBetween(s.from, s.to);
	const prev: Slice = { from: addDays(s.from, -n), to: addDays(s.from, -1), service: s.service };
	const covered = days.filter((d) => d.date >= prev.from && d.date <= prev.to);
	return covered.length === n && covered.every((d) => d.status !== 'missing') ? prev : null;
}

export interface Bucket {
	/** first day */
	from: string;
	/** last day, same as from for daily buckets */
	to: string;
	status: DayCoverage['status'];
	totals: Totals;
}

/** One bucket per day, or per week (Monday first) when the range is long. Days without data stay in. */
export function timeline(days: readonly DayCoverage[], byDay: ReadonlyMap<string, Totals>, weekly: boolean): Bucket[] {
	const none = sumDaily([]);
	if (!weekly) return days.map((d) => ({ from: d.date, to: d.date, status: d.status, totals: byDay.get(d.date) ?? none }));
	const weeks = new Map<string, DayCoverage[]>();
	for (const d of days) {
		const start = addDays(d.date, -weekday(d.date));
		weeks.set(start, [...(weeks.get(start) ?? []), d]);
	}
	return [...weeks.values()].map((w) => {
		const t: Totals = { ...none, hist: emptyHist() };
		for (const d of w) {
			const x = byDay.get(d.date);
			if (!x) continue;
			t.trips += x.trips;
			t.cancelled += x.cancelled;
			t.measured += x.measured;
			t.onTime += x.onTime;
			t.sumDelay += x.sumDelay;
			if (x.maxDelay !== null) t.maxDelay = Math.max(t.maxDelay ?? x.maxDelay, x.maxDelay);
			x.hist.forEach((n, i) => (t.hist[i]! += n));
		}
		const status = w.every((d) => d.status === 'missing') ? 'missing' : w.every((d) => d.status === 'ok') ? 'ok' : 'partial';
		return { from: w[0]!.date, to: w.at(-1)!.date, status, totals: t };
	});
}

export interface HourCell {
	weekday: number;
	hour: number;
	trips: number;
	cancelled: number;
	measured: number;
	onTime: number;
	sumDelay: number;
}

/** 7 × 24 cells, cell(w, h) = cells[w * 24 + h]. */
export function hourCells(rows: readonly HourlyRow[], s: Slice): HourCell[] {
	const cells = Array.from({ length: 168 }, (_, i): HourCell => ({
		weekday: Math.floor(i / 24),
		hour: i % 24,
		trips: 0,
		cancelled: 0,
		measured: 0,
		onTime: 0,
		sumDelay: 0,
	}));
	for (const [date, service, hour, trips, cancelled, measured, onTime, sumDelay] of rows) {
		if (!inSlice({ date, service }, s)) continue;
		const c = cells[weekday(date) * 24 + hour];
		if (!c) continue;
		c.trips += trips;
		c.cancelled += cancelled;
		c.measured += measured;
		c.onTime += onTime;
		c.sumDelay += sumDelay;
	}
	return cells;
}

/** Highest share of late trains among items with enough measurements. */
export function worstBy<T extends { measured: number; onTime: number }>(items: Iterable<T>, min: number = MIN_SAMPLE): T | null {
	let worst: T | null = null;
	for (const x of items) if (x.measured >= min && (!worst || lateShare(x)! > lateShare(worst)!)) worst = x;
	return worst;
}
export function bestBy<T extends { measured: number; onTime: number }>(items: Iterable<T>, min: number = MIN_SAMPLE): T | null {
	let best: T | null = null;
	for (const x of items) if (x.measured >= min && (!best || lateShare(x)! < lateShare(best)!)) best = x;
	return best;
}

/** Months "YYYY-MM" touched by a range, ascending. */
export function monthsIn(from: string, to: string): string[] {
	const out: string[] = [];
	for (let m = from.slice(0, 7); m <= to.slice(0, 7); ) {
		out.push(m);
		const [y, n] = m.split('-').map(Number) as [number, number];
		m = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`;
	}
	return out;
}

export interface RankedTrain {
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	originName: string;
	destinationName: string;
	measured: number;
	onTime: number;
	avgDelay: number;
}

/** Worst average first, MIN_SAMPLE applied. Used when a ranking has to be rebuilt from day files. */
export function rankTrains(files: readonly DayFile[], service: string | null, limit = 10): RankedTrain[] {
	const by = new Map<number, RankedTrain & { sum: number }>();
	for (const f of files)
		for (const t of f.trips) {
			if (t.delay === null || (service !== null && t.serviceCode !== service)) continue;
			const x = by.get(t.trainNumber) ?? { ...t, measured: 0, onTime: 0, avgDelay: 0, sum: 0 };
			x.measured++;
			if (t.delay < ON_TIME_LIMIT_S) x.onTime++;
			x.sum += t.delay;
			by.set(t.trainNumber, x);
		}
	return [...by.values()]
		.filter((t) => t.measured >= MIN_SAMPLE)
		.map((t) => ({ ...t, avgDelay: t.sum / t.measured }))
		.sort((a, b) => b.avgDelay - a.avgDelay || b.measured - a.measured)
		.slice(0, limit);
}

/**
 * The hour of the week that is most surely bad: highest lower bound (Wilson, 95%) of the late
 * share, so that a handful of late trains on a quiet Sunday does not beat a bad rush hour.
 */
export function worstHour(cells: readonly HourCell[], min: number): HourCell | null {
	const bound = (c: HourCell) => {
		const n = c.measured;
		const p = lateShare(c)!;
		const z2 = 1.96 ** 2;
		return (p + z2 / (2 * n) - 1.96 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
	};
	let worst: HourCell | null = null;
	for (const c of cells) if (c.measured >= min && (!worst || bound(c) > bound(worst))) worst = c;
	return worst;
}
