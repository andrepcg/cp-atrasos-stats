/** Payloads of the CP gateway, as used by joaodcp/cp-rt-worker. Treat every field as untrusted. */

export interface CpEntity {
	code: string;
	designation: string;
}

/** GET /cp/services/travel-api/trains */
export interface CpStaticTrain {
	trainNumber: number;
	trainService: CpEntity;
	trainOrigin: CpEntity;
	trainDestination: CpEntity;
}

/** GET /cp/services/travel-api/stations */
export interface CpStation extends CpEntity {
	latitude: string;
	longitude: string;
	region: string | null;
	railways: string[];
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

/** Statuses after which a train run no longer changes. */
export const FINAL_STATUSES: readonly string[] = ['COMPLETED', 'CANCELLED'];
export const RUNNING_STATUSES: readonly string[] = ['AT_ORIGIN', 'IN_TRANSIT', 'NEAR_NEXT', 'AT_STATION'];

export interface CpTrainStatus {
	trainNumber: number;
	/** YYYY-MM-DD */
	runDate: string;
	/** seconds */
	delay: number | null;
	speed?: number | null;
	occupancy?: number | null;
	lastStation: string | null;
	lastDependency?: string | null;
	latitude?: string | null;
	longitude?: string | null;
	source?: string;
	/** A TrainStatus, but new values must not break the collector. */
	status: string;
	hasDisruptions: boolean | null;
	units?: string[] | null;
}

export interface CpStop {
	arrival?: string | null;
	departure?: string | null;
	arrDelay?: number | null;
	depDelay?: number | null;
}

/** POST /cp/services/realtime-api/trains/details, body number[] → Record<trainNumber, CpTrainDetails> */
export interface CpTrainDetails {
	status: CpTrainStatus | null;
	stops: Record<string, CpStop> | null;
	platforms: Record<string, string> | null;
}
