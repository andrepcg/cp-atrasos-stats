/** Every SQL statement of the Worker. Values only ever travel as bound parameters. */
import type { NetworkMinute, StationRecord, StopRecord } from '@cp/shared';
import type { StoredTrip } from './collect.ts';

/** Receives the billing figures of a query. */
export type Meter = (meta: D1Meta) => void;

export type StateKey = 'roster' | 'live' | 'today' | 'health';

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

/** Column order of the JSON arrays given to json_each; must match tripValues. */
const TRIP_FIELDS = [
	'run_date',
	'train_number',
	'service_code',
	'service_name',
	'origin_code',
	'origin_name',
	'destination_code',
	'destination_name',
	'status',
	'delay',
	'max_delay',
	'has_disruptions',
	'occupancy',
	'units_json',
	'stops_json',
	'first_seen',
	'last_seen',
	'finalized_at',
] as const;

function tripValues(t: StoredTrip): unknown[] {
	return [
		t.runDate,
		t.trainNumber,
		t.serviceCode,
		t.serviceName,
		t.originCode,
		t.originName,
		t.destinationCode,
		t.destinationName,
		t.status,
		t.delay,
		t.maxDelay,
		t.hasDisruptions ? 1 : 0,
		t.occupancy,
		t.units,
		t.stops,
		t.firstSeen,
		t.lastSeen,
		t.finalizedAt,
	];
}

// first_seen stays as inserted and max_delay only grows, whatever a concurrent tick believed.
const UPSERT_TRIPS = `
INSERT INTO trips (${TRIP_FIELDS.join(', ')})
SELECT ${TRIP_FIELDS.map((_, i) => `value ->> ${i}`).join(', ')} FROM json_each(?1) WHERE true
ON CONFLICT (run_date, train_number) DO UPDATE SET
	${TRIP_FIELDS.slice(2)
		.filter((f) => f !== 'first_seen' && f !== 'max_delay')
		.map((f) => `${f} = excluded.${f}`)
		.join(', ')},
	max_delay = max(ifnull(excluded.max_delay, trips.max_delay), ifnull(trips.max_delay, excluded.max_delay))
WHERE excluded.last_seen >= trips.last_seen`;

export function writeTrips(db: D1Database, trips: readonly StoredTrip[]): D1PreparedStatement {
	return db.prepare(UPSERT_TRIPS).bind(JSON.stringify(trips.map(tripValues)));
}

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
	finalized_at: string | null;
}

export const tripKey = (run: string, trainNumber: number) => `${run}/${trainNumber}`;

/** The stored rows of exactly these runs: one primary-key lookup each. */
export async function readTrips(db: D1Database, keys: readonly [run: string, trainNumber: number][], meter?: Meter): Promise<Map<string, StoredTrip>> {
	if (!keys.length) return new Map();
	const { results, meta } = await db
		.prepare(
			`SELECT ${TRIP_FIELDS.map((f) => `t.${f}`).join(', ')} FROM json_each(?1) k
			CROSS JOIN trips t ON t.run_date = k.value ->> 0 AND t.train_number = k.value ->> 1`,
		)
		.bind(JSON.stringify(keys))
		.all<TripDbRow>();
	meter?.(meta);
	return new Map(results.map((r) => [tripKey(r.run_date, r.train_number), { ...plainFields(r), ...jsonFields(r) }]));
}

const jsonFields = (r: TripDbRow) => ({
	units: JSON.parse(r.units_json) as string[],
	stops: JSON.parse(r.stops_json) as StopRecord[],
	finalizedAt: r.finalized_at,
});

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
		.prepare(`SELECT ${TRIP_FIELDS.join(', ')} FROM trips WHERE run_date = ?1 AND train_number > ?2 ORDER BY train_number LIMIT ?3`)
		.bind(date, after, limit + 1)
		.all<TripDbRow>();
	const page = results.slice(0, limit);
	return {
		trips: page.map((r) => `${JSON.stringify(plainFields(r)).slice(0, -1)},"units":${r.units_json},"stops":${r.stops_json}}`),
		next: results.length > limit ? page.at(-1)!.train_number : null,
	};
}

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
