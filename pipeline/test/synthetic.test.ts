/** Invariants between the output and the CSVs, on generated days read without DuckDB. */
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
	fromCsv,
	histBin,
	type DailyFile,
	type DayFile,
	type HourlyFile,
	type MetaFile,
	type OverviewFile,
	type RoutesFile,
	type StationFile,
	type StationsFile,
	type TrainFile,
	type TrainsFile,
} from '@cp/shared';
import { beforeAll, expect, it } from 'vitest';
import { aggregate } from '../src/aggregate.ts';
import { dayFile, listDays, REPO_ROOT } from '../src/archive.ts';
import { tempDir } from './helpers.ts';

type Row = Record<string, string>;
const root = tempDir();
const data = join(root, '.synthetic/data');
const out = join(root, 'agg');
const read = <T>(file: string) => JSON.parse(readFileSync(join(out, file), 'utf8')) as T;
const readDir = <T>(dir: string) =>
	readdirSync(join(out, dir))
		.filter((f) => f !== 'index.json')
		.map((f) => read<T>(`${dir}/${f}`));
let trips: Row[];
let stops: Row[];

beforeAll(async () => {
	// the generator writes next to its own source, so a copy keeps it away from the shared test data
	for (const part of ['src', 'fixtures', 'package.json']) {
		cpSync(join(REPO_ROOT, 'shared', part), join(root, 'shared', part), { recursive: true });
	}
	execFileSync(process.execPath, [join(root, 'shared/src/synthetic.ts'), '35', '2026-11-10']);
	await aggregate({ data, out, parquet: join(root, 'parquet') });
	trips = listDays(data, 'trips').flatMap((d) => fromCsv(readFileSync(dayFile(data, 'trips', d), 'utf8')));
	stops = listDays(data, 'stops').flatMap((d) => fromCsv(gunzipSync(readFileSync(dayFile(data, 'stops', d))).toString('utf8')));
}, 60_000);

const sum = <T>(rows: readonly T[], of: (r: T) => number) => rows.reduce((a, r) => a + of(r), 0);
const total = (hist: readonly number[]) => sum(hist, (n) => n);
const delays = (rows: readonly Row[]) => rows.filter((r) => r.final_delay_s !== '').map((r) => Number(r.final_delay_s));
/** Half away from zero, as in SQL. */
const round = (n: number) => Math.sign(n) * Math.round(Math.abs(n));
/** Linear interpolation between the closest ranks. */
function quantile(values: readonly number[], q: number): number {
	const s = values.toSorted((a, b) => a - b);
	const at = q * (s.length - 1);
	const lo = Math.floor(at);
	return round(Number((s[lo]! + (at - lo) * ((s[lo + 1] ?? s[lo]!) - s[lo]!)).toFixed(6)));
}
function metricsOf(rows: readonly Row[]) {
	const d = delays(rows);
	return {
		trips: rows.length,
		cancelled: rows.filter((r) => r.cancelled === '1').length,
		measured: d.length,
		onTime: d.filter((x) => x < 300).length,
		avgDelay: round(sum(d, (x) => x) / d.length),
		medianDelay: quantile(d, 0.5),
		p90Delay: quantile(d, 0.9),
		maxDelay: Math.max(...d),
	};
}

it('daily, hourly, trains, routes and days add up to the trips CSVs', () => {
	const m = metricsOf(trips);
	const sumDelay = sum(delays(trips), (x) => x);
	const expected = { trips: m.trips, cancelled: m.cancelled, measured: m.measured };
	const added = (rows: readonly { trips: number; cancelled: number; measured: number }[]) => ({
		trips: sum(rows, (r) => r.trips),
		cancelled: sum(rows, (r) => r.cancelled),
		measured: sum(rows, (r) => r.measured),
	});
	const daily = read<DailyFile>('daily.json').rows;
	expect(added(daily)).toEqual(expected);
	expect(sum(daily, (r) => r.sumDelay)).toBe(sumDelay);

	const hourly = readDir<HourlyFile>('hourly').flatMap((f) => f.rows);
	expect(added(hourly.map(([, , , trips, cancelled, measured]) => ({ trips, cancelled, measured })))).toEqual(expected);
	expect(sum(hourly, (r) => r[6])).toBe(m.onTime);
	expect(sum(hourly, (r) => r[7])).toBe(sumDelay);

	const days = readDir<DayFile>('days');
	expect(added(days.map((d) => d.all))).toEqual(expected);
	expect(sum(days, (d) => d.trips.length)).toBe(m.trips);

	expect(added(read<TrainsFile>('trains/index.json').trains)).toEqual(expected);
	expect(added(read<RoutesFile>('routes.json').routes)).toEqual(expected);
	expect(read<MetaFile>('meta.json')).toMatchObject({
		synthetic: true,
		trips: m.trips,
		stopObservations: sum(trips, (t) => Number(t.stops_observed)),
	});
});

it('histograms sum to measured, and their bins below 5 min to onTime', () => {
	const trains = readDir<TrainFile>('trains');
	const stations = readDir<StationFile>('stations');
	const o = read<OverviewFile>('overview.json');
	expect(trains.length).toBeGreaterThan(500);
	for (const { hist, measured, onTime } of [
		o.all,
		o.last7,
		o.last30,
		...trains.map((t) => ({ ...t.info, hist: t.hist })),
		...stations.map((s) => ({ ...s.info, hist: s.hist })),
	]) {
		expect(total(hist)).toBe(measured);
		expect(total(hist.slice(0, histBin(300)))).toBe(onTime);
	}
	for (const r of read<DailyFile>('daily.json').rows) expect(total(r.hist)).toBe(r.measured);
	for (const t of trains) {
		expect(t.runs).toHaveLength(t.info.trips);
		expect(sum(t.weekdays, (w) => w.measured)).toBe(t.info.measured);
	}
	for (const s of stations) {
		for (const part of [s.hours, s.weekdays, s.days]) {
			expect(sum<{ trips: number }>(part, (r) => r.trips)).toBe(s.info.trips);
			expect(sum<{ measured: number }>(part, (r) => r.measured)).toBe(s.info.measured);
		}
		for (const t of s.trains) expect(t.measured).toBeGreaterThanOrEqual(10);
	}
});

it('averages and quantiles match a second implementation', () => {
	const o = read<OverviewFile>('overview.json');
	expect(listDays(data, 'trips').at(-1)).toBe('2026-11-10');
	expect(o.all).toMatchObject(metricsOf(trips));
	expect(o.last30).toMatchObject(metricsOf(trips.filter((t) => t.run_date! > '2026-10-11')));
	for (const n of ['121', '4401', '18260']) {
		expect(read<TrainFile>(`trains/${n}.json`).info).toMatchObject(metricsOf(trips.filter((t) => t.train_number === n)));
	}
});

it('station statistics match a second implementation', () => {
	const cancelled = new Set(trips.filter((t) => t.cancelled === '1').map((t) => `${t.run_date} ${t.train_number}`));
	const { stations } = read<StationsFile>('stations/index.json');
	expect(sum(stations, (s) => s.trips)).toBe(stops.length);
	for (const code of ['94-2006', '94-31039', '94-73569']) {
		const here = stops
			.filter((s) => s.station_code === code)
			.map((s) => {
				const off = cancelled.has(`${s.run_date} ${s.train_number}`);
				return { cancelled: off ? '1' : '0', final_delay_s: off ? '' : s.seq === '1' ? s.dep_delay_s! : s.arr_delay_s! };
			});
		expect(stations.find((s) => s.code === code)).toMatchObject(metricsOf(here));
	}
});
