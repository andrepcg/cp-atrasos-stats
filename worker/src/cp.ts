/** CP travel API client. See the traps listed in shared/src/cp.ts. Everything CP sends is untrusted. */
import { formatHm, parseHm, SERVICE_DAY_START_HOUR, type StationRecord } from '@cp/shared';
import type { BoardEntry } from './boards.ts';
import { entity, getJson, integerOf, isObject, statusOf, text, trainNumberOf, UpstreamError } from './http.ts';

// ---------------------------------------------------------------- keys

export interface Keys {
	url: string;
	apiKey: string;
	connectId: string;
	connectSecret: string;
}

const CONFIG_URL = 'https://www.cp.pt/fe-config.json';
const CP_HOST = 'api-gateway.cp.pt';

/** The keys www.cp.pt hands to every visitor. Nothing else in that file is read. */
export async function fetchKeys(fetcher: typeof fetch, stub?: string): Promise<Keys> {
	const keys = parseKeys(await getJson(fetcher, 'CP config', stub ? `${stub}/fe-config.json` : CONFIG_URL));
	if (!keys) throw new UpstreamError('CP config', 'unusable');
	return keys;
}

/** Null unless the keys are plausible and would be sent to CP's own gateway. */
export function parseKeys(raw: unknown): Keys | null {
	if (!isObject(raw)) return null;
	const [url, apiKey, connectId, connectSecret] = [raw.travelApiUrl, raw.travelApiKey, raw.xcck, raw.xccs].map((v) =>
		// printable ASCII: they become header values
		typeof v === 'string' && /^[\x21-\x7e]{8,200}$/.test(v) ? v : null,
	);
	if (!url || !apiKey || !connectId || !connectSecret) return null;
	const u = URL.parse(url);
	if (!u || u.protocol !== 'https:' || u.host !== CP_HOST || u.username || u.password || u.search || u.hash) return null;
	return { url: u.href.replace(/\/+$/, ''), apiKey, connectId, connectSecret };
}

export const sameKeys = (a: Keys | null, b: Keys) =>
	a !== null && a.url === b.url && a.apiKey === b.apiKey && a.connectId === b.connectId && a.connectSecret === b.connectSecret;

// ---------------------------------------------------------------- calls

/** off: does not run that day. bad: no usable answer for this train, the upstream itself may be fine. */
export type TimetableAnswer = { kind: 'ok'; timetable: Timetable } | { kind: 'off' } | { kind: 'bad' };

const OFF: TimetableAnswer = { kind: 'off' };
const BAD: TimetableAnswer = { kind: 'bad' };

export interface CpClient {
	trains(): Promise<ListedTrain[]>;
	stations(): Promise<StationRecord[]>;
	timetable(trainNumber: number, date: string): Promise<TimetableAnswer>;
	board(station: string, date: string): Promise<BoardEntry[]>;
	/** x-ratelimit-remaining of the latest answer */
	quota: number | null;
}

export function cpClient(keys: Keys, fetcher: typeof fetch, stub?: string): CpClient {
	const base = stub ? stub + new URL(keys.url).pathname : keys.url;
	const headers = { 'x-api-key': keys.apiKey, 'x-cp-connect-id': keys.connectId, 'x-cp-connect-secret': keys.connectSecret };
	const get = (what: string, path: string, explain?: (status: number, body: unknown) => unknown) =>
		getJson(fetcher, `CP ${what}`, base + path, headers, explain, (h) => {
			const left = /(?:^|[,=])\s*(\d+)\s*;?\s*$/.exec(h.get('x-ratelimit-remaining') ?? '');
			if (left) client.quota = Number(left[1]);
		});
	const list = async <T>(what: string, parse: (raw: unknown) => T[]) => {
		const all = parse(await get(what, `/${what}`));
		if (!all.length) throw new UpstreamError(`CP ${what}`, 'no usable entries');
		return all;
	};
	const client: CpClient = {
		quota: null,
		trains: () => list('trains', parseTrains),
		stations: () => list('stations', parseStations),
		async timetable(n, date) {
			const raw = await get('timetable', `/trains/${n}/timetable/${date}`, (status, body) => {
				if (status === 400 || status === 404) return BAD;
				// CP's railway system reports per-train problems as HTTP 500 with its own code
				const code = status === 500 && isObject(body) ? text(body.error, 40) : '';
				return code === 'SIV:TSU:10' ? OFF : code.startsWith('SIV:') ? BAD : undefined;
			});
			if (raw === OFF || raw === BAD) return raw as TimetableAnswer;
			const timetable = parseTimetable(raw);
			return timetable?.trainNumber === n ? { kind: 'ok', timetable } : BAD;
		},
		async board(station, date) {
			const entries = parseBoard(await get('board', `/stations/${station}/timetable/${date}`));
			if (!entries) throw new UpstreamError('CP board', 'unexpected payload');
			return entries;
		},
	};
	return client;
}

// ---------------------------------------------------------------- timetable

export interface TimetableStop {
	code: string;
	name: string;
	/** scheduled "HH:MM" */
	arr: string | null;
	dep: string | null;
	/** seconds */
	arrDelay: number | null;
	depDelay: number | null;
	platform: string | null;
	/** dropped from this run */
	skipped: boolean;
}

/** A schedule plus the delays of whatever run CP considers current. */
export interface Timetable {
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	stops: TimetableStop[];
	/** null = no real-time data */
	status: string | null;
	/** seconds */
	delay: number | null;
	lastStation: string | null;
	hasDisruptions: boolean;
	occupancy: number | null;
	suppressed: boolean;
	/** fingerprint of the real-time part, null without one */
	signature: string | null;
	/** on time to the minute at every stop, so that two runs can easily look the same */
	trivial: boolean;
}

const MAX_STOPS = 150;

const hm = (v: unknown): number | null => (typeof v === 'string' ? parseHm(v.trim()) : null);
const clean = (m: number | null) => (m === null ? null : formatHm(m));
const minutes = (v: unknown): number | null => (typeof v === 'number' && Math.abs(v) < 1440 ? Math.round(v) : null);

/** Trains run early by minutes and late by hours: anything more than 3 h early is past midnight. */
const EARLIEST_MIN = -180;

/** Seconds between two wall-clock times. */
export function clockDelay(scheduled: number, actual: number): number {
	const d = actual - scheduled;
	return (d < EARLIEST_MIN ? d + 1440 : d >= 1440 + EARLIEST_MIN ? d - 1440 : d) * 60;
}

function stopDelay(scheduled: number | null, actual: number | null, fallback: number | null): number | null {
	if (scheduled === null) return null;
	return actual !== null ? clockDelay(scheduled, actual) : fallback === null ? null : fallback * 60;
}

export function parseTimetable(raw: unknown): Timetable | null {
	if (!isObject(raw) || !Array.isArray(raw.trainStops)) return null;
	const trainNumber = trainNumberOf(raw.trainNumber);
	if (trainNumber === null) return null;
	const status = statusOf(raw.status);
	const delay = minutes(raw.delay);
	const lastStation = text(raw.lastStationCode, 20) || null;
	const seen: unknown[] = [status, delay, lastStation];
	let trivial = !delay;
	const stops: TimetableStop[] = [];
	for (const s of raw.trainStops.slice(0, MAX_STOPS)) {
		if (!isObject(s)) continue;
		const { code, name } = entity(s.station);
		if (!code) continue;
		const [arr, dep, eta, etd] = [hm(s.arrival), hm(s.departure), hm(s.ETA), hm(s.ETD)] as const;
		const late = minutes(s.delay);
		const skipped = isObject(s.supression);
		const arrDelay = skipped || !status ? null : stopDelay(arr, eta, late);
		const depDelay = skipped || !status ? null : stopDelay(dep, etd, late);
		seen.push(eta, etd, late);
		if (arrDelay || depDelay) trivial = false;
		const platform = text(typeof s.platform === 'number' ? String(s.platform) : s.platform, 20) || null;
		stops.push({ code, name, arr: clean(arr), dep: clean(dep), arrDelay, depDelay, platform, skipped });
	}
	const first = stops[0];
	const last = stops.at(-1);
	if (stops.length < 2 || !(first!.dep ?? first!.arr) || !(last!.arr ?? last!.dep)) return null;
	const service = entity(raw.serviceCode);
	return {
		trainNumber,
		serviceCode: service.code,
		serviceName: service.name,
		stops,
		status,
		delay: status && delay !== null ? delay * 60 : null,
		lastStation,
		hasDisruptions: raw.hasDisruptions === true,
		occupancy: status ? integerOf(raw.occupancy) : null,
		suppressed: isObject(raw.supression),
		signature: status && fingerprint(seen.join()),
		trivial: status !== null && trivial,
	};
}

/** Null when it is no board. */
export function parseBoard(raw: unknown): BoardEntry[] | null {
	if (!isObject(raw) || !Array.isArray(raw.stationStops)) return null;
	const out: BoardEntry[] = [];
	for (const s of raw.stationStops) {
		if (!isObject(s)) continue;
		// a suppressed train has a delay of -1
		const cancelled = isObject(s.supression);
		const delay = cancelled ? null : minutes(s.delay);
		const at = hm(s.departureTime) ?? hm(s.arrivalTime);
		const trainNumber = trainNumberOf(s.trainNumber);
		if (at === null || trainNumber === null) continue;
		out.push({ trainNumber, delay: delay === null ? null : delay * 60, cancelled, smallHours: at < SERVICE_DAY_START_HOUR * 60 });
	}
	return out;
}

/** FNV-1a */
function fingerprint(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------- lists

/** [code, name, ...the "origin>destination" pairs it is valid for, only when there is more than one service] */
export type Service = [code: string, name: string, ...routes: string[]];

export interface ListedTrain {
	trainNumber: number;
	services: Service[];
}

interface RawTrain {
	trainNumber: number;
	trainService: { code: string; designation?: unknown };
	trainOrigin?: unknown;
	trainDestination?: unknown;
}

/**
 * One entry per number out of several variants each. This is 3400 entries once a day in a cold
 * isolate, so the common case, every variant having the same service, looks at little and builds little.
 */
export function parseTrains(raw: unknown): ListedTrain[] {
	const first = new Map<number, RawTrain>();
	const mixed = new Map<number, Map<string, Service>>();
	const usable: RawTrain[] = [];
	for (const t of Array.isArray(raw) ? (raw as (RawTrain | null)[]) : []) {
		if (!t || typeof t.trainService?.code !== 'string' || !t.trainService.code || trainNumberOf(t.trainNumber) === null) continue;
		usable.push(t);
		const known = first.get(t.trainNumber);
		if (!known) first.set(t.trainNumber, t);
		else if (known.trainService.code !== t.trainService.code) mixed.set(t.trainNumber, new Map());
	}
	const service = (t: RawTrain): Service => [text(t.trainService.code, 20), text(t.trainService.designation)];
	for (const t of mixed.size ? usable : []) {
		const services = mixed.get(t.trainNumber);
		if (!services) continue;
		const route = `${entity(t.trainOrigin).code}>${entity(t.trainDestination).code}`;
		const s = services.get(t.trainService.code);
		if (!s) services.set(t.trainService.code, [...service(t), route]);
		else if (!s.includes(route, 2)) s.push(route);
	}
	return Array.from(first, ([trainNumber, t]) => ({ trainNumber, services: [...(mixed.get(trainNumber)?.values() ?? [service(t)])] }));
}

/** The service of this number on this route, else its first one. */
export function serviceOf(services: readonly Service[], origin: string, destination: string): Service | undefined {
	return services.find(([, , ...routes]) => routes.includes(`${origin}>${destination}`)) ?? services[0];
}

export function parseStations(raw: unknown): StationRecord[] {
	const out = new Map<string, StationRecord>();
	for (const s of Array.isArray(raw) ? raw : []) {
		const { code, name } = entity(s);
		if (!code || !name) continue;
		const lat = parseFloat(String(s.latitude));
		const lon = parseFloat(String(s.longitude));
		if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) continue;
		const railways = Array.isArray(s.railways) ? s.railways.map((r: unknown) => text(String(r), 20)).filter(Boolean) : [];
		out.set(code, { code, name, lat, lon, railways });
	}
	return [...out.values()];
}
