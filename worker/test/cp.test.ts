import { describe, expect, it } from 'vitest';
import { clockDelay, cpClient, fetchKeys, parseKeys, parseStations, parseTimetable, parseTrains, sameKeys, serviceOf, parseBoard } from '../src/cp.ts';
import { UpstreamError } from '../src/http.ts';
import real from './fixtures.json' with { type: 'json' };

const config = {
	travelApiUrl: 'https://api-gateway.cp.pt/cp/services/travel-api',
	travelApiKey: 'travel-key-1234',
	xcck: 'connect-id-1234',
	xccs: 'connect-secret-1234',
	realtimeApiKey: 'other-key-1234',
};
const keys = parseKeys(config)!;

const replying = (res: () => Response | Promise<Response>) => {
	const seen: { url: string; init: RequestInit }[] = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		seen.push({ url, init });
		return res();
	}) as unknown as typeof fetch;
	return { fetcher, client: cpClient(keys, fetcher), seen };
};

describe('published keys', () => {
	it('takes the travel keys and nothing else', () => {
		expect(keys).toEqual({ url: config.travelApiUrl, apiKey: 'travel-key-1234', connectId: 'connect-id-1234', connectSecret: 'connect-secret-1234' });
		expect(sameKeys(keys, { ...keys })).toBe(true);
		expect(sameKeys(keys, { ...keys, apiKey: 'x' })).toBe(false);
		expect(sameKeys(null, keys)).toBe(false);
	});

	it.each([
		['http', { travelApiUrl: 'http://api-gateway.cp.pt/x/y' }],
		['another host', { travelApiUrl: 'https://api-gateway.cp.pt.evil.example/x' }],
		['a host hidden behind credentials', { travelApiUrl: 'https://api-gateway.cp.pt@evil.example/x' }],
		['credentials', { travelApiUrl: 'https://u:p@api-gateway.cp.pt/x' }],
		['another port', { travelApiUrl: 'https://api-gateway.cp.pt:8443/x' }],
		['a query', { travelApiUrl: 'https://api-gateway.cp.pt/x?a=b' }],
		['no URL', { travelApiUrl: 'api-gateway.cp.pt' }],
		['an empty key', { travelApiKey: '' }],
		['a missing key', { xcck: undefined }],
		['a numeric key', { xccs: 12345678 }],
		['a huge key', { xccs: 'x'.repeat(201) }],
		['a header injection', { travelApiKey: 'abcdefgh\r\nHost: evil' }],
	])('rejects %s', (_, over) => expect(parseKeys({ ...config, ...over })).toBeNull());

	it.each([null, 'x', [], 5])('rejects %j', (raw) => expect(parseKeys(raw)).toBeNull());

	it('fetches them without following redirects', async () => {
		const { fetcher, seen } = replying(() => Response.json(config));
		expect(await fetchKeys(fetcher)).toEqual(keys);
		expect(seen[0]).toMatchObject({ url: 'https://www.cp.pt/fe-config.json', init: { redirect: 'manual', headers: { 'User-Agent': 'train-delay-stats/1.0' } } });
		await expect(fetchKeys(replying(() => Response.json({})).fetcher)).rejects.toThrow('CP config: unusable');
	});
});

describe('CP client', () => {
	it('sends the keys, a neutral user agent and only GETs', async () => {
		const { client, seen } = replying(() => Response.json(real.completed));
		await client.timetable(120, '2026-12-16');
		expect(seen[0]!.url).toBe('https://api-gateway.cp.pt/cp/services/travel-api/trains/120/timetable/2026-12-16');
		expect(seen[0]!.init.method).toBeUndefined();
		expect(seen[0]!.init.redirect).toBe('manual');
		expect(seen[0]!.init.headers).toEqual({
			'x-api-key': 'travel-key-1234',
			'x-cp-connect-id': 'connect-id-1234',
			'x-cp-connect-secret': 'connect-secret-1234',
			'User-Agent': 'train-delay-stats/1.0',
			Accept: 'application/json',
		});
	});

	it.each([
		['a train that does not run', () => Response.json(real.doesNotRun, { status: 500 }), 'off'],
		['a train CP fails to look up', () => Response.json(real.unknownTrain, { status: 500 }), 'bad'],
		['an unknown path', () => Response.json({}, { status: 404 }), 'bad'],
		['another train', () => Response.json(real.completed), 'bad'],
		['no stops', () => Response.json({ trainNumber: 5, trainStops: [] }), 'bad'],
	])('answers for one train: %s', async (_, res, kind) => {
		expect(await replying(res).client.timetable(5, '2026-12-16')).toEqual({ kind });
	});

	it.each([
		['a refusal', () => new Response('travel-key-1234', { status: 403 }), 'CP timetable: HTTP 403', 403],
		['a 500 without the railway system', () => new Response('<html>travel-key-1234', { status: 500 }), 'CP timetable: HTTP 500', 500],
		['a redirect', () => new Response(null, { status: 302, headers: { Location: 'http://evil' } }), 'CP timetable: HTTP 302', 302],
		['a page instead of JSON', () => new Response('<html>travel-key-1234'), 'CP timetable: invalid JSON', null],
		['a network error', () => Promise.reject(new TypeError('failed with travel-key-1234')), 'CP timetable: network error', null],
		['a timeout', () => Promise.reject(new DOMException('travel-key-1234', 'TimeoutError')), 'CP timetable: timeout', null],
	])('reports %s without leaking anything', async (_, res, message, status) => {
		const e = await replying(res).client.timetable(120, '2026-12-16').catch((e: unknown) => e);
		expect(e).toBeInstanceOf(UpstreamError);
		expect(e).toMatchObject({ message, status });
	});

	it('reads the quota and Retry-After', async () => {
		const headers = { 'x-ratelimit-remaining': 'name=default,17;', 'Retry-After': '90' };
		const ok = replying(() => Response.json(real.completed, { headers }));
		await ok.client.timetable(120, '2026-12-16');
		expect(ok.client.quota).toBe(17);
		const e = await replying(() => new Response('', { status: 429, headers })).client.timetable(120, '2026-12-16').catch((e: unknown) => e);
		expect(e).toMatchObject({ status: 429, retryAfter: 2, refused: true });
	});

	it('reads the trains of a board', () => {
		const e = { trainNumber: 1, departureTime: '12:00', delay: 3 };
		expect(parseBoard({ stationStops: [
			e,
			{ ...e, trainNumber: 2, departureTime: undefined, arrivalTime: '00:20', delay: -1 },
			{ ...e, trainNumber: 3, delay: undefined },
			{ ...e, trainNumber: 4, delay: -1, supression: { code: 'CANCELLED', designation: 'Suprimido' } },
			{ ...e, trainNumber: '5' },
			{ ...e, trainNumber: 6, departureTime: 'soon' },
			{ ...e, trainNumber: 7, delay: 1e9 },
			null,
		] })).toEqual([
			{ trainNumber: 1, delay: 180, cancelled: false, smallHours: false },
			{ trainNumber: 2, delay: -60, cancelled: false, smallHours: true },
			{ trainNumber: 3, delay: null, cancelled: false, smallHours: false },
			{ trainNumber: 4, delay: null, cancelled: true, smallHours: false },
			{ trainNumber: 7, delay: null, cancelled: false, smallHours: false },
		]);
		for (const bad of [null, [], {}, { stationStops: 'x' }]) expect(parseBoard(bad)).toBeNull();
	});

	it('does not take an empty list for an answer', async () => {
		await expect(replying(() => Response.json([])).client.trains()).rejects.toThrow('CP trains: no usable entries');
	});
});

describe('delays', () => {
	const at = (h: number, m: number) => h * 60 + m;
	it.each([
		['late', at(10, 30), at(10, 41), 660],
		['early', at(10, 30), at(10, 28), -120],
		['late over midnight', at(23, 55), at(0, 10), 900],
		['early over midnight', at(0, 2), at(23, 58), -240],
		['thirteen hours late', at(8, 0), at(21, 0), 46_800],
		['twenty hours late', at(10, 0), at(6, 0), 72_000],
	])('%s', (_, scheduled, actual, delay) => expect(clockDelay(scheduled, actual)).toBe(delay));
});

describe('timetable', () => {
	const editable = () => structuredClone(real.completed) as unknown as { trainStops: Record<string, unknown>[] };

	it('reads a finished train: delays from ETA and ETD, not from the rounded minutes', () => {
		const t = parseTimetable(real.completed)!;
		expect(t).toMatchObject({ trainNumber: 120, serviceCode: 'AP', status: 'COMPLETED', delay: 720, lastStation: '94-30007', suppressed: false, trivial: false });
		expect(t.stops.map((s) => [s.arr, s.arrDelay, s.dep, s.depDelay])).toEqual([
			[null, null, '07:31', 60],
			['07:35', 180, '07:36', 240],
			['08:13', 60, '08:15', 60],
			['08:42', 480, '08:44', 480],
			['10:22', 660, '10:23', 780],
			['10:30', 660, null, null],
		]);
		expect(t.stops[0]).toMatchObject({ code: '94-2006', name: 'Porto Campanhã', platform: '8' });
	});

	it('reads a train without real-time data as a bare schedule', () => {
		const t = parseTimetable(real.untracked)!;
		expect(t).toMatchObject({ status: null, delay: null, signature: null, trivial: false, occupancy: null });
		expect(t.stops).toHaveLength(13);
		expect(t.stops.every((s) => s.arrDelay === null && s.depDelay === null)).toBe(true);
	});

	it('falls back to the minutes only where an estimate is missing', () => {
		const raw = editable();
		delete raw.trainStops[1]!.ETA;
		Object.assign(raw.trainStops[2]!, { ETD: null, delay: null });
		const { stops } = parseTimetable(raw)!;
		expect([stops[1]!.arrDelay, stops[1]!.depDelay]).toEqual([240, 240]);
		expect([stops[2]!.arrDelay, stops[2]!.depDelay]).toEqual([60, null]);
	});

	it('gives stops that were dropped from the run no delay', () => {
		const raw = editable();
		raw.trainStops[2]!.supression = { code: '1', designation: 'Suprimido' };
		expect(parseTimetable(raw)!.stops[2]).toMatchObject({ arr: '08:13', arrDelay: null, depDelay: null });
	});

	it('gives the same signature to the same delays only', () => {
		const a = parseTimetable(real.running)!;
		const other = structuredClone(real.running) as unknown as { trainStops: Record<string, unknown>[] };
		other.trainStops[3]!.ETA = '10:57';
		expect(parseTimetable(structuredClone(real.running))!.signature).toBe(a.signature);
		expect(parseTimetable(other)!.signature).not.toBe(a.signature);
	});

	it('survives broken values', () => {
		const t = parseTimetable({
			trainNumber: 7,
			status: "X'); DROP",
			delay: 'late',
			trainStops: [
				null,
				'x',
				{ station: { code: 5 } },
				{ station: { code: ' A ' }, departure: '10:00', ETD: '99:99', delay: 1e9 },
				{ station: { code: 'B', designation: 7 }, arrival: '10:30', platform: 4 },
			],
		})!;
		expect(t).toMatchObject({ status: null, delay: null, serviceName: '' });
		expect(t.stops).toEqual([
			{ code: 'A', name: '', arr: null, dep: '10:00', arrDelay: null, depDelay: null, platform: null, skipped: false },
			{ code: 'B', name: '', arr: '10:30', dep: null, arrDelay: null, depDelay: null, platform: '4', skipped: false },
		]);
		for (const raw of [null, [], 'x', {}, { trainNumber: 7 }, { trainNumber: 7, trainStops: 'x' }, { ...real.completed, trainNumber: -7 }]) {
			expect(parseTimetable(raw)).toBeNull();
		}
	});
});

describe('lists', () => {
	const entry = (n: unknown, code: string, name: string, from = 'A', to = 'B') => ({
		trainNumber: n,
		trainService: { code, designation: name },
		trainOrigin: { code: from },
		trainDestination: { code: to },
	});

	it('keeps one entry per number', () => {
		expect(real.trains.length).toBeGreaterThan(4);
		expect(parseTrains(real.trains)).toEqual([
			{ trainNumber: 120, services: [['1', 'Alfa Pendular']] },
			{ trainNumber: 122, services: [['1', 'Alfa Pendular']] },
			{ trainNumber: 3300, services: [['4', 'Regional']] },
			{ trainNumber: 19520, services: [['45', 'Urbano de Lisboa']] },
		]);
	});

	it('tells services of one number apart by route', () => {
		const [t] = parseTrains([entry(1, '4', 'Regional'), entry(1, '3', 'InterRegional', 'A', 'C'), entry(1, '3', 'InterRegional', 'A', 'C')]);
		expect(t!.services).toEqual([['4', 'Regional', 'A>B'], ['3', 'InterRegional', 'A>C']]);
		expect(serviceOf(t!.services, 'A', 'C')![1]).toBe('InterRegional');
		expect(serviceOf(t!.services, 'A', 'D')![1]).toBe('Regional');
		expect(serviceOf([], 'A', 'D')).toBeUndefined();
	});

	it('skips unusable entries', () => {
		const junk = [null, 'x', {}, entry(-1, '1', 'x'), entry(1.5, '1', 'x'), entry('12', '1', 'x'), entry(3, '', 'x')];
		expect(parseTrains([...junk, entry(5, '1', ' ok ')])).toEqual([{ trainNumber: 5, services: [['1', 'ok']] }]);
		expect(parseTrains({ error: 'x' })).toEqual([]);
		const station = { code: '94-1', designation: 'Um', latitude: '41.1', longitude: '-8.5', railways: ['1', 2] };
		expect(parseStations([null, { ...station, latitude: 'x' }, { ...station, code: 7 }, station])).toEqual([
			{ code: '94-1', name: 'Um', lat: 41.1, lon: -8.5, railways: ['1', '2'] },
		]);
	});
});
