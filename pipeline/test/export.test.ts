import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { addDays, fromCsv, TRIP_COLUMNS, type NetworkMinute, type StationRecord, type TripRecord } from '@cp/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dayFile } from '../src/archive.ts';
import { chooseDates, ExportClient, exportDays, gzip, mergeStations, thinDay } from '../src/export.ts';
import { put, putDay, tempDir } from './helpers.ts';

const TOKEN = 'test-token-for-the-local-stub';
/** Thursday morning; yesterday is Wednesday 2026-01-14. */
const NOW = new Date('2026-01-15T05:30:00Z');
const YESTERDAY = '2026-01-14';

const trip = (runDate: string, trainNumber: number, over: Partial<TripRecord> = {}): TripRecord => ({
	runDate,
	trainNumber,
	serviceCode: '1',
	serviceName: 'Regional, lento',
	originCode: '94-1',
	originName: 'São João',
	destinationCode: '94-2',
	destinationName: 'Beta',
	status: 'COMPLETED',
	delay: 90,
	maxDelay: 120,
	hasDisruptions: false,
	occupancy: null,
	units: ['3501', '3502'],
	stops: [
		{ code: '94-1', arr: null, dep: '10:00', arrDelay: null, depDelay: 30, platform: '2' },
		{ code: '94-2', arr: '11:00', dep: null, arrDelay: 90, depDelay: null, platform: null },
	],
	firstSeen: `${runDate}T09:00:00.000Z`,
	lastSeen: `${runDate}T11:05:00.000Z`,
	...over,
});
const minute = (ts: string): NetworkMinute => ({ ts, running: 3, cancelled: 0, avgDelay: 60, medianDelay: 50, p90Delay: 90, maxDelay: 120, delayed5: 0 });
const station = (code: string, name: string): StationRecord => ({ code, name, lat: 41.5, lon: -8.25, railways: ['L1', 'L2'] });

/** What the stub serves; tests change it. */
let trips: Record<string, TripRecord[]>;
let minutes: Record<string, NetworkMinute[]>;
let stations: StationRecord[];
/** Answers instead of the normal handler when it returns true. */
let intercept: (req: IncomingMessage, res: ServerResponse) => boolean;
let requests: string[];
let server: Server;
let base: string;

beforeAll(async () => {
	server = createServer((req, res) => {
		requests.push(req.url!);
		if (intercept(req, res)) return;
		const json = (status: number, body: unknown) => {
			res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
		};
		if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: 'unauthorized' });
		const url = new URL(req.url!, base);
		const date = url.searchParams.get('date') ?? '';
		if (url.pathname === '/export/trips') {
			const after = Number(url.searchParams.get('after') ?? -1);
			const rest = (trips[date] ?? []).filter((t) => t.trainNumber > after);
			const page = rest.slice(0, 2);
			return json(200, { date, trips: page, next: rest.length > 2 ? page.at(-1)!.trainNumber : null });
		}
		if (url.pathname === '/export/network') return json(200, { date, minutes: minutes[date] ?? [] });
		if (url.pathname === '/export/stations') return json(200, { stations });
		json(404, { error: 'not found' });
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
	server.closeAllConnections();
	server.close();
});
beforeEach(() => {
	requests = [];
	intercept = () => false;
	stations = [station('94-2', 'Beta'), station('94-1', 'Alfa')];
	trips = { '2026-01-13': [1, 2, 3, 4, 5].map((n) => trip('2026-01-13', n)), [YESTERDAY]: [1, 2, 3].map((n) => trip(YESTERDAY, n)) };
	minutes = {
		'2026-01-13': [minute('2026-01-13T10:00:00.000Z')],
		[YESTERDAY]: [minute('2026-01-15T03:59:00.000Z'), minute('2026-01-14T04:00:00.000Z')],
	};
});

async function run(data: string, { token = TOKEN, dates = ['2026-01-13', YESTERDAY] } = {}) {
	const lines: string[] = [];
	const log = (l: string) => void lines.push(l);
	const problems = await exportDays({ client: new ExportClient(base, token, log, 1), data, dates, now: NOW, log });
	return { problems, output: lines.join('\n') };
}
const text = (path: string) => (path.endsWith('.gz') ? gunzipSync(readFileSync(path)).toString('utf8') : readFileSync(path, 'utf8'));
const snapshot = (dir: string) =>
	Object.fromEntries(
		readdirSync(dir, { recursive: true, withFileTypes: true })
			.filter((e) => e.isFile())
			.map((e) => join(e.parentPath, e.name))
			.sort()
			.map((p) => [p.slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(p).toString('base64')]),
	);

describe('export', () => {
	it('writes all files of both days, following the pages', async () => {
		const data = tempDir();
		const { problems } = await run(data);
		expect(problems).toEqual([]);
		expect(requests.filter((r) => r.startsWith('/export/trips?date=2026-01-13'))).toEqual([
			'/export/trips?date=2026-01-13',
			'/export/trips?date=2026-01-13&after=2',
			'/export/trips?date=2026-01-13&after=4',
		]);
		expect(Object.keys(snapshot(data))).toEqual([
			'network/2026/2026-01-13.csv.gz',
			'network/2026/2026-01-14.csv.gz',
			'stations.csv',
			'stops/2026/2026-01-13.csv.gz',
			'stops/2026/2026-01-14.csv.gz',
			'trips/2026/2026-01-13.csv',
			'trips/2026/2026-01-14.csv',
		]);
		const csv = text(dayFile(data, 'trips', '2026-01-13'));
		expect(csv.split('\n').slice(0, 2)).toEqual([
			TRIP_COLUMNS.join(','),
			'2026-01-13,1,1,"Regional, lento",94-1,São João,94-2,Beta,10:00,11:00,COMPLETED,0,90,30,120,0,,3501|3502,2,2,2026-01-13T09:00:00.000Z,2026-01-13T11:05:00.000Z',
		]);
		expect(csv).not.toContain('\r');
		expect(fromCsv(csv).map((r) => r.train_number)).toEqual(['1', '2', '3', '4', '5']);
		expect(text(dayFile(data, 'stops', YESTERDAY)).split('\n')[2]).toBe('2026-01-14,1,2,94-2,11:00,,90,,');
		// sorted, although the stub sends them out of order
		expect(fromCsv(text(dayFile(data, 'network', YESTERDAY))).map((r) => r.ts)).toEqual(['2026-01-14T04:00:00.000Z', '2026-01-15T03:59:00.000Z']);
		expect(text(join(data, 'stations.csv'))).toBe('code,name,lat,lon,railways\n94-1,Alfa,41.5,-8.25,L1|L2\n94-2,Beta,41.5,-8.25,L1|L2\n');
	});

	it('is byte-identical on a second run and in another place', async () => {
		const [a, b] = [tempDir(), tempDir()];
		await run(a);
		const first = snapshot(a);
		await run(a);
		await run(b);
		expect(snapshot(a)).toEqual(first);
		expect(snapshot(b)).toEqual(first);
	});

	it('does not rewrite a gzip with the same content made by another zlib', async () => {
		const data = tempDir();
		await run(data);
		const path = dayFile(data, 'stops', YESTERDAY);
		put(path, text(path)); // default level, different header
		const before = readFileSync(path);
		expect((await run(data)).problems).toEqual([]);
		expect(readFileSync(path).equals(before)).toBe(true);
	});

	it('picks up late finishers', async () => {
		const data = tempDir();
		trips['2026-01-13']![0] = trip('2026-01-13', 1, { status: 'IN_TRANSIT', stops: [] });
		await run(data);
		trips['2026-01-13']![0] = trip('2026-01-13', 1);
		expect((await run(data)).problems).toEqual([]);
		expect(fromCsv(text(dayFile(data, 'trips', '2026-01-13')))[0]!.final_delay_s).toBe('90');
	});

	it('keeps the separator out of unit names', async () => {
		const data = tempDir();
		trips[YESTERDAY] = [trip(YESTERDAY, 1, { units: ['35|01', '3502'] })];
		expect((await run(data)).problems).toEqual([]);
		expect(fromCsv(text(dayFile(data, 'trips', YESTERDAY)))[0]!.units).toBe('35/01|3502');
	});

	it('retries 5xx and broken connections', async () => {
		let failures = 0;
		intercept = (_req, res) => {
			if (failures >= 3) return false;
			if (failures++ === 1) res.destroy();
			else res.writeHead(503).end();
			return true;
		};
		const data = tempDir();
		expect((await run(data)).problems).toEqual([]);
		expect(requests.slice(0, 4)).toEqual(Array(4).fill('/export/trips?date=2026-01-13'));
	});

	it('gives up on one day after five attempts but exports the other', async () => {
		intercept = (req, res) => {
			if (!req.url!.includes('date=2026-01-13')) return false;
			res.writeHead(500).end();
			return true;
		};
		const data = tempDir();
		const { problems } = await run(data);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain('HTTP 500, gave up after 5 attempts');
		expect(requests.filter((r) => r.includes('2026-01-13'))).toHaveLength(5);
		expect(existsSync(dayFile(data, 'trips', '2026-01-13'))).toBe(false);
		expect(existsSync(dayFile(data, 'trips', YESTERDAY))).toBe(true);
	});

	it('stops at a 401, without retries and without printing the token', async () => {
		const data = tempDir();
		const { problems, output } = await run(data, { token: 'wrong-token-value' });
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain('HTTP 401');
		expect(requests).toHaveLength(1);
		expect(output).not.toContain('wrong-token-value');
		expect(snapshot(data)).toEqual({});
	});

	it('rejects settings that would leak the token', () => {
		const make = (url: string, token: string) => () => new ExportClient(url, token, () => {});
		expect(make('http://example.com', TOKEN)).toThrow('https');
		expect(make('', TOKEN)).toThrow('EXPORT_BASE_URL');
		expect(make(base, '')).toThrow('EXPORT_TOKEN');
		expect(make(base, 'two\nlines')).toThrow(/^(?!.*lines).*EXPORT_TOKEN/s);
	});

	it('does not follow redirects', async () => {
		intercept = (req, res) => {
			if (req.url!.startsWith('/elsewhere')) return false;
			res.writeHead(302, { location: '/elsewhere' }).end();
			return true;
		};
		expect((await run(tempDir(), { dates: [YESTERDAY] })).problems).toHaveLength(2);
		expect(requests).not.toContain('/elsewhere');
	});

	it.each<[string, () => void]>([
		['a wrong type', () => (trips[YESTERDAY]![1] = { ...trip(YESTERDAY, 2), delay: '90' as unknown as number })],
		['a missing field', () => (trips[YESTERDAY]![1] = { ...trip(YESTERDAY, 2), stops: undefined as unknown as [] })],
		['another date', () => (trips[YESTERDAY]![1] = trip('2026-01-12', 2))],
		['unsorted trips', () => trips[YESTERDAY]!.splice(0, 2, trip(YESTERDAY, 2), trip(YESTERDAY, 1))],
		['minutes of another day', () => (minutes[YESTERDAY] = [minute('2026-01-15T04:00:00.000Z')])],
	])('writes nothing for a day with %s', async (_what, spoil) => {
		spoil();
		const data = tempDir();
		const { problems } = await run(data);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain(YESTERDAY);
		expect(existsSync(dayFile(data, 'trips', YESTERDAY))).toBe(false);
		expect(existsSync(dayFile(data, 'trips', '2026-01-13'))).toBe(true);
	});

	it('fails on an HTML answer, the site fallback of a missing route', async () => {
		intercept = (_req, res) => {
			res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>');
			return true;
		};
		expect((await run(tempDir())).problems[0]).toContain('not JSON');
	});

	it('refuses to write real days into synthetic data', async () => {
		const data = tempDir();
		put(join(data, 'SYNTHETIC'), 'x');
		await expect(run(data)).rejects.toThrow('synthetic');
	});
});

describe('fewer trips than archived', () => {
	const many = (n: number) => Array.from({ length: n }, (_, i) => trip('2026-01-13', i + 1));

	it('keeps the archived day and fails', async () => {
		const data = tempDir();
		trips['2026-01-13'] = many(40);
		await run(data);
		const before = snapshot(data);
		trips['2026-01-13'] = many(37);
		const { problems } = await run(data);
		expect(problems[0]).toContain('37 trips rows, the archive 40');
		expect(snapshot(data)).toEqual(before);
		// pruned upstream
		trips['2026-01-13'] = [];
		expect((await run(data)).problems[0]).toContain('0 trips rows, the archive 40');
		expect(snapshot(data)).toEqual(before);
	});

	it('accepts a marginal drop, with a warning', async () => {
		const data = tempDir();
		trips['2026-01-13'] = many(40);
		await run(data);
		trips['2026-01-13'] = many(39);
		const { problems, output } = await run(data);
		expect(problems).toEqual([]);
		expect(output).toContain('from 40 to 39');
	});
});

describe('thin yesterday', () => {
	/** `n` archived trips per day on the given days before yesterday. */
	const history = (data: string, daysBack: number[], n: number) => {
		for (const back of daysBack) {
			const date = addDays(YESTERDAY, -back);
			const row = (i: number) => `${date},${i},1,U,94-1,A,94-2,B,10:00,11:00,COMPLETED,0,0,0,0,0,,,2,2,${date}T09:00:00.000Z,${date}T11:00:00.000Z`;
			putDay(data, date, { trips: Array.from({ length: n }, (_, i) => row(i + 1)).join('\n') });
		}
	};

	it('fails but writes the day', async () => {
		const data = tempDir();
		history(data, [2, 5, 6, 7], 7); // Monday, Friday, Thursday, Wednesday
		const { problems } = await run(data, { dates: [YESTERDAY] });
		expect(problems).toEqual(['suspiciously thin: 2026-01-14 has 3 trips, a workday usually has 7']);
		expect(existsSync(dayFile(data, 'trips', YESTERDAY))).toBe(true);
	});

	it('compares with the same type of day only', async () => {
		const data = tempDir();
		history(data, [3, 4, 10, 11], 7); // weekends
		history(data, [2, 5, 6], 6);
		expect(thinDay(data, YESTERDAY)).toBe('no trips at all on 2026-01-14');
		expect((await run(data, { dates: [YESTERDAY] })).problems).toEqual([]);
	});

	it('notices trips that stopped being followed', async () => {
		const data = tempDir();
		history(data, [2, 5, 6], 3);
		trips[YESTERDAY] = [1, 2, 3].map((n) => trip(YESTERDAY, n, n > 1 ? { status: 'NOT_STARTED', stops: [] } : {}));
		expect((await run(data, { dates: [YESTERDAY] })).problems[0]).toContain('1 trips with a known outcome');
	});

	it('passes on the first days', async () => {
		const data = tempDir();
		history(data, [2, 5], 100);
		expect((await run(data, { dates: [YESTERDAY] })).problems).toEqual([]);
		trips = {};
		const { problems, output } = await run(tempDir());
		expect(problems).toEqual([]);
		expect(output).toContain('no trips upstream');
	});

	it('fails without any trips once there is an archive', async () => {
		const data = tempDir();
		trips[YESTERDAY] = [];
		expect((await run(data)).problems).toEqual(['suspiciously thin: no trips at all on 2026-01-14']);
	});
});

it('gzip header carries no time and no operating system', () => {
	const out = gzip('olá\n');
	expect([...out.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 255]);
	expect(gunzipSync(out).toString('utf8')).toBe('olá\n');
});

it('stations that disappear upstream stay', () => {
	const old = 'code,name,lat,lon,railways\n94-1,"Antiga, A",1.5,2,\n94-7,Fechada,,,X|Y\n';
	expect(mergeStations(old, [station('94-3', 'Nova'), station('94-1', 'Alfa')])).toBe(
		'code,name,lat,lon,railways\n94-1,Alfa,41.5,-8.25,L1|L2\n94-3,Nova,41.5,-8.25,L1|L2\n94-7,Fechada,,,X|Y\n',
	);
});

it('chooses the service days', () => {
	expect(chooseDates({}, NOW)).toEqual(['2026-01-13', '2026-01-14']);
	// 03:30 still belongs to the service day before
	expect(chooseDates({ days: '1' }, new Date('2026-01-15T03:30:00Z'))).toEqual(['2026-01-13']);
	expect(chooseDates({ date: '2026-01-02' }, NOW)).toEqual(['2026-01-02']);
	for (const bad of [{ date: '2026-01-15' }, { date: '2026-02-30' }, { date: '../x' }, { days: '0' }, { days: 'x' }, { days: '1', date: '2026-01-02' }]) {
		expect(() => chooseDates(bad, NOW)).toThrow();
	}
});
