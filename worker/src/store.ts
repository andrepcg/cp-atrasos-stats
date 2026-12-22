/** Every SQL statement of the Worker. Values only ever travel as bound parameters. */
import { RUNNING_STATUSES, UNTRACKED, type NetworkMinute, type StationRecord, type StopRecord } from '@cp/shared';
import type { OpenRun } from './boards.ts';
import type { ListedTrain, Service } from './cp.ts';
import type { Vehicle } from './live.ts';
import type { NewRun, Run } from './rules.ts';

/** Receives the billing figures of a query. */
export type Meter = (meta: D1Meta) => void;

// ---------------------------------------------------------------- state

export type StateKey = 'memory' | 'keys' | 'live' | 'today' | 'boards';

/** False when this tick, or a later one, already ran: cron delivers at least once and not always in order. */
export async function claimTick(db: D1Database, iso: string, meter?: Meter): Promise<boolean> {
	const { results, meta } = await db
		.prepare(
			`INSERT INTO state (key, value_json, updated_at) VALUES ('tick', 'null', ?1)
			ON CONFLICT (key) DO UPDATE SET updated_at = excluded.updated_at WHERE excluded.updated_at > state.updated_at
			RETURNING key`,
		)
		.bind(iso)
		.all();
	meter?.(meta);
	return results.length > 0;
}

export async function readState(db: D1Database, keys: readonly StateKey[], meter?: Meter): Promise<Partial<Record<StateKey, string>>> {
	const { results, meta } = await db
		.prepare('SELECT key, value_json FROM state WHERE key IN (SELECT value FROM json_each(?1))')
		.bind(JSON.stringify(keys))
		.all<{ key: StateKey; value_json: string }>();
	meter?.(meta);
	return Object.fromEntries(results.map((r) => [r.key, r.value_json]));
}

/** Two ticks may overlap: the older one never overwrites the newer one. */
export function writeState(db: D1Database, values: Partial<Record<StateKey, string>>, iso: string): D1PreparedStatement {
	const entries = Object.entries(values);
	const rows = entries.map((_, i) => `(?${i * 2 + 2}, ?${i * 2 + 3}, ?1)`).join(', ');
	return db
		.prepare(
			`INSERT INTO state (key, value_json, updated_at) VALUES ${rows}
			ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
			WHERE excluded.updated_at >= state.updated_at`,
		)
		.bind(iso, ...entries.flat());
}

// ---------------------------------------------------------------- roster

export interface RosterEntry {
	trainNumber: number;
	services: Service[];
	fails: number;
	/** last run date that is settled for this number */
	day: string | null;
	/** see migrations/0002 */
	liveDay: string | null;
	settled: string | null;
}

/** Takes over CP's list. Unchanged entries cost no write. */
export function writeRoster(db: D1Database, trains: readonly ListedTrain[]): D1PreparedStatement[] {
	const json = JSON.stringify(trains.map((t) => [t.trainNumber, t.services]));
	return [
		db
			.prepare(
				`INSERT INTO roster (train_number, services_json) SELECT value ->> 0, value -> 1 FROM json_each(?1) WHERE true
				ON CONFLICT (train_number) DO UPDATE SET services_json = excluded.services_json
				WHERE services_json IS NOT excluded.services_json`,
			)
			.bind(json),
		db.prepare('DELETE FROM roster WHERE train_number NOT IN (SELECT value ->> 0 FROM json_each(?1))').bind(json),
	];
}

/**
 * Notes the trains that are running. Ones that are not in CP's list get into the roster this way, and
 * ones CP said would not run today are asked about again.
 */
export function addToRoster(db: D1Database, vehicles: readonly Vehicle[]): D1PreparedStatement {
	const rows = vehicles
		.filter((v) => v.service.code)
		.map((v) => [v.trainNumber, [[v.service.code, v.service.name]], RUNNING_STATUSES.includes(v.status) ? v.run : null]);
	return db
		.prepare(
			`INSERT INTO roster (train_number, services_json, live_day) SELECT value ->> 0, value -> 1, value ->> 2 FROM json_each(?1) WHERE true
			ON CONFLICT (train_number) DO UPDATE SET live_day = excluded.live_day,
				day = CASE WHEN roster.day = excluded.live_day AND NOT EXISTS (
					SELECT 1 FROM trips WHERE run_date = excluded.live_day AND trips.train_number = roster.train_number
				) THEN NULL ELSE roster.day END
			WHERE excluded.live_day > ifnull(roster.live_day, '')`,
		)
		.bind(JSON.stringify(rows));
}

/** Where a number without a known departure time goes in the queue: after the first trains of the day. */
const UNKNOWN_DEPARTURE = 5 * 60 + 30;

/**
 * Numbers whose timetable for `date` is still to be fetched: trains the live feed shows first, then
 * by usual departure. In the small hours only those that usually depart before the service day starts.
 */
export async function readRoster(
	db: D1Database,
	o: { date: string; smallHours: boolean; running: readonly number[]; tick: number; limit: number },
	meter?: Meter,
): Promise<RosterEntry[]> {
	const { results, meta } = await db
		.prepare(
			`SELECT train_number, services_json, fails, day, live_day, settled FROM roster
			WHERE day IS NOT ?1 AND retry <= ?2 ${o.smallHours ? 'AND dep < 240' : ''}
			ORDER BY train_number IN (SELECT value FROM json_each(?3)) DESC,
				CASE WHEN dep IS NULL THEN ${UNKNOWN_DEPARTURE} WHEN dep < 240 THEN dep + 1440 ELSE dep END,
				train_number
			LIMIT ?4`,
		)
		.bind(o.date, o.tick, JSON.stringify(o.running), o.limit)
		.all<{ train_number: number; services_json: string; fails: number; day: string | null; live_day: string | null; settled: string | null }>();
	meter?.(meta);
	return results.map((r) => ({
		trainNumber: r.train_number,
		services: JSON.parse(r.services_json) as Service[],
		fails: r.fails,
		day: r.day,
		liveDay: r.live_day,
		settled: r.settled,
	}));
}

export interface RosterUpdate {
	trainNumber: number;
	/** null = still open */
	day: string | null;
	/** null = keep */
	dep: number | null;
	fails: number;
	retry: number;
	/** there is, or may be, a new run: what CP said after the previous one no longer counts */
	forget: boolean;
}

export function updateRoster(db: D1Database, updates: readonly RosterUpdate[]): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE roster SET day = coalesce(v.value ->> 1, day), dep = coalesce(v.value ->> 2, dep), fails = v.value ->> 3, retry = v.value ->> 4,
				settled = CASE WHEN v.value ->> 5 THEN NULL ELSE settled END
			FROM json_each(?1) v WHERE train_number = v.value ->> 0`,
		)
		.bind(JSON.stringify(updates.map((u) => [u.trainNumber, u.day, u.dep, u.fails, u.retry, u.forget ? 1 : 0])));
}

export function writeSettled(db: D1Database, runs: readonly { trainNumber: number; signature: string | null }[]): D1PreparedStatement {
	return db
		.prepare('UPDATE roster SET settled = v.value ->> 1 FROM json_each(?1) v WHERE train_number = v.value ->> 0')
		.bind(JSON.stringify(runs.map((r) => [r.trainNumber, r.signature])));
}

// ---------------------------------------------------------------- trips

/** Columns that timetable answers change, in the order of `changing`. */
const CHANGING = ['status', 'delay', 'max_delay', 'has_disruptions', 'occupancy', 'stops_json', 'due', 'reads', 'misses', 'last_seen'] as const;
const changing = (t: Run, iso: string): unknown[] => [
	t.status,
	t.delay,
	t.maxDelay,
	t.hasDisruptions ? 1 : 0,
	t.occupancy,
	JSON.stringify(t.stops),
	t.due,
	t.reads,
	t.misses,
	iso,
];

const FIXED = [
	'run_date',
	'train_number',
	'service_code',
	'service_name',
	'origin_code',
	'origin_name',
	'destination_code',
	'destination_name',
	'dep_at',
	'arr_at',
	'overlay',
	'first_seen',
] as const;

const INSERT_TRIPS = `
INSERT INTO trips (${[...FIXED, ...CHANGING].join(', ')})
SELECT ${[...FIXED, ...CHANGING].map((_, i) => `value ->> ${i}`).join(', ')} FROM json_each(?1) WHERE true
ON CONFLICT (run_date, train_number) DO NOTHING`;

/** A run that is already there has more history than a new one: it stays as it is. */
export function insertTrips(db: D1Database, runs: readonly NewRun[], iso: string): D1PreparedStatement {
	const rows = runs.map((t) => [
		t.runDate,
		t.trainNumber,
		t.serviceCode,
		t.serviceName,
		t.originCode,
		t.originName,
		t.destinationCode,
		t.destinationName,
		t.depAt,
		t.arrAt,
		t.overlay,
		iso,
		...changing(t, iso),
	]);
	return db.prepare(INSERT_TRIPS).bind(JSON.stringify(rows));
}

const UPDATE_TRIPS = `
UPDATE trips SET ${CHANGING.map((f, i) => `${f} = v.value ->> ${i + 2}`).join(', ')}
FROM json_each(?1) v
WHERE run_date = v.value ->> 0 AND train_number = v.value ->> 1 AND trips.due IS NOT NULL AND last_seen <= v.value ->> ${CHANGING.length + 1}`;

/** A settled run is never reopened, and an older tick never overwrites a newer one. */
export function updateTrips(db: D1Database, runs: readonly Run[], iso: string): D1PreparedStatement {
	return db.prepare(UPDATE_TRIPS).bind(JSON.stringify(runs.map((t) => [t.runDate, t.trainNumber, ...changing(t, iso)])));
}

export function postponeTrips(db: D1Database, trips: readonly { runDate: string; trainNumber: number; due: number }[]): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE trips SET due = v.value ->> 2 FROM json_each(?1) v
			WHERE run_date = v.value ->> 0 AND train_number = v.value ->> 1 AND trips.due IS NOT NULL`,
		)
		.bind(JSON.stringify(trips.map((t) => [t.runDate, t.trainNumber, t.due])));
}

/** Runs to ask CP about, longest waiting first, whatever their run date. */
export async function readDue(db: D1Database, tick: number, limit: number, meter?: Meter): Promise<Run[]> {
	const { results, meta } = await db
		.prepare(
			`SELECT run_date, train_number, destination_code, dep_at, arr_at, overlay, ${CHANGING.join(', ')}
			FROM trips WHERE due IS NOT NULL AND due <= ?1 ORDER BY due LIMIT ?2`,
		)
		.bind(tick, limit)
		.all<TripDbRow & { dep_at: number; arr_at: number; overlay: string | null; due: number; reads: number; misses: number }>();
	meter?.(meta);
	return results.map((r) => ({
		runDate: r.run_date,
		trainNumber: r.train_number,
		destinationCode: r.destination_code,
		status: r.status,
		delay: r.delay,
		maxDelay: r.max_delay,
		hasDisruptions: r.has_disruptions === 1,
		occupancy: r.occupancy,
		stops: JSON.parse(r.stops_json) as StopRecord[],
		depAt: r.dep_at,
		arrAt: r.arr_at,
		due: r.due,
		overlay: r.overlay,
		reads: r.reads,
		misses: r.misses,
	}));
}

/**
 * Adds what only the live feed knows: the highest delay in seconds, units, occupancy and
 * cancellations. A row is written only when one of those, or its status, says something new.
 * Settled runs stay as they are, except that a train without any data may turn out cancelled.
 */
const UPDATE_LIVE = `
UPDATE trips SET
	status = v.status,
	delay = coalesce(v.delay, trips.delay),
	max_delay = CASE WHEN v.seen IS NULL THEN max_delay ELSE max(v.seen, ifnull(max_delay, v.seen)) END,
	has_disruptions = max(has_disruptions, v.disruptions),
	occupancy = coalesce(v.occupancy, trips.occupancy),
	units_json = ifnull(v.units, units_json),
	last_seen = ?2
FROM (
	SELECT value ->> 0 AS run, value ->> 1 AS number, value ->> 2 AS status, value ->> 3 AS delay,
		CASE WHEN value ->> 2 <> 'CANCELLED' THEN value ->> 3 END AS seen,
		value ->> 4 AS disruptions, value ->> 5 AS occupancy, value ->> 6 AS units
	FROM json_each(?1)
) v
WHERE run_date = v.run AND train_number = v.number AND last_seen <= ?2
	AND (due IS NOT NULL OR (trips.status = '${UNTRACKED}' AND v.status = 'CANCELLED'))
	AND (
		v.seen > ifnull(max_delay, -1e9)
		OR v.disruptions > has_disruptions
		OR ifnull(v.occupancy <> ifnull(trips.occupancy, -1), 0)
		OR ifnull(v.units <> units_json, 0)
		OR (v.status <> trips.status AND (v.status IN ('CANCELLED', 'COMPLETED') OR trips.status IN ('NOT_STARTED', 'CANCELLED')))
	)`;

export function updateFromLive(db: D1Database, vehicles: readonly Vehicle[], iso: string): D1PreparedStatement {
	const rows = vehicles.map((v) => [
		v.run,
		v.trainNumber,
		v.status,
		v.delay,
		v.hasDisruptions ? 1 : 0,
		v.occupancy,
		v.units.length ? JSON.stringify(v.units) : null,
	]);
	return db.prepare(UPDATE_LIVE).bind(JSON.stringify(rows), iso);
}

/** DayCount[]; scheduled trains that have not departed yet count as not started, those between departure and arrival as under way */
export function countDay(db: D1Database, date: string, tick: number): D1PreparedStatement {
	return db
		.prepare(
			`SELECT service_code AS code, service_name AS name, sum(status = 'COMPLETED') AS completed,
				sum(status = 'CANCELLED') AS cancelled, sum(status = 'NOT_STARTED' AND dep_at > ?2) AS notStarted,
				sum(status <> 'CANCELLED' AND dep_at <= ?2 AND arr_at > ?2) AS underway
			FROM trips WHERE run_date = ?1 GROUP BY service_code, service_name`,
		)
		.bind(date, tick);
}

/** OpenRun[] of the service day `date`, and of the small hours after it */
export function readOpenRuns(db: D1Database, date: string, tick: number): D1PreparedStatement {
	return db
		.prepare(
			`SELECT train_number AS trainNumber, run_date AS runDate, service_code AS serviceCode, service_name AS serviceName,
				origin_name AS originName, destination_name AS destinationName, arr_at AS arrAt
			FROM trips WHERE run_date >= ?1 AND dep_at <= ?2 AND due IS NOT NULL AND status <> 'CANCELLED'`,
		)
		.bind(date, tick);
}

const EXPORTED = [
	...FIXED.filter((f) => f !== 'dep_at' && f !== 'arr_at' && f !== 'overlay'),
	...CHANGING.filter((f) => f !== 'due' && f !== 'reads' && f !== 'misses'),
	'units_json',
] as const;

interface TripDbRow {
	run_date: string;
	train_number: number;
	service_code: string;
	service_name: string;
	origin_code: string;
	origin_name: string;
	destination_code: string;
	destination_name: string;
	status: string;
	delay: number | null;
	max_delay: number | null;
	has_disruptions: number;
	occupancy: number | null;
	units_json: string;
	stops_json: string;
	first_seen: string;
	last_seen: string;
}

const plainFields = (r: TripDbRow) => ({
	runDate: r.run_date,
	trainNumber: r.train_number,
	serviceCode: r.service_code,
	serviceName: r.service_name,
	originCode: r.origin_code,
	originName: r.origin_name,
	destinationCode: r.destination_code,
	destinationName: r.destination_name,
	status: r.status,
	delay: r.delay,
	maxDelay: r.max_delay,
	hasDisruptions: r.has_disruptions === 1,
	occupancy: r.occupancy,
	firstSeen: r.first_seen,
	lastSeen: r.last_seen,
});

/**
 * One export page as ready JSON text (TripRecord each). The stored JSON columns are spliced in as
 * they are: parsing and re-serialising 500 stop lists would not fit the CPU limit.
 */
export async function exportTrips(db: D1Database, date: string, after: number, limit: number): Promise<{ trips: string[]; next: number | null }> {
	const { results } = await db
		.prepare(`SELECT ${EXPORTED.join(', ')} FROM trips WHERE run_date = ?1 AND train_number > ?2 ORDER BY train_number LIMIT ?3`)
		.bind(date, after, limit + 1)
		.all<TripDbRow>();
	const page = results.slice(0, limit);
	return {
		trips: page.map((r) => `${JSON.stringify(plainFields(r)).slice(0, -1)},"units":${r.units_json},"stops":${r.stops_json}}`),
		next: results.length > limit ? page.at(-1)!.train_number : null,
	};
}

// ---------------------------------------------------------------- network and stations

export function writeNetwork(db: D1Database, n: NetworkMinute): D1PreparedStatement {
	return db
		.prepare(
			`INSERT OR REPLACE INTO network_minute (ts, running, cancelled, avg_delay, median_delay, p90_delay, max_delay, delayed_5m)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
		)
		.bind(n.ts, n.running, n.cancelled, n.avgDelay, n.medianDelay, n.p90Delay, n.maxDelay, n.delayed5);
}

/** Minutes in [from, to), both UTC ISO. */
export async function readNetwork(db: D1Database, from: string, to: string): Promise<NetworkMinute[]> {
	const { results } = await db
		.prepare(
			`SELECT ts, running, cancelled, avg_delay AS avgDelay, median_delay AS medianDelay, p90_delay AS p90Delay,
				max_delay AS maxDelay, delayed_5m AS delayed5
			FROM network_minute WHERE ts >= ?1 AND ts < ?2 ORDER BY ts`,
		)
		.bind(from, to)
		.all<NetworkMinute>();
	return results;
}

export function writeStations(db: D1Database, stations: readonly StationRecord[]): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO stations (code, name, lat, lon, railways_json)
			SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4 FROM json_each(?1) WHERE true
			ON CONFLICT (code) DO UPDATE SET name = excluded.name, lat = excluded.lat, lon = excluded.lon, railways_json = excluded.railways_json
			WHERE (name, lat, lon, railways_json) IS NOT (excluded.name, excluded.lat, excluded.lon, excluded.railways_json)`,
		)
		.bind(JSON.stringify(stations.map((s) => [s.code, s.name, s.lat, s.lon, s.railways])));
}

export async function readStations(db: D1Database): Promise<StationRecord[]> {
	const { results } = await db
		.prepare('SELECT code, name, lat, lon, railways_json FROM stations ORDER BY code')
		.all<{ code: string; name: string; lat: number; lon: number; railways_json: string }>();
	return results.map(({ railways_json, ...s }) => ({ ...s, railways: JSON.parse(railways_json) as string[] }));
}
