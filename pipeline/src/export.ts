/**
 * Pulls finished service days from the Worker into the CSV archive.
 *   EXPORT_BASE_URL=… EXPORT_TOKEN=… node pipeline/src/export.ts [--days 2 | --date YYYY-MM-DD] [--data data]
 * Exit code 1 means that something needs a human; whatever could be archived safely was written.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
	addDays,
	fromCsv,
	isDate,
	NETWORK_COLUMNS,
	networkRow,
	serviceDay,
	STATION_COLUMNS,
	stationRow,
	STOP_COLUMNS,
	stopRows,
	toCsv,
	TRIP_COLUMNS,
	tripRow,
	weekday,
	type Cell,
	type NetworkMinute,
	type StationRecord,
	type StopRecord,
	type TripRecord,
} from '@cp/shared';
import { dayFile, isSynthetic, listDays, REPO_ROOT } from './archive.ts';

const ATTEMPTS = 5;
const TIMEOUT_MS = 30_000;
/** An archived day is not replaced by one with less than this share of its rows. */
const MIN_REPLACE_RATIO = 0.95;
/** Yesterday is thin below this share of the median of recent days of the same type. Weekends and
 * holidays run clearly more than half of a workday's trains, so a holiday does not trip it. */
const THIN_RATIO = 0.5;
const THIN_LOOKBACK_DAYS = 56;
const THIN_MIN_HISTORY = 3;

// ── response validation ──────────────────────────────────────────────────────────────────────

type Check<T> = (v: unknown, path: string) => T;

function fail(path: string, expected: string): never {
	throw new Error(`unexpected response: ${path} is not ${expected}`);
}
const text: Check<string> = (v, p) => (typeof v === 'string' ? v : fail(p, 'a string'));
const number: Check<number> = (v, p) => (Number.isFinite(v) ? (v as number) : fail(p, 'a number'));
const integer: Check<number> = (v, p) => (Number.isSafeInteger(v) ? (v as number) : fail(p, 'an integer'));
const bool: Check<boolean> = (v, p) => (typeof v === 'boolean' ? v : fail(p, 'a boolean'));
const instant: Check<string> = (v, p) =>
	typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(v) && !Number.isNaN(Date.parse(v))
		? v
		: fail(p, 'a UTC timestamp');
/** These are joined with "|" in the CSV. A stray one from CP is not worth losing the day. */
const label: Check<string> = (v, p) => text(v, p).replaceAll('|', '/');
const maybe =
	<T>(check: Check<T>): Check<T | null> =>
	(v, p) =>
		v === null ? null : check(v, p);
const list =
	<T>(check: Check<T>): Check<T[]> =>
	(v, p) =>
		Array.isArray(v) ? v.map((x, i) => check(x, `${p}[${i}]`)) : fail(p, 'an array');
const record =
	<T extends object>(fields: { [K in keyof T]-?: Check<T[K]> }): Check<T> =>
	(v, p) => {
		if (typeof v !== 'object' || v === null) fail(p, 'an object');
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(fields)) out[key] = fields[key as keyof T]((v as Record<string, unknown>)[key], `${p}.${key}`);
		return out as T;
	};

const tripCheck = record<TripRecord>({
	runDate: text,
	trainNumber: integer,
	serviceCode: text,
	serviceName: text,
	originCode: text,
	originName: text,
	destinationCode: text,
	destinationName: text,
	status: text,
	delay: maybe(integer),
	maxDelay: maybe(integer),
	hasDisruptions: bool,
	occupancy: maybe(integer),
	units: list(label),
	stops: list(
		record<StopRecord>({
			code: text,
			arr: maybe(text),
			dep: maybe(text),
			arrDelay: maybe(integer),
			depDelay: maybe(integer),
			platform: maybe(text),
		}),
	),
	firstSeen: instant,
	lastSeen: instant,
});
const tripsPage = record<{ date: string; trips: TripRecord[]; next: number | null }>({
	date: text,
	trips: list(tripCheck),
	next: maybe(integer),
});
const networkPage = record<{ date: string; minutes: NetworkMinute[] }>({
	date: text,
	minutes: list(
		record<NetworkMinute>({
			ts: instant,
			running: maybe(integer),
			cancelled: integer,
			avgDelay: maybe(integer),
			medianDelay: maybe(integer),
			p90Delay: maybe(integer),
			maxDelay: maybe(integer),
			delayed5: maybe(integer),
		}),
	),
});
const stationsPage = record<{ stations: StationRecord[] }>({
	stations: list(record<StationRecord>({ code: text, name: text, lat: number, lon: number, railways: list(label) })),
});

// ── HTTP ─────────────────────────────────────────────────────────────────────────────────────

export class ExportClient {
	readonly #base: URL;
	readonly #token: string;
	readonly #backoffMs: number;
	readonly #log: (line: string) => void;

	constructor(baseUrl: string, token: string, log: (line: string) => void, backoffMs = 1000) {
		if (!URL.canParse(baseUrl)) throw new Error('EXPORT_BASE_URL is missing or not a URL');
		this.#base = new URL(baseUrl);
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(this.#base.hostname);
		if (this.#base.protocol !== 'https:' && !(local && this.#base.protocol === 'http:')) {
			throw new Error('EXPORT_BASE_URL must use https, the token would travel in clear text');
		}
		if (!this.#base.pathname.endsWith('/')) this.#base.pathname += '/';
		// fetch would quote a malformed header value, token included, in its error message
		if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('EXPORT_TOKEN is missing or has characters that do not fit a header');
		this.#token = token;
		this.#log = log;
		this.#backoffMs = backoffMs;
	}

	async #get(path: string): Promise<unknown> {
		for (let attempt = 1; ; attempt++) {
			let problem: string;
			try {
				const res = await fetch(new URL(path, this.#base), {
					headers: { authorization: `Bearer ${this.#token}`, accept: 'application/json' },
					redirect: 'error',
					signal: AbortSignal.timeout(TIMEOUT_MS),
				});
				const body = await res.text();
				if (res.ok) {
					if (!res.headers.get('content-type')?.includes('json')) throw new Fatal(`${path}: the answer is not JSON`);
					try {
						return JSON.parse(body);
					} catch {
						throw new Fatal(`${path}: the answer is not valid JSON`);
					}
				}
				problem = `HTTP ${res.status}`;
				if (res.status === 401 || res.status === 403) throw new Unauthorised(`${path}: ${problem}, check EXPORT_TOKEN`);
				if (res.status < 500 && res.status !== 429) throw new Fatal(`${path}: ${problem}`);
			} catch (e) {
				if (e instanceof Fatal) throw e;
				const cause = (e as Error).cause as { code?: string; message?: string } | undefined;
				problem = cause?.code ?? cause?.message ?? (e as Error).name;
			}
			if (attempt === ATTEMPTS) throw new Fatal(`${path}: ${problem}, gave up after ${ATTEMPTS} attempts`);
			this.#log(`${path}: ${problem}, retrying`);
			await sleep(this.#backoffMs * 2 ** (attempt - 1));
		}
	}

	async trips(date: string): Promise<TripRecord[]> {
		const trips: TripRecord[] = [];
		let after: number | null = null;
		do {
			const page = tripsPage(await this.#get(`export/trips?date=${date}${after === null ? '' : `&after=${after}`}`), 'trips page');
			if (page.date !== date || page.trips.some((t) => t.runDate !== date)) throw new Error(`asked for ${date}, got trips of another date`);
			for (const t of page.trips) {
				if (t.trainNumber <= (trips.at(-1)?.trainNumber ?? -Infinity)) throw new Error(`trips of ${date} are not in ascending order`);
				trips.push(t);
			}
			// also guarantees that the loop ends
			if (page.next !== null && (!page.trips.length || page.next < trips.at(-1)!.trainNumber)) {
				throw new Error(`paging of ${date} does not advance`);
			}
			after = page.next;
		} while (after !== null);
		return trips;
	}

	async network(date: string): Promise<NetworkMinute[]> {
		const page = networkPage(await this.#get(`export/network?date=${date}`), 'network');
		if (page.date !== date || page.minutes.some((m) => serviceDay(new Date(m.ts)) !== date)) {
			throw new Error(`asked for ${date}, got network minutes of another date`);
		}
		return page.minutes.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
	}

	async stations(): Promise<StationRecord[]> {
		return stationsPage(await this.#get('export/stations'), 'stations').stations;
	}
}
/** Retrying will not help. */
class Fatal extends Error {}
/** Neither will asking for anything else. */
class Unauthorised extends Fatal {}

// ── files ────────────────────────────────────────────────────────────────────────────────────

/** gzip whose header says nothing about when and where it was made. */
export function gzip(content: string): Buffer {
	const out = gzipSync(content, { level: 9 });
	out.fill(0, 4, 8); // mtime
	out[9] = 255; // OS: unknown
	return out;
}

function readText(path: string): string | null {
	if (!existsSync(path)) return null;
	const raw = readFileSync(path);
	return (path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8');
}

/**
 * All files or, as far as a file system allows, none. A file with the same content is left alone:
 * the deflate stream of equal input can differ between zlib versions and CPUs.
 */
function writeFiles(files: readonly { path: string; content: string }[]): number {
	const pending: { tmp: string; path: string }[] = [];
	try {
		for (const { path, content } of files) {
			if (readText(path) === content) continue;
			mkdirSync(dirname(path), { recursive: true });
			const tmp = `${path}.${process.pid}.tmp`;
			pending.push({ tmp, path });
			writeFileSync(tmp, path.endsWith('.gz') ? gzip(content) : content);
		}
		for (const { tmp, path } of pending) renameSync(tmp, path);
		return pending.length;
	} finally {
		for (const { tmp } of pending) rmSync(tmp, { force: true });
	}
}

const rowCount = (csv: string | null) => (csv === null ? 0 : fromCsv(csv).length);

/** Upstream wins; stations it no longer lists keep their last known row. */
export function mergeStations(existing: string | null, upstream: readonly StationRecord[]): string {
	const rows = new Map<string, Cell[]>();
	for (const r of fromCsv(existing ?? '')) rows.set(r.code!, STATION_COLUMNS.map((c) => r[c]!));
	for (const s of upstream) rows.set(s.code, stationRow(s));
	return toCsv(
		STATION_COLUMNS,
		[...rows].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row),
	);
}

// ── thin days ────────────────────────────────────────────────────────────────────────────────

const dayType = (date: string) => ['Saturday', 'Sunday'][weekday(date) - 5] ?? 'workday';
const median = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * Compares an archived day with the days of the same type before it: trips seen, and trips with a
 * known outcome (arrived or cancelled), which drops when the collector stops during the day.
 */
export function thinDay(data: string, date: string): string | null {
	const earlier = listDays(data, 'trips').filter((d) => d < date);
	const count = (d: string) => {
		const rows = fromCsv(readText(dayFile(data, 'trips', d)) ?? '');
		return { trips: rows.length, outcomes: rows.filter((r) => r.cancelled === '1' || r.final_delay_s !== '').length };
	};
	const day = count(date);
	if (!day.trips) return earlier.length ? `no trips at all on ${date}` : null;
	const peers = earlier
		.filter((d) => d >= addDays(date, -THIN_LOOKBACK_DAYS) && dayType(d) === dayType(date))
		.slice(-8)
		.map(count);
	if (peers.length < THIN_MIN_HISTORY) return null;
	for (const what of ['trips', 'outcomes'] as const) {
		const usual = median(peers.map((p) => p[what]));
		if (day[what] < THIN_RATIO * usual) {
			return `${date} has ${day[what]} ${what === 'trips' ? 'trips' : 'trips with a known outcome'}, a ${dayType(date)} usually has ${usual}`;
		}
	}
	return null;
}

// ── main ─────────────────────────────────────────────────────────────────────────────────────

export interface ExportOptions {
	client: ExportClient;
	data: string;
	/** ascending */
	dates: readonly string[];
	now?: Date;
	log: (line: string) => void;
}

/** Returns the problems that should fail the job. One bad day does not stop the others. */
export async function exportDays({ client, data, dates, now = new Date(), log }: ExportOptions): Promise<string[]> {
	if (isSynthetic(data)) throw new Error(`${data} holds synthetic data, refusing to mix in real days`);
	const problems: string[] = [];
	const problem = (text: string) => {
		problems.push(text);
		log(`ERROR: ${text}`);
	};
	const yesterday = addDays(serviceDay(now), -1);

	for (const date of dates) {
		try {
			const trips = await client.trips(date);
			const minutes = await client.network(date);
			const path = { trips: dayFile(data, 'trips', date), stops: dayFile(data, 'stops', date), network: dayFile(data, 'network', date) };
			const stops = trips.flatMap(stopRows);
			let safe = true;
			for (const [kind, rows] of [
				['trips', trips.length],
				['stops', stops.length],
				['network', minutes.length],
			] as const) {
				const before = rowCount(readText(path[kind]));
				if (rows < MIN_REPLACE_RATIO * before) {
					safe = false;
					problem(`${date}: upstream has ${rows} ${kind} rows, the archive ${before}; kept the archived day`);
				} else if (rows < before) log(`WARNING: ${date} goes from ${before} to ${rows} ${kind} rows`);
			}
			if (safe && trips.length) {
				const changed = writeFiles([
					{ path: path.trips, content: toCsv(TRIP_COLUMNS, trips.map(tripRow)) },
					{ path: path.stops, content: toCsv(STOP_COLUMNS, stops) },
					{ path: path.network, content: toCsv(NETWORK_COLUMNS, minutes.map(networkRow)) },
				]);
				log(`${date}: ${trips.length} trips, ${stops.length} stops, ${minutes.length} minutes, ${changed} file(s) changed`);
			} else if (safe) log(`WARNING: ${date}: no trips upstream, no file written`);
		} catch (e) {
			problem(`${date}: ${(e as Error).message}`);
			if (e instanceof Unauthorised) return problems;
			continue;
		}
		const thin = thinDay(data, date);
		if (thin && date === yesterday) problem(`suspiciously thin: ${thin}`);
		else if (thin) log(`WARNING: ${thin}`);
	}

	try {
		const upstream = await client.stations();
		if (upstream.length) {
			const path = join(data, 'stations.csv');
			const changed = writeFiles([{ path, content: mergeStations(readText(path), upstream) }]);
			log(`${upstream.length} stations, ${changed} file(s) changed`);
		} else log('WARNING: no stations upstream, stations.csv left alone');
	} catch (e) {
		problem(`stations: ${(e as Error).message}`);
	}
	return problems;
}

/** The dates to export, ascending. */
export function chooseDates(args: { days?: string | undefined; date?: string | undefined }, now: Date): string[] {
	const today = serviceDay(now);
	if (args.date !== undefined) {
		if (args.days !== undefined) throw new Error('--days and --date exclude each other');
		if (!isDate(args.date) || args.date >= today) throw new Error('--date must be a finished service day, YYYY-MM-DD');
		return [args.date];
	}
	const days = Number(args.days ?? 2);
	if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error('--days must be between 1 and 60');
	return Array.from({ length: days }, (_, i) => addDays(today, i - days));
}

if (import.meta.main) {
	try {
		const { values } = parseArgs({ options: { days: { type: 'string' }, date: { type: 'string' }, data: { type: 'string' } } });
		const now = new Date();
		const problems = await exportDays({
			client: new ExportClient(process.env.EXPORT_BASE_URL ?? '', process.env.EXPORT_TOKEN?.trim() ?? '', console.log),
			data: resolve(values.data ?? join(REPO_ROOT, 'data')),
			dates: chooseDates(values, now),
			now,
			log: console.log,
		});
		if (problems.length) process.exitCode = 1;
	} catch (e) {
		console.error(`ERROR: ${(e as Error).message}`);
		process.exitCode = 1;
	}
}
