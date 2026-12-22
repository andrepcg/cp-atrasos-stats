/** comboios.live: where the trains are right now, with delays in seconds and reliable run dates. */
import { isDate, ON_TIME_LIMIT_S, RUNNING_STATUSES, type NetworkMinute, type TodayResponse, type TodayTrain } from '@cp/shared';
import { entity, getJson, integerOf, isObject, statusOf, text, trainNumberOf, UpstreamError } from './http.ts';
import type { Clock } from './rules.ts';

const LIVE_URL = 'https://comboios.live';
/** Enough for the live view; cancelled trains stay in the feed for hours. */
export const LIVE_EVERY_MIN = 10;

/** What later ticks need of a train. */
export interface LiveTrain {
	run: string;
	status: string;
	delay: number | null;
}

export interface Vehicle extends LiveTrain {
	trainNumber: number;
	lastStation: string | null;
	hasDisruptions: boolean;
	occupancy: number | null;
	units: string[];
	service: { code: string; name: string };
	originName: string;
	destinationName: string;
}

export async function fetchVehicles(fetcher: typeof fetch, runDates: readonly string[], stub?: string): Promise<Vehicle[]> {
	const raw = await getJson(fetcher, 'live feed', `${stub ?? LIVE_URL}/api/vehicles`);
	const list = isObject(raw) ? raw.vehicles : raw;
	if (!Array.isArray(list)) throw new UpstreamError('live feed', 'unexpected payload');
	if (list.length > MAX_VEHICLES) throw new UpstreamError('live feed', 'suspiciously long');
	const all = parseVehicles(list, runDates);
	// an empty list may be a quiet night, see isDown(); a list without one usable train is not
	if (!all.length && list.some((v) => isObject(v) && v.agencyId === 'CP')) throw new UpstreamError('live feed', 'no usable entries');
	return all;
}

const MAX_DELAY_S = 86_400;
/** About 80 trains run at once. Far more is a broken feed, which must not fill the roster. */
const MAX_VEHICLES = 1_000;

export function parseVehicles(list: readonly unknown[], runDates: readonly string[]): Vehicle[] {
	const out = new Map<string, Vehicle>();
	for (const v of list) {
		if (!isObject(v) || v.agencyId !== 'CP') continue;
		const trainNumber = trainNumberOf(v.trainNumber);
		const status = statusOf(v.status);
		if (trainNumber === null || status === null || !isDate(v.runDate) || !runDates.includes(v.runDate)) continue;
		out.set(`${v.runDate}/${trainNumber}`, {
			trainNumber,
			run: v.runDate,
			status,
			delay: typeof v.delay === 'number' && Math.abs(v.delay) <= MAX_DELAY_S ? Math.round(v.delay) : null,
			lastStation: text(v.lastStation, 20) || null,
			hasDisruptions: v.hasDisruptions === true,
			occupancy: integerOf(v.occupancy),
			units: Array.isArray(v.units) ? v.units.slice(0, 20).map((u) => text(String(u), 40)).filter(Boolean) : [],
			service: entity(v.service),
			originName: entity(v.origin).name,
			destinationName: entity(v.destination).name,
		});
	}
	return [...out.values()];
}

// ---------------------------------------------------------------- statistics

type Stats = Omit<NetworkMinute, 'ts'>;

/** The snapshot as kept in the state table. */
export interface Snapshot {
	/** tick it was fetched in */
	tick: number;
	stats: Stats;
	/** by train number; the newer run when the feed shows two */
	trains: Record<string, LiveTrain>;
}

/** Older than this, a snapshot no longer describes the present. Survives one missed fetch. */
export const FRESH_MIN = 2 * LIVE_EVERY_MIN + 1;

/** Trips of one service day by service. */
export interface DayCount {
	code: string;
	name: string;
	completed: number;
	cancelled: number;
	notStarted: number;
	/** by the timetable */
	underway: number;
}

/** With this many trains under way the feed cannot be empty: it lists even the cancelled ones. */
const UNDERWAY_MIN = 5;

/**
 * An empty list is a quiet night, or a feed that is down: it is when the timetable has trains under
 * way, and stays so until it shows a train again.
 */
export const isDown = (vehicles: readonly Vehicle[], counts: readonly DayCount[], wasDown: boolean): boolean =>
	!vehicles.length && (wasDown || counts.reduce((n, c) => n + c.underway, 0) >= UNDERWAY_MIN);

const quantile = (sorted: readonly number[], q: number): number | null => sorted[Math.floor(sorted.length * q)] ?? null;
const average = (v: readonly number[]): number | null => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);
const late = (v: readonly number[]): number => v.filter((d) => d >= ON_TIME_LIMIT_S).length;

const SERIES_STEP_MIN = 15;

/** `feed` is null while the live feed is down: then only the counts of the day are known. */
export function summarise(
	feed: readonly Vehicle[] | null,
	counts: readonly DayCount[],
	before: TodayResponse | null,
	clock: Clock,
): { snapshot: Snapshot; today: TodayResponse } {
	const vehicles = feed ?? [];
	const known = <T>(v: T): T | null => (feed ? v : null);
	const trains: Record<string, LiveTrain> = {};
	for (const { trainNumber: n, run, status, delay } of vehicles) {
		if (!(trains[n] && trains[n].run > run)) trains[n] = { run, status, delay };
	}
	const services = new Map<string, { name: string; running: number; cancelled: number; delays: number[] }>();
	const service = (code: string, name: string) => {
		let s = services.get(code);
		if (!s) services.set(code, (s = { name, running: 0, cancelled: 0, delays: [] }));
		return s;
	};
	const day = { completed: 0, cancelled: 0, notStarted: 0 };
	for (const c of counts) {
		service(c.code, c.name).cancelled += c.cancelled;
		day.completed += c.completed;
		day.cancelled += c.cancelled;
		day.notStarted += c.notStarted;
	}
	let running = 0;
	const delays: number[] = [];
	const moving: (Vehicle & { delay: number })[] = [];
	for (const v of vehicles) {
		if (!RUNNING_STATUSES.includes(v.status)) continue;
		const s = service(v.service.code, v.service.name);
		running++;
		s.running++;
		if (v.delay === null) continue;
		delays.push(v.delay);
		s.delays.push(v.delay);
		if (v.delay > 0) moving.push(v as Vehicle & { delay: number });
	}
	delays.sort((a, b) => a - b);
	moving.sort((a, b) => b.delay - a.delay || a.trainNumber - b.trainNumber);
	const stats = { avgDelay: average(delays), medianDelay: quantile(delays, 0.5), maxDelay: delays.at(-1) ?? null, delayed5: known(late(delays)) };

	const series = before?.runDate === clock.day ? [...before.series] : [];
	const slot = (tick: number) => Math.floor(tick / SERIES_STEP_MIN);
	const last = series.at(-1);
	if (feed && (!last || slot(Date.parse(last.ts) / 60_000) < slot(clock.tick))) {
		series.push({ ts: clock.iso, running, medianDelay: stats.medianDelay, delayed5: late(delays) });
	}

	return {
		snapshot: {
			tick: clock.tick,
			// "cancelled" is the count of the day so far: the feed drops cancelled trains after a while
			stats: { running: known(running), cancelled: day.cancelled, ...stats, p90Delay: quantile(delays, 0.9) },
			trains,
		},
		today: {
			runDate: clock.day,
			updatedAt: clock.iso,
			running: known(running),
			...day,
			...stats,
			worst: moving.slice(0, 10).map(
				(v): TodayTrain => ({
					trainNumber: v.trainNumber,
					serviceName: v.service.name,
					originName: v.originName,
					destinationName: v.destinationName,
					delay: v.delay,
					status: v.status,
					lastStationCode: v.lastStation,
				}),
			),
			byService: [...services]
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([code, s]) => ({
					code,
					name: s.name,
					running: known(s.running),
					avgDelay: average(s.delays),
					delayed5: known(late(s.delays)),
					cancelled: s.cancelled,
				})),
			series,
		},
	};
}
