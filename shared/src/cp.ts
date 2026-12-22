/**
 * Upstream payloads. Treat every field as untrusted.
 *
 * CP travel API, the one www.cp.pt itself uses (observed 2026-12-16):
 * - Keys are published in https://www.cp.pt/fe-config.json (CpFrontendConfig).
 * - The real-time overlay of /trains/{n}/timetable/{date} IGNORES the date: any date returns the
 *   delays of the train's current or most recent run on that date's timetable. It is only valid
 *   for a run when read after that run departed and before the next one. History cannot be fetched.
 * - A finished train keeps its overlay for hours. An untracked or cancelled one has no `status`.
 * - HTTP 500 with error "SIV:TSU:10" means the train does not run on that date.
 */

export interface CpFrontendConfig {
	travelApiUrl: string;
	travelApiKey: string;
	/** x-cp-connect-id */
	xcck: string;
	/** x-cp-connect-secret */
	xccs: string;
}

export interface CpEntity {
	code: string;
	designation: string;
}

/** GET {travelApiUrl}/trains: every known train number, several entries per number when variants exist. */
export interface CpStaticTrain {
	trainNumber: number;
	trainService: CpEntity;
	trainOrigin: CpEntity;
	trainDestination: CpEntity;
}

/** GET {travelApiUrl}/stations */
export interface CpStation extends CpEntity {
	latitude: string;
	longitude: string;
	region?: string | null;
	railways?: string[];
}

/** GET {travelApiUrl}/trains/{trainNumber}/timetable/{YYYY-MM-DD} */
export interface CpTimetable {
	trainNumber: number;
	/** coarser than trainService in /trains, e.g. "Urbano" */
	serviceCode: CpEntity;
	lastStationCode?: string | null;
	/** MINUTES */
	delay?: number | null;
	/** a TrainStatus, but new values must not break the collector; absent = no real-time data */
	status?: string | null;
	hasDisruptions?: boolean | null;
	supression?: CpEntity | null;
	/** in running order */
	trainStops: CpTimetableStop[];
}

export interface CpTimetableStop {
	station: CpEntity;
	/** scheduled "HH:MM" */
	arrival?: string | null;
	departure?: string | null;
	platform?: string | null;
	/** MINUTES, rounded. Prefer ETA − arrival and ETD − departure, which are whole minutes rounded down. */
	delay?: number | null;
	/** actual or expected "HH:MM" */
	ETA?: string | null;
	ETD?: string | null;
	supression?: CpEntity | null;
}

/**
 * GET {travelApiUrl}/stations/{code}/timetable/{YYYY-MM-DD}: every train that passes on that calendar
 * date. Its delays do respect the date (observed 2026-12-22).
 */
export interface CpBoard {
	stationStops: CpBoardStop[];
}

export interface CpBoardStop {
	trainNumber: number;
	/** scheduled "HH:MM" */
	arrivalTime?: string | null;
	departureTime?: string | null;
	/** MINUTES, of the train as it is now; absent = no real-time data */
	delay?: number | null;
	/** the train does not stop here, or does not run at all */
	supression?: CpEntity | null;
}

/** GET https://comboios.live/api/vehicles: trains that are running or recently cancelled. */
export interface LiveVehicle {
	agencyId?: string;
	trainNumber: number;
	/** YYYY-MM-DD */
	runDate: string;
	/** SECONDS */
	delay: number | null;
	lastStation: string | null;
	status: string;
	hasDisruptions?: boolean | null;
	occupancy?: number | null;
	units?: string[] | null;
	service?: CpEntity;
	origin?: CpEntity;
	destination?: CpEntity;
}

export const TRAIN_STATUSES = [
	'NOT_STARTED',
	'AT_ORIGIN',
	'IN_TRANSIT',
	'NEAR_NEXT',
	'AT_STATION',
	'COMPLETED',
	'CANCELLED',
] as const;
export type TrainStatus = (typeof TRAIN_STATUSES)[number];

/** Our own status for a scheduled train that never had real-time data. Not a cancellation. */
export const UNTRACKED = 'UNTRACKED';

/** Statuses after which a train run no longer changes. */
export const FINAL_STATUSES: readonly string[] = ['COMPLETED', 'CANCELLED'];
export const RUNNING_STATUSES: readonly string[] = ['AT_ORIGIN', 'IN_TRANSIT', 'NEAR_NEXT', 'AT_STATION'];
