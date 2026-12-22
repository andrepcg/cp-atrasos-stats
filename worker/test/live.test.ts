import { describe, expect, it } from 'vitest';
import { fetchVehicles, isDown, parseVehicles, summarise, type Vehicle } from '../src/live.ts';
import { clockAt } from '../src/rules.ts';
import real from './fixtures.json' with { type: 'json' };

const days = ['2026-12-15', '2026-12-16', '2026-12-17'];
const clock = clockAt(Date.parse('2026-12-16T12:46:00Z'));
const vehicles = parseVehicles(real.vehicles, days);
const answering = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;

describe('live feed', () => {
	it('reads real vehicles', () => {
		expect(vehicles).toHaveLength(real.vehicles.length);
		expect(vehicles[0]).toEqual({
			trainNumber: 122,
			run: '2026-12-16',
			status: 'IN_TRANSIT',
			delay: 1232,
			lastStation: '94-31039',
			hasDisruptions: false,
			occupancy: null,
			units: [],
			service: { code: '1', name: 'Alfa Pendular' },
			originName: 'Porto Campanhã',
			destinationName: 'Lisboa Santa Apolónia',
		});
	});

	it('skips other operators, other days and broken entries', () => {
		const v = { agencyId: 'CP', trainNumber: 1, runDate: '2026-12-16', status: 'IN_TRANSIT', delay: 60 };
		const list = [
			null,
			'x',
			{ ...v, agencyId: 'FERTAGUS' },
			{ ...v, agencyId: undefined },
			{ ...v, runDate: '2026-12-01' },
			{ ...v, runDate: 'soon' },
			{ ...v, status: 4 },
			{ ...v, trainNumber: '1' },
		];
		expect(parseVehicles(list, days)).toEqual([]);
		expect(parseVehicles([{ ...v, delay: 'x', units: ['a', '', 7], occupancy: 2.4, service: 5 }], days)[0]).toMatchObject({
			delay: null,
			units: ['a', '7'],
			occupancy: 2,
			service: { code: '', name: '' },
		});
	});

	it('accepts an empty network but not an unreadable one', async () => {
		expect(await fetchVehicles(answering({ vehicles: [] }), days)).toEqual([]);
		await expect(fetchVehicles(answering({ error: 'x' }), days)).rejects.toThrow('live feed: unexpected payload');
		await expect(fetchVehicles(answering({ vehicles: [{ agencyId: 'CP' }] }), days)).rejects.toThrow('live feed: no usable entries');
	});
});

describe('a broken feed', () => {
	it('is refused when it is far too long', async () => {
		const many = Array.from({ length: 1001 }, () => ({}));
		await expect(fetchVehicles(async () => Response.json({ vehicles: many }), days)).rejects.toThrow('suspiciously long');
	});

	it('cannot put spreadsheet formulas into the data', () => {
		const v = { ...parseVehicles(real.vehicles, days)[0], agencyId: 'CP', runDate: days[1], units: ['=1+1', ' @x', '-2'] };
		expect(parseVehicles([v], days)[0]!.units).toEqual(['1+1', 'x', '2']);
	});
});

describe('an empty feed', () => {
	const counts = (underway: number) => [{ code: '4', name: 'Regional', completed: 9, cancelled: 2, notStarted: 3, underway }];

	it('is down when trains should be running, and until it shows one again', () => {
		expect(isDown([], counts(4), false)).toBe(false);
		expect(isDown([], counts(5), false)).toBe(true);
		expect(isDown([], counts(0), true)).toBe(true);
		expect(isDown(vehicles, counts(50), true)).toBe(false);
	});

	it('leaves everything about running trains unknown, but not the counts of the day', () => {
		const before = summarise(vehicles, counts(5), null, clock).today;
		const { snapshot, today } = summarise(null, counts(5), before, clockAt(Date.parse(clock.iso) + 30 * 60_000));
		expect(snapshot.stats).toEqual({ running: null, cancelled: 2, avgDelay: null, medianDelay: null, p90Delay: null, maxDelay: null, delayed5: null });
		expect(today).toMatchObject({ running: null, delayed5: null, medianDelay: null, completed: 9, cancelled: 2, notStarted: 3, worst: [], series: before.series });
		expect(today.byService).toEqual([{ code: '4', name: 'Regional', running: null, avgDelay: null, delayed5: null, cancelled: 2 }]);
	});
});

describe('summary', () => {
	it('computes the network, the day and the worst trains', () => {
		const counts = [
			{ code: '1', name: 'Alfa Pendular', completed: 5, cancelled: 1, notStarted: 7, underway: 3 },
			{ code: '45', name: 'Urbano de Lisboa', completed: 50, cancelled: 2, notStarted: 70, underway: 1 },
		];
		const { snapshot, today } = summarise(vehicles, counts, null, clock);
		expect(snapshot).toMatchObject({
			tick: clock.tick,
			stats: { running: 4, cancelled: 3, avgDelay: 422, medianDelay: 494, p90Delay: 1232, maxDelay: 1232, delayed5: 2 },
		});
		expect(snapshot.trains['122']).toEqual({ run: '2026-12-16', status: 'IN_TRANSIT', delay: 1232 });
		expect(today).toMatchObject({
			runDate: '2026-12-16',
			updatedAt: clock.iso,
			running: 4,
			completed: 55,
			cancelled: 3,
			notStarted: 77,
			medianDelay: 494,
			delayed5: 2,
		});
		expect(today.worst.map((t) => [t.trainNumber, t.delay])).toEqual([[122, 1232], [124, 494]]);
		expect(today.byService.map((s) => [s.code, s.name, s.running, s.delayed5, s.cancelled])).toEqual([
			['1', 'Alfa Pendular', 3, 2, 1],
			['2', 'Intercidades', 1, 0, 0],
			['45', 'Urbano de Lisboa', 0, 0, 2],
		]);
		expect(today.series).toEqual([{ ts: clock.iso, running: 4, medianDelay: 494, delayed5: 2 }]);
	});

	it('adds to the series every quarter of an hour and starts over with the service day', () => {
		const later = (min: number) => clockAt(Date.parse(clock.iso) + min * 60_000);
		let today = summarise(vehicles, [], null, clock).today;
		for (let m = 2; m <= 30; m += 2) today = summarise(vehicles, [], today, later(m)).today;
		expect(today.series.map((s) => s.ts.slice(11, 16))).toEqual(['12:46', '13:00', '13:16']);
		expect(summarise(vehicles, [], today, later(24 * 60)).today.series).toHaveLength(1);
	});

	it('counts cancelled trains of the feed as neither running nor late', () => {
		const cancelled: Vehicle = { ...vehicles[0]!, status: 'CANCELLED' };
		expect(summarise([cancelled], [], null, clock).today).toMatchObject({ running: 0, medianDelay: null, avgDelay: null, worst: [] });
	});
});
