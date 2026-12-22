/** Normalised records: what the collector stores, the Worker exports and git archives. */

/** One stop of a train run, in running order. Stored as an array in trips.stops_json. */
export interface StopRecord {
	/** station code, e.g. "94-2006" */
	code: string;
	/** scheduled "HH:MM", Lisbon wall clock; null at the origin */
	arr: string | null;
	/** scheduled "HH:MM"; null at the destination */
	dep: string | null;
	/** seconds; null = never reported */
	arrDelay: number | null;
	depDelay: number | null;
	platform: string | null;
}

/** One train on one run date. Key: (runDate, trainNumber). */
export interface TripRecord {
	runDate: string;
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	originCode: string;
	originName: string;
	destinationCode: string;
	destinationName: string;
	/** last status reported by CP, or UNTRACKED when a scheduled train never had real-time data */
	status: string;
	/** last trip-level delay reported, seconds */
	delay: number | null;
	/** highest trip-level delay seen, seconds */
	maxDelay: number | null;
	hasDisruptions: boolean;
	occupancy: number | null;
	units: string[];
	stops: StopRecord[];
	/** UTC ISO timestamps of our own observations */
	firstSeen: string;
	lastSeen: string;
}

export interface StationRecord {
	code: string;
	name: string;
	lat: number;
	lon: number;
	railways: string[];
}

/** One collector tick. */
export interface NetworkMinute {
	/** UTC ISO, floored to the minute */
	ts: string;
	/** null while the live feed was down */
	running: number | null;
	cancelled: number;
	/** delays of RUNNING trains, seconds */
	avgDelay: number | null;
	medianDelay: number | null;
	p90Delay: number | null;
	maxDelay: number | null;
	/** running trains at least 5 min late, null while the live feed was down */
	delayed5: number | null;
}

/**
 * Delay a trip is judged by, in seconds: arrival delay at the destination when CP reported it,
 * otherwise the last trip-level delay. Only COMPLETED trips count, because until then the arrival
 * is a forecast. Null = not measured.
 */
export function finalDelay(t: Pick<TripRecord, 'status' | 'delay' | 'stops' | 'destinationCode'>): number | null {
	if (t.status !== 'COMPLETED') return null;
	const last = t.stops.findLast((s) => s.code === t.destinationCode) ?? t.stops.at(-1);
	return last?.arrDelay ?? t.delay;
}

/** data/trips/YYYY/YYYY-MM-DD.csv, sorted by train_number. Booleans are 0/1, missing is empty. */
export const TRIP_COLUMNS = [
	'run_date',
	'train_number',
	'service_code',
	'service_name',
	'origin_code',
	'origin_name',
	'destination_code',
	'destination_name',
	'scheduled_departure',
	'scheduled_arrival',
	'status',
	'cancelled',
	'final_delay_s',
	'origin_delay_s',
	'max_delay_s',
	'has_disruptions',
	'occupancy',
	'units',
	'stops_total',
	'stops_observed',
	'first_seen',
	'last_seen',
] as const;

/** data/stops/YYYY/YYYY-MM-DD.csv.gz, sorted by train_number, seq. seq starts at 1. */
export const STOP_COLUMNS = [
	'run_date',
	'train_number',
	'seq',
	'station_code',
	'scheduled_arrival',
	'scheduled_departure',
	'arr_delay_s',
	'dep_delay_s',
	'platform',
] as const;

/** data/network/YYYY/YYYY-MM-DD.csv.gz, sorted by ts. The file date is the SERVICE day. */
export const NETWORK_COLUMNS = [
	'ts',
	'running',
	'cancelled',
	'avg_delay_s',
	'median_delay_s',
	'p90_delay_s',
	'max_delay_s',
	'delayed_5m',
] as const;

/** data/stations.csv, sorted by code. railways is "|"-separated. */
export const STATION_COLUMNS = ['code', 'name', 'lat', 'lon', 'railways'] as const;

export type Cell = string | number | null;

export function tripRow(t: TripRecord): Cell[] {
	const first = t.stops[0];
	const last = t.stops.at(-1);
	return [
		t.runDate,
		t.trainNumber,
		t.serviceCode,
		t.serviceName,
		t.originCode,
		t.originName,
		t.destinationCode,
		t.destinationName,
		first?.dep ?? first?.arr ?? null,
		last?.arr ?? last?.dep ?? null,
		t.status,
		t.status === 'CANCELLED' ? 1 : 0,
		finalDelay(t),
		first?.depDelay ?? null,
		t.maxDelay,
		t.hasDisruptions ? 1 : 0,
		t.occupancy,
		t.units.join('|'),
		t.stops.length,
		t.stops.filter((s) => s.arrDelay !== null || s.depDelay !== null).length,
		t.firstSeen,
		t.lastSeen,
	];
}

export function stopRows(t: TripRecord): Cell[][] {
	return t.stops.map((s, i) => [t.runDate, t.trainNumber, i + 1, s.code, s.arr, s.dep, s.arrDelay, s.depDelay, s.platform]);
}

export function networkRow(n: NetworkMinute): Cell[] {
	return [n.ts, n.running, n.cancelled, n.avgDelay, n.medianDelay, n.p90Delay, n.maxDelay, n.delayed5];
}

export function stationRow(s: StationRecord): Cell[] {
	return [s.code, s.name, s.lat, s.lon, s.railways.join('|')];
}
