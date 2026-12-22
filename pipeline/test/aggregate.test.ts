import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
	addDays,
	emptyHist,
	HIST_EDGES_MIN,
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
import { beforeAll, describe, expect, it } from 'vitest';
import { aggregate, coverageWindow, type AggregateResult } from '../src/aggregate.ts';
import { put, putDay, putStations, tempDir, ticks } from './helpers.ts';

const NONE = { trips: 0, cancelled: 0, measured: 0, onTime: 0, avgDelay: null, medianDelay: null, p90Delay: null, maxDelay: null };
const hist = (counts: Record<number, number>) => Object.assign(emptyHist(), counts);

async function build(data: string, now?: Date) {
	const dir = tempDir();
	const out = join(dir, 'agg');
	const result = await aggregate({ data, out, parquet: join(dir, 'parquet'), ...(now && { now }) });
	return { out, parquet: join(dir, 'parquet'), result, read: <T>(file: string) => JSON.parse(readFileSync(join(out, file), 'utf8')) as T };
}

/** A minimal run of `train` from 94-1 to 94-2 with the given final delay. */
const simple = (date: string, train: number, delay: number) =>
	`${date},${train},1,Um,94-1,A,94-2,B,10:00,11:00,COMPLETED,0,${delay},0,${delay},0,,,2,2,${date}T09:00:00.000Z,${date}T11:00:00.000Z`;
const simpleStops = (date: string, train: number, delay: number) =>
	`${date},${train},1,94-1,,10:00,,0,\n${date},${train},2,94-2,11:00,,${delay},,`;

describe('a small hand-computed archive', () => {
	// Monday 5, Tuesday 6, no Wednesday 7, Thursday 8 January 2026; winter time, so Lisbon = UTC
	const data = tempDir();
	let read: Awaited<ReturnType<typeof build>>['read'];
	let result: AggregateResult;
	let out: string;

	beforeAll(async () => {
		putStations(data, ['94-1,"Alfa, Nova",41.5,-8.25,L1|L2', '94-2,Beta,40,-8,', '94-9,Nunca,39,-9,']);
		putDay(data, '2026-01-05', {
			trips: `
				2026-01-05,100,1,Rapido,94-1,Alfa,94-3,Gama,08:00,09:00,COMPLETED,0,299,60,400,0,,3501|3502,3,3,2026-01-05T07:30:00.000Z,2026-01-05T09:05:00.000Z
				2026-01-05,200,2,Lento,94-3,Gama,94-1,Alfa,23:50,00:30,COMPLETED,0,300,-30,310,1,2,,3,3,2026-01-05T23:20:00.000Z,2026-01-06T00:35:00.000Z
				2026-01-05,300,2,Lento,94-1,Alfa,94-2,Beta,08:15,08:45,CANCELLED,1,,500,500,0,,,2,1,2026-01-05T07:30:00.000Z,2026-01-05T08:30:00.000Z`,
			stops: `
				2026-01-05,100,1,94-1,,08:00,,60,3
				2026-01-05,100,2,94-2,08:30,08:31,120,130,
				2026-01-05,100,3,94-3,09:00,,299,,1
				2026-01-05,200,1,94-3,,23:50,,-30,
				2026-01-05,200,2,94-2,00:10,00:11,,200,
				2026-01-05,200,3,94-1,00:30,,300,,
				2026-01-05,300,1,94-1,,08:15,,500,
				2026-01-05,300,2,94-2,08:45,,,,`,
			// 60 ticks before the window do not count; 1080 of 1200 is exactly 90%
			network: `${ticks('2026-01-05T04:00:00Z', 60)}\n${ticks('2026-01-05T05:00:00Z', 1080)}`,
		});
		putDay(data, '2026-01-06', {
			trips: `
				2026-01-06,100,1,Rápido,94-1,Alfa,94-3,Gama Nova,08:05,09:05,COMPLETED,0,1801,0,1801,0,,,2,2,2026-01-06T07:30:00.000Z,2026-01-06T09:35:00.000Z
				2026-01-06,200,2,Lento,94-3,Gama Nova,94-1,Alfa,23:50,00:30,IN_TRANSIT,0,,10,50,0,,,3,2,2026-01-06T23:20:00.000Z,2026-01-07T00:12:00.000Z`,
			stops: `
				2026-01-06,100,1,94-1,,08:05,,0,
				2026-01-06,100,2,94-3,09:05,,1801,,
				2026-01-06,200,1,94-3,,23:50,,10,
				2026-01-06,200,2,94-2,00:10,00:11,50,,
				2026-01-06,200,3,94-1,00:30,,,,`,
			network: ticks('2026-01-06T05:00:00Z', 1079),
		});
		putDay(data, '2026-01-08', {
			trips: '2026-01-08,100,1,Rápido,94-1,Alfa,94-3,Gama Nova,,,COMPLETED,0,-400,,,0,,,0,0,2026-01-08T07:30:00.000Z,2026-01-08T09:00:00.000Z',
			stops: '',
		});
		({ read, result, out } = await build(data, new Date('2026-01-09T06:00:00Z')));
	});

	it('meta: coverage, missing day, latest service names', () => {
		expect(read<MetaFile>('meta.json')).toEqual({
			generatedAt: '2026-01-09T06:00:00.000Z',
			synthetic: false,
			firstDate: '2026-01-05',
			lastDate: '2026-01-08',
			trips: 6,
			stopObservations: 11,
			services: [
				{ code: '1', name: 'Rápido', trips: 3 },
				{ code: '2', name: 'Lento', trips: 3 },
			],
			days: [
				{ date: '2026-01-05', status: 'ok', trips: 3, minutes: 1140 },
				{ date: '2026-01-06', status: 'partial', trips: 2, minutes: 1079 },
				{ date: '2026-01-07', status: 'missing', trips: 0, minutes: 0 },
				{ date: '2026-01-08', status: 'partial', trips: 1, minutes: 0 },
			],
		});
	});

	it('overview: every metric', () => {
		// delays -400, 299, 300, 1801: median 299.5, p90 = 300 + 0.7 × 1501
		const all = {
			trips: 6,
			cancelled: 1,
			measured: 4,
			onTime: 2,
			avgDelay: 500,
			medianDelay: 300,
			p90Delay: 1351,
			maxDelay: 1801,
			hist: hist({ 0: 1, 5: 1, 6: 1, 11: 1 }),
		};
		const rapido = { trainNumber: 100, serviceCode: '1', serviceName: 'Rápido', originName: 'Alfa, Nova', destinationName: 'Gama Nova' };
		const lento = { trainNumber: 200, serviceCode: '2', serviceName: 'Lento', originName: 'Gama Nova', destinationName: 'Alfa, Nova' };
		expect(read<OverviewFile>('overview.json')).toEqual({
			all,
			last7: all,
			last30: all,
			prev7: null,
			prev30: null,
			worstTrains: [],
			worstStations: [],
			worstRuns: [
				{ date: '2026-01-06', ...rapido, delay: 1801 },
				{ date: '2026-01-05', ...lento, delay: 300 },
				{ date: '2026-01-05', ...rapido, delay: 299 },
				{ date: '2026-01-08', ...rapido, delay: -400 },
			],
		});
	});

	it('daily and hourly', () => {
		expect(read<DailyFile>('daily.json').rows).toEqual([
			{ date: '2026-01-05', service: '1', trips: 1, cancelled: 0, measured: 1, sumDelay: 299, maxDelay: 299, hist: hist({ 5: 1 }) },
			{ date: '2026-01-05', service: '2', trips: 2, cancelled: 1, measured: 1, sumDelay: 300, maxDelay: 300, hist: hist({ 6: 1 }) },
			{ date: '2026-01-06', service: '1', trips: 1, cancelled: 0, measured: 1, sumDelay: 1801, maxDelay: 1801, hist: hist({ 11: 1 }) },
			{ date: '2026-01-06', service: '2', trips: 1, cancelled: 0, measured: 0, sumDelay: 0, maxDelay: null, hist: hist({}) },
			{ date: '2026-01-08', service: '1', trips: 1, cancelled: 0, measured: 1, sumDelay: -400, maxDelay: -400, hist: hist({ 0: 1 }) },
		]);
		expect(readdirSync(join(out, 'hourly'))).toEqual(['2026-01.json']);
		expect(read<HourlyFile>('hourly/2026-01.json')).toEqual({
			month: '2026-01',
			rows: [
				['2026-01-05', '1', 8, 1, 0, 1, 1, 299],
				['2026-01-05', '2', 8, 1, 1, 0, 0, 0],
				['2026-01-05', '2', 23, 1, 0, 1, 0, 300],
				['2026-01-06', '1', 8, 1, 0, 1, 0, 1801],
				['2026-01-06', '2', 23, 1, 0, 0, 0, 0],
			],
		});
		expect(result.warnings.join('\n')).toContain('1 trip(s) without a scheduled departure');
	});

	it('trains: latest schedule, statistics over all runs', () => {
		const { trains } = read<TrainsFile>('trains/index.json');
		expect(trains.map((t) => t.trainNumber)).toEqual([100, 200, 300]);
		const t = read<TrainFile>('trains/100.json');
		expect(t.info).toEqual(trains[0]);
		expect(t.info).toEqual({
			trainNumber: 100,
			serviceCode: '1',
			serviceName: 'Rápido',
			originCode: '94-1',
			originName: 'Alfa, Nova',
			destinationCode: '94-3',
			destinationName: 'Gama Nova',
			departure: '08:05',
			arrival: '09:05',
			lastDate: '2026-01-08',
			trips: 3,
			cancelled: 0,
			measured: 3,
			onTime: 2,
			avgDelay: 567,
			medianDelay: 299,
			p90Delay: 1501,
			maxDelay: 1801,
		});
		expect(t.hist).toEqual(hist({ 0: 1, 5: 1, 11: 1 }));
		expect(t.runs).toEqual([
			{ date: '2026-01-08', status: 'COMPLETED', delay: -400, maxDelay: null },
			{ date: '2026-01-06', status: 'COMPLETED', delay: 1801, maxDelay: 1801 },
			{ date: '2026-01-05', status: 'COMPLETED', delay: 299, maxDelay: 400 },
		]);
		expect(t.stops).toEqual([
			{ code: '94-1', name: 'Alfa, Nova', arrival: null, departure: '08:05', measured: 2, avgDelay: 30, medianDelay: 30, p90Delay: 54 },
			{ code: '94-3', name: 'Gama Nova', arrival: '09:05', departure: null, measured: 2, avgDelay: 1050, medianDelay: 1050, p90Delay: 1651 },
		]);
		expect(t.weekdays).toHaveLength(7);
		expect(t.weekdays[0]).toEqual({ trips: 1, cancelled: 0, measured: 1, onTime: 1, avgDelay: 299, medianDelay: 299, p90Delay: 299, maxDelay: 299 });
		expect(t.weekdays[2]).toEqual(NONE);

		const cancelled = read<TrainFile>('trains/300.json');
		expect(cancelled.info).toMatchObject({ ...NONE, trips: 1, cancelled: 1 });
		expect(cancelled.hist).toEqual(hist({}));
		expect(cancelled.runs).toEqual([{ date: '2026-01-05', status: 'CANCELLED', delay: null, maxDelay: 500 }]);
	});

	it('stations: arrival delay, departure at the origin, nothing from cancelled or unfinished trains', () => {
		const { stations } = read<StationsFile>('stations/index.json');
		expect(stations.map((s) => [s.code, s.name, s.lat])).toEqual([
			['94-1', 'Alfa, Nova', 41.5],
			['94-2', 'Beta', 40],
			['94-3', 'Gama Nova', null],
		]);
		expect(stations[0]).toMatchObject({ trips: 5, cancelled: 1, measured: 3, onTime: 2, avgDelay: 120, medianDelay: 60, maxDelay: 300 });

		const s = read<StationFile>('stations/94-2.json');
		expect(s.info).toEqual({
			code: '94-2',
			name: 'Beta',
			lat: 40,
			lon: -8,
			trips: 4,
			cancelled: 1,
			measured: 1,
			onTime: 1,
			avgDelay: 120,
			medianDelay: 120,
			p90Delay: 120,
			maxDelay: 120,
		});
		expect(s.hist).toEqual(hist({ 3: 1 }));
		expect(s.hours).toHaveLength(24);
		expect(s.hours[8]).toEqual({ trips: 2, cancelled: 1, measured: 1, onTime: 1, avgDelay: 120, medianDelay: 120, p90Delay: 120, maxDelay: 120 });
		expect(s.hours[0]).toMatchObject({ trips: 2, cancelled: 0, measured: 0, avgDelay: null });
		expect(s.hours[9]).toEqual(NONE);
		expect(s.weekdays.map((w) => w.trips)).toEqual([3, 1, 0, 0, 0, 0, 0]);
		expect(s.days).toEqual([
			{ date: '2026-01-05', trips: 3, cancelled: 1, measured: 1, onTime: 1, avgDelay: 120 },
			{ date: '2026-01-06', trips: 1, cancelled: 0, measured: 0, onTime: 0, avgDelay: null },
		]);
		expect(s.trains).toEqual([]); // below MIN_SAMPLE
	});

	it('routes', () => {
		const { routes } = read<RoutesFile>('routes.json');
		expect(routes.map((r) => [r.originCode, r.destinationCode, r.serviceCode, r.trips, r.measured, r.trains])).toEqual([
			['94-1', '94-3', '1', 3, 3, 1],
			['94-3', '94-1', '2', 2, 1, 1],
			['94-1', '94-2', '2', 1, 0, 1],
		]);
		expect(routes[2]).toEqual({
			originCode: '94-1',
			originName: 'Alfa, Nova',
			destinationCode: '94-2',
			destinationName: 'Beta',
			serviceCode: '2',
			serviceName: 'Lento',
			...NONE,
			trips: 1,
			cancelled: 1,
			trains: 1,
		});
	});

	it('days: one file per calendar date', () => {
		expect(readdirSync(join(out, 'days'))).toEqual(['2026-01-05.json', '2026-01-06.json', '2026-01-07.json', '2026-01-08.json']);
		const d = read<DayFile>('days/2026-01-05.json');
		expect(d.coverage.status).toBe('ok');
		expect(d.all).toMatchObject({ trips: 3, cancelled: 1, measured: 2, onTime: 1, avgDelay: 300, medianDelay: 300, p90Delay: 300, maxDelay: 300 });
		expect(d.trips[1]).toEqual({
			trainNumber: 200,
			serviceCode: '2',
			serviceName: 'Lento',
			originName: 'Gama Nova',
			destinationName: 'Alfa, Nova',
			departure: '23:50',
			arrival: '00:30',
			status: 'COMPLETED',
			delay: 300,
			maxDelay: 310,
		});
		expect(d.network).toHaveLength(1140 / 5);
		expect(d.network[1]).toEqual({ ts: '2026-01-05T04:05:00.000Z', running: 5, medianDelay: null, delayed5: 0 });
		expect(read<DayFile>('days/2026-01-07.json')).toEqual({
			date: '2026-01-07',
			coverage: { date: '2026-01-07', status: 'missing', trips: 0, minutes: 0 },
			all: { ...NONE, hist: hist({}) },
			trips: [],
			network: [],
		});
	});
});

it('shows minutes without the live feed as holes, but counts them as collected', async () => {
	const data = tempDir();
	const date = '2026-01-05';
	const blank = ticks('2026-01-05T05:00:00Z', 1200)
		.split('\n')
		.map((l, i) => (i < 600 ? l : `${l.split(',')[0]},,3,,,,,`));
	putDay(data, date, { trips: simple(date, 1, 0), stops: simpleStops(date, 1, 0), network: blank.join('\n') });
	const d = (await build(data)).read<DayFile>(`days/${date}.json`);
	expect(d.coverage).toMatchObject({ status: 'ok', minutes: 1200 });
	expect(d.network).toHaveLength(600 / 5);
	expect(d.network.at(-1)!.ts).toBe('2026-01-05T14:55:00.000Z');
});

it('bins delays exactly like histBin', async () => {
	const data = tempDir();
	const delays = HIST_EDGES_MIN.flatMap((m) => [m * 60 - 1, m * 60, m * 60 + 1]);
	putDay(data, '2026-01-05', { trips: delays.map((d, i) => simple('2026-01-05', i + 1, d)).join('\n'), stops: '' });
	const expected = emptyHist();
	for (const d of delays) expected[histBin(d)]!++;
	expect((await build(data)).read<DailyFile>('daily.json').rows[0]!.hist).toEqual(expected);
});

describe('coverage window', () => {
	const window = (date: string) => {
		const { from, to } = coverageWindow(date);
		return [from, to].map((ms) => new Date(ms).toISOString().slice(5, 16));
	};

	it('is 05:00 to 01:00 in Lisbon on both sides of a clock change', () => {
		expect(window('2026-01-05')).toEqual(['01-05T05:00', '01-06T01:00']);
		expect(window('2026-07-01')).toEqual(['07-01T04:00', '07-02T00:00']);
		// 29 March: 01:00 becomes 02:00, so the window of the 28th ends at the skip
		expect(window('2026-03-28')).toEqual(['03-28T05:00', '03-29T01:00']);
		expect(window('2026-03-29')).toEqual(['03-29T04:00', '03-30T00:00']);
		// 25 October: 01:00 happens twice, the window of the 24th ends at the first
		expect(window('2026-10-24')).toEqual(['10-24T04:00', '10-25T00:00']);
		expect(window('2026-10-25')).toEqual(['10-25T05:00', '10-26T01:00']);
	});

	it('decides between ok and partial', async () => {
		const status = async (date: string, from: string) => {
			const data = tempDir();
			putDay(data, date, { trips: simple(date, 1, 0), stops: simpleStops(date, 1, 0), network: ticks(from, 1080) });
			return (await build(data)).read<MetaFile>('meta.json').days[0]!.status;
		};
		expect(await status('2026-03-28', '2026-03-28T05:00:00Z')).toBe('ok');
		expect(await status('2026-03-28', '2026-03-28T04:00:00Z')).toBe('partial');
		expect(await status('2026-03-29', '2026-03-29T04:00:00Z')).toBe('ok');
		expect(await status('2026-03-29', '2026-03-29T07:00:00Z')).toBe('partial');
	});

	it('is partial when it is not known how the trains ended', async () => {
		const data = tempDir();
		const date = '2026-01-05';
		const trips = simple(date, 1, 0).replace('COMPLETED', 'IN_TRANSIT');
		expect(trips).toContain('IN_TRANSIT');
		putDay(data, date, { trips, stops: simpleStops(date, 1, 0), network: ticks('2026-01-05T05:00:00Z', 1200) });
		expect((await build(data)).read<MetaFile>('meta.json').days[0]!.status).toBe('partial');
	});
});

describe('windows and rankings', () => {
	const first = '2026-01-01';
	const archive = (length: number, missing: number[] = [], delay = (_day: number) => 60) => {
		const data = tempDir();
		for (let i = 0; i < length; i++) {
			const date = addDays(first, i);
			if (!missing.includes(i)) putDay(data, date, { trips: simple(date, 1, delay(i)), stops: simpleStops(date, 1, delay(i)) });
		}
		return data;
	};
	const overview = async (data: string) => (await build(data)).read<OverviewFile>('overview.json');

	it('prev7 is null until the archive covers it', async () => {
		expect((await overview(archive(13))).prev7).toBeNull();
		const o = await overview(archive(14, [], (i) => (i < 7 ? 600 : 60)));
		expect(o.last7).toMatchObject({ trips: 7, avgDelay: 60 });
		expect(o.prev7).toMatchObject({ trips: 7, avgDelay: 600 });
		expect(o.prev30).toBeNull();
	});

	it('prev7 is null when one of its days is missing, not when a later day is', async () => {
		expect((await overview(archive(14, [3]))).prev7).toBeNull();
		const o = await overview(archive(14, [9]));
		expect(o.prev7?.trips).toBe(7);
		expect(o.last7.trips).toBe(6);
	});

	it('prev30 covers the 30 days before the last 30', async () => {
		const o = await overview(archive(61, [], (i) => (i === 0 ? 9000 : i < 31 ? 600 : 60)));
		expect(o.prev30).toMatchObject({ trips: 30, maxDelay: 600, avgDelay: 600 });
		expect(o.last30).toMatchObject({ trips: 30, maxDelay: 60 });
		expect(o.all.trips).toBe(61);
		// rankings look at the last 30 days only
		expect(o.worstTrains).toHaveLength(1);
		expect(o.worstTrains[0]).toMatchObject({ trainNumber: 1, trips: 30, avgDelay: 60, lastDate: '2026-03-02' });
	});

	it('rankings need MIN_SAMPLE and go from worst to best', async () => {
		const data = tempDir();
		for (let i = 0; i < 10; i++) {
			const date = addDays(first, i);
			const runs: [number, number][] = [[1, 60], [2, 900], [3, 300]];
			if (i < 9) runs.push([4, 5000]);
			putDay(data, date, {
				trips: runs.map(([n, d]) => simple(date, n, d)).join('\n'),
				stops: runs.map(([n, d]) => simpleStops(date, n, d)).join('\n'),
			});
		}
		const { read } = await build(data);
		const o = read<OverviewFile>('overview.json');
		expect(o.worstTrains.map((t) => t.trainNumber)).toEqual([2, 3, 1]);
		expect(o.worstStations.map((s) => s.code)).toEqual(['94-2', '94-1']);
		expect(o.worstRuns).toHaveLength(39);
		const common = { serviceName: 'Um', originName: 'A', destinationName: 'B', time: '11:00', measured: 10 };
		expect(read<StationFile>('stations/94-2.json').trains).toEqual([
			{ trainNumber: 2, ...common, onTime: 0, avgDelay: 900 },
			{ trainNumber: 3, ...common, onTime: 0, avgDelay: 300 },
			{ trainNumber: 1, ...common, onTime: 10, avgDelay: 60 },
		]);
	});
});

it('keeps rows in order when a query result spans many row groups', async () => {
	// streamed results lose their ORDER BY under preserve_insertion_order = false, but only at this size
	const data = tempDir();
	const [length, perDay] = [200, 1500];
	for (let i = 0; i < length; i++) {
		const date = addDays('2026-01-01', i);
		putDay(data, date, { trips: Array.from({ length: perDay }, (_, n) => simple(date, n + 1, i)).join('\n'), stops: '' });
	}
	const { read } = await build(data);
	for (let i = 0; i < length; i++) {
		const { trips } = read<DayFile>(`days/${addDays('2026-01-01', i)}.json`);
		expect(trips.map((t) => t.trainNumber)).toEqual(Array.from({ length: perDay }, (_, n) => n + 1));
	}
	expect(read<TrainFile>('trains/700.json').runs.map((r) => r.delay)).toEqual(Array.from({ length }, (_, i) => length - 1 - i));
}, 60_000);

describe('statuses, hours and names', () => {
	it('counts an UNTRACKED trip as a trip, neither cancelled nor measured', async () => {
		const data = tempDir();
		const d = '2026-01-05';
		putDay(data, d, {
			trips: `${simple(d, 1, 60)}
				${d},2,1,Um,94-1,A,94-2,B,10:30,11:30,UNTRACKED,0,,,,0,,,2,0,${d}T09:00:00.000Z,${d}T09:00:00.000Z`,
			stops: `${simpleStops(d, 1, 60)}\n${d},2,1,94-1,,10:30,,,\n${d},2,2,94-2,11:30,,,,`,
		});
		const { read } = await build(data);
		expect(read<OverviewFile>('overview.json').all).toMatchObject({ trips: 2, cancelled: 0, measured: 1, avgDelay: 60 });
		expect(read<TrainFile>('trains/2.json')).toMatchObject({
			info: { trips: 1, cancelled: 0, measured: 0, onTime: 0, avgDelay: null },
			runs: [{ date: d, status: 'UNTRACKED', delay: null, maxDelay: null }],
		});
		expect(read<StationFile>('stations/94-2.json').info).toMatchObject({ trips: 2, cancelled: 0, measured: 1 });
	});

	it('puts a departure after midnight in hour 0 of its run date', async () => {
		const data = tempDir();
		const d = '2026-01-05';
		putDay(data, d, { trips: simple(d, 1, 60).replace('10:00,11:00', '00:10,01:05'), stops: '' });
		expect((await build(data)).read<HourlyFile>('hourly/2026-01.json').rows).toEqual([[d, '1', 0, 1, 0, 1, 1, 60]]);
	});

	it('names a code the same way every time when one day has two names', async () => {
		const data = tempDir();
		const d = '2026-01-05';
		// more than one thread's worth of rows
		const trips = Array.from({ length: 5000 }, (_, i) => simple(d, i + 1, 0).replace(',Um,', i % 2 ? ',Um,' : ',Dois,').replace(',A,', i % 2 ? ',A,' : ',Z,'));
		putDay(data, d, { trips: trips.join('\n'), stops: '' });
		const [route] = (await build(data)).read<RoutesFile>('routes.json').routes;
		expect(route).toMatchObject({ serviceName: 'Um', originName: 'Z', trips: 5000 });
	});

	it('writes a file for a month without data', async () => {
		const data = tempDir();
		for (const d of ['2026-01-31', '2026-03-01']) putDay(data, d, { trips: simple(d, 1, 60), stops: '' });
		const { read } = await build(data);
		expect(read('hourly/2026-02.json')).toEqual({ month: '2026-02', rows: [] });
	});
});

describe('odd input', () => {
	it('writes valid files for an empty archive', async () => {
		const { read, result, out, parquet } = await build(join(tempDir(), 'does-not-exist'));
		const metrics = { ...NONE, hist: emptyHist() };
		expect(read<MetaFile>('meta.json')).toMatchObject({
			synthetic: false,
			firstDate: null,
			lastDate: null,
			trips: 0,
			stopObservations: 0,
			services: [],
			days: [],
		});
		expect(read<OverviewFile>('overview.json')).toEqual({
			all: metrics,
			last7: metrics,
			last30: metrics,
			prev7: null,
			prev30: null,
			worstTrains: [],
			worstStations: [],
			worstRuns: [],
		});
		expect(read('daily.json')).toEqual({ rows: [] });
		expect(read('routes.json')).toEqual({ routes: [] });
		expect(read('trains/index.json')).toEqual({ trains: [] });
		expect(read('stations/index.json')).toEqual({ stations: [] });
		expect(result).toMatchObject({ files: 6, warnings: [] });
		expect(readdirSync(join(out, 'hourly'))).toEqual([]);
		expect(statSync(join(parquet, 'trips.parquet')).size).toBeGreaterThan(0);
		expect(statSync(join(parquet, 'stops.parquet')).size).toBeGreaterThan(0);
	});

	it('marks synthetic data', async () => {
		const data = tempDir();
		put(join(data, 'SYNTHETIC'), 'x');
		expect((await build(data)).read<MetaFile>('meta.json').synthetic).toBe(true);
	});

	it('removes stale output, and only its own', async () => {
		const dir = tempDir();
		put(join(dir, 'agg/trains/999.json'), '{}');
		put(join(dir, 'agg/notes.txt'), 'mine');
		await aggregate({ data: tempDir(), out: join(dir, 'agg'), parquet: join(dir, 'p') });
		expect(existsSync(join(dir, 'agg/trains/999.json'))).toBe(false);
		expect(existsSync(join(dir, 'agg/notes.txt'))).toBe(true);
		expect(existsSync(join(dir, 'agg/.next'))).toBe(false);
	});

	it('never turns a hostile station code into a path', async () => {
		const data = tempDir();
		const d = '2026-01-05';
		const codes = ['../../evil', 'index', 'a b', 'x'.repeat(33), '94-1'];
		putDay(data, d, {
			trips: simple(d, 1, 0),
			stops: codes.map((c, i) => `${d},1,${i + 1},${c},10:0${i},10:0${i},1,1,`).join('\n'),
		});
		const { out, result, read } = await build(data);
		expect(readdirSync(join(out, 'stations')).sort()).toEqual(['94-1.json', 'index.json']);
		expect(read<StationsFile>('stations/index.json').stations).toHaveLength(1);
		expect(result.warnings.filter((w) => w.includes('unusable as a file name'))).toHaveLength(4);
	});

	it('leaves out stops without a trip, with a warning', async () => {
		const data = tempDir();
		const d = '2026-01-05';
		putDay(data, d, { trips: simple(d, 1, 0), stops: `${simpleStops(d, 1, 0)}\n${simpleStops(d, 2, 999)}` });
		const { result, read } = await build(data);
		expect(read<StationsFile>('stations/index.json').stations.map((s) => s.trips)).toEqual([1, 1]);
		expect(result.warnings.join()).toContain('2 stop(s) without a matching trip');
	});

	it('refuses duplicates and rows of another date, keeping the previous output', async () => {
		const dir = tempDir();
		const out = join(dir, 'agg');
		put(join(out, 'meta.json'), 'old');
		const attempt = (trips: string) => {
			const data = tempDir();
			putDay(data, '2026-01-05', { trips, stops: '' });
			return aggregate({ data, out, parquet: join(dir, 'p') });
		};
		await expect(attempt(`${simple('2026-01-05', 1, 0)}\n${simple('2026-01-05', 1, 5)}`)).rejects.toThrow('train 1 appears twice on 2026-01-05');
		await expect(attempt(simple('2026-01-06', 1, 0))).rejects.toThrow('of another date');
		await expect(attempt('2026-01-05,1,truncated')).rejects.toThrow();
		expect(readFileSync(join(out, 'meta.json'), 'utf8')).toBe('old');
	});
});
