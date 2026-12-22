import type { NetworkMinute, StationRecord, TripRecord } from './records.ts';

/** GET /api/today — public, cached 60 s. Delays in seconds. */
export interface TodayResponse {
	/** service day, see serviceDay() */
	runDate: string;
	/** UTC ISO of the last successful tick */
	updatedAt: string;
	/** null while the live feed is down, like everything else about running trains */
	running: number | null;
	completed: number;
	cancelled: number;
	notStarted: number;
	/** running trains only */
	avgDelay: number | null;
	medianDelay: number | null;
	maxDelay: number | null;
	/** running trains at least 5 min late */
	delayed5: number | null;
	/** up to 10 most delayed running trains, worst first */
	worst: TodayTrain[];
	byService: { code: string; name: string; running: number | null; avgDelay: number | null; delayed5: number | null; cancelled: number }[];
	/** one point per 15 min since the service day started, none while the live feed is down */
	series: { ts: string; running: number; medianDelay: number | null; delayed5: number }[];
}

export interface TodayTrain {
	trainNumber: number;
	serviceName: string;
	originName: string;
	destinationName: string;
	delay: number;
	status: string;
	lastStationCode: string | null;
}

/** GET /api/health — public. 200 when ok, 503 otherwise. No upstream error text. */
export interface HealthResponse {
	ok: boolean;
	lastSuccess: string | null;
	lastAttempt: string | null;
	consecutiveFailures: number;
	/** HTTP status of the last failing CP call, null when it was not an HTTP failure */
	lastUpstreamStatus: number | null;
	/** last time it was known which trains are running */
	lastLiveSuccess: string | null;
	/** comboios.live is down, and CP's station boards take its place */
	liveFallback: boolean;
}

/**
 * GET /export/trips?date=YYYY-MM-DD&after=<trainNumber>&limit=<1..500, default 200>
 * Bearer EXPORT_TOKEN. Ordered by trainNumber; follow `next` until it is null.
 */
export interface ExportTripsResponse {
	date: string;
	trips: TripRecord[];
	next: number | null;
}

/** GET /export/network?date=YYYY-MM-DD (service day). Bearer EXPORT_TOKEN. */
export interface ExportNetworkResponse {
	date: string;
	minutes: NetworkMinute[];
}

/** GET /export/stations. Bearer EXPORT_TOKEN. */
export interface ExportStationsResponse {
	stations: StationRecord[];
}

export interface ErrorResponse {
	error: string;
}
