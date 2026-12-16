/**
 * Static JSON built by pipeline/src/aggregate.ts into site/public/agg/ and fetched by the site at
 * /agg/<file>. Delays are SECONDS (integers). Rates are computed by the reader from counts.
 * "measured" = trips with a final delay (see finalDelay). on time = measured − (≥5 min late).
 */

export interface Metrics {
	/** runs seen, cancelled included */
	trips: number;
	cancelled: number;
	measured: number;
	onTime: number;
	avgDelay: number | null;
	medianDelay: number | null;
	p90Delay: number | null;
	maxDelay: number | null;
	/** additive histogram over HIST_EDGES_MIN */
	hist: number[];
}

/** agg/meta.json */
export interface MetaFile {
	generatedAt: string;
	/** true when built from generated test data; the deploy workflow refuses to publish it */
	synthetic: boolean;
	firstDate: string | null;
	lastDate: string | null;
	trips: number;
	stopObservations: number;
	services: { code: string; name: string; trips: number }[];
	/** every date from firstDate to lastDate, ascending */
	days: DayCoverage[];
}

export interface DayCoverage {
	date: string;
	/** missing: no file. partial: ticks for less than 90% of the 05:00–01:00 Lisbon
	 * window, or an outcome (arrived, cancelled, untracked) for less than 80% of the trains. */
	status: 'ok' | 'partial' | 'missing';
	trips: number;
	/** collector ticks recorded that day */
	minutes: number;
}

/** agg/overview.json — everything the first screen needs besides daily.json */
export interface OverviewFile {
	all: Metrics;
	last7: Metrics;
	last30: Metrics;
	/** previous window of the same length, for deltas; null when it has a missing day */
	prev7: Metrics | null;
	prev30: Metrics | null;
	/** rankings over the last 30 days, 10 rows each, MIN_SAMPLE applied */
	worstTrains: TrainSummary[];
	worstStations: StationSummary[];
	/** the 50 most delayed single runs ever */
	worstRuns: RunRef[];
}

export interface RunRef {
	date: string;
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	originName: string;
	destinationName: string;
	delay: number;
}

/** agg/daily.json — additive, one row per date × service, ascending */
export interface DailyFile {
	rows: DailyRow[];
}
export interface DailyRow {
	date: string;
	service: string;
	trips: number;
	cancelled: number;
	measured: number;
	sumDelay: number;
	maxDelay: number | null;
	hist: number[];
}

/**
 * agg/hourly/YYYY-MM.json — additive, columnar rows per date × service × hour of scheduled
 * departure (0–23, Lisbon). Load only the months a filter touches.
 * [date, service, hour, trips, cancelled, measured, onTime, sumDelay]
 */
export interface HourlyFile {
	month: string;
	rows: HourlyRow[];
}
export type HourlyRow = [
	date: string,
	service: string,
	hour: number,
	trips: number,
	cancelled: number,
	measured: number,
	onTime: number,
	sumDelay: number,
];

/** agg/trains/index.json — every train number ever seen */
export interface TrainsFile {
	trains: TrainSummary[];
}
export interface TrainSummary extends Omit<Metrics, 'hist'> {
	trainNumber: number;
	serviceCode: string;
	serviceName: string;
	originCode: string;
	originName: string;
	destinationCode: string;
	destinationName: string;
	/** most recent schedule, "HH:MM" */
	departure: string | null;
	arrival: string | null;
	lastDate: string;
}

/** agg/trains/<trainNumber>.json */
export interface TrainFile {
	info: TrainSummary;
	hist: number[];
	/** newest first */
	runs: { date: string; status: string; delay: number | null; maxDelay: number | null }[];
	/** stops of the most recent schedule, in order, with statistics over all runs */
	stops: {
		code: string;
		name: string;
		arrival: string | null;
		departure: string | null;
		measured: number;
		avgDelay: number | null;
		medianDelay: number | null;
		p90Delay: number | null;
	}[];
	/** index 0 = Monday */
	weekdays: Omit<Metrics, 'hist'>[];
}

/**
 * Station metrics count STOPS, judged by arrival delay (departure delay at the origin), and only
 * those of COMPLETED trains are measured, because stops not reached yet hold forecasts.
 * `trips` = scheduled stops, those of cancelled trains included.
 */
export interface StationSummary extends Omit<Metrics, 'hist'> {
	code: string;
	name: string;
	lat: number | null;
	lon: number | null;
}

/** agg/stations/index.json — stations with at least one scheduled stop */
export interface StationsFile {
	stations: StationSummary[];
}

/** agg/stations/<code>.json */
export interface StationFile {
	info: StationSummary;
	hist: number[];
	/** index = hour 0–23 of the scheduled time */
	hours: Omit<Metrics, 'hist'>[];
	/** index 0 = Monday */
	weekdays: Omit<Metrics, 'hist'>[];
	/** ascending */
	days: { date: string; trips: number; cancelled: number; measured: number; onTime: number; avgDelay: number | null }[];
	/** trains that stop here, worst average first, at least MIN_SAMPLE measurements, up to 50 */
	trains: {
		trainNumber: number;
		serviceName: string;
		originName: string;
		destinationName: string;
		time: string | null;
		measured: number;
		onTime: number;
		avgDelay: number | null;
	}[];
}

/** agg/routes.json — one row per origin → destination × service */
export interface RoutesFile {
	routes: RouteSummary[];
}
export interface RouteSummary extends Omit<Metrics, 'hist'> {
	originCode: string;
	originName: string;
	destinationCode: string;
	destinationName: string;
	serviceCode: string;
	serviceName: string;
	/** distinct train numbers */
	trains: number;
}

/** agg/days/YYYY-MM-DD.json */
export interface DayFile {
	date: string;
	coverage: DayCoverage;
	all: Metrics;
	trips: {
		trainNumber: number;
		serviceCode: string;
		serviceName: string;
		originName: string;
		destinationName: string;
		departure: string | null;
		arrival: string | null;
		status: string;
		delay: number | null;
		maxDelay: number | null;
	}[];
	/** network state sampled every 5 min */
	network: { ts: string; running: number; medianDelay: number | null; delayed5: number }[];
}
