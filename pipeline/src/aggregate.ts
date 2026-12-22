/**
 * Rebuilds every file in shared/src/agg.ts, plus a parquet copy of the archive, from the CSVs.
 *   node pipeline/src/aggregate.ts [--data data] [--out site/public/agg] [--parquet .dataset]
 */
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import {
	addDays,
	emptyHist,
	HIST_EDGES_MIN,
	lisbonTime,
	MIN_SAMPLE,
	NETWORK_COLUMNS,
	ON_TIME_LIMIT_S,
	STATION_COLUMNS,
	STOP_COLUMNS,
	TRIP_COLUMNS,
	type DailyFile,
	type DailyRow,
	type DayCoverage,
	type DayFile,
	type HourlyFile,
	type HourlyRow,
	type MetaFile,
	type Metrics,
	type OverviewFile,
	type RouteSummary,
	type RoutesFile,
	type RunRef,
	type StationFile,
	type StationsFile,
	type StationSummary,
	type TrainFile,
	type TrainsFile,
	type TrainSummary,
} from '@cp/shared';
import { dayFile, isSynthetic, listDays, REPO_ROOT, type DayKind } from './archive.ts';

/** Cloudflare static assets: 20,000 files per deploy on the free plan, 25 MiB each. */
const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** A day on which the outcome of less than this share of the trains is known is "partial", too. */
const FULL_OUTCOMES = 0.8;
/** A day with ticks for less than this share of its window is "partial". */
const FULL_COVERAGE = 0.9;
const RANKING_ROWS = 10;
const WORST_RUNS = 50;
const STATION_TRAINS = 50;

/** Subfolders of the output. Everything in them, and nothing outside of them, may be deleted as stale. */
const DIRS = ['hourly', 'trains', 'stations', 'days'] as const;
/** Inside the output folder, so that moving files is a rename, and ignored by git like the rest. */
const STAGING = '.next';

/** Station codes become file names. "index" would overwrite the list of stations. */
const SAFE_CODE = `(regexp_full_match(station_code, '[A-Za-z0-9-]{1,32}') AND lower(station_code) <> 'index')`;

type Counts = Omit<Metrics, 'hist'>;
const NO_COUNTS: Counts = {
	trips: 0,
	cancelled: 0,
	measured: 0,
	onTime: 0,
	avgDelay: null,
	medianDelay: null,
	p90Delay: null,
	maxDelay: null,
};

const TRIP_TYPES: Record<(typeof TRIP_COLUMNS)[number], string> = {
	run_date: 'DATE',
	train_number: 'INTEGER',
	service_code: 'VARCHAR',
	service_name: 'VARCHAR',
	origin_code: 'VARCHAR',
	origin_name: 'VARCHAR',
	destination_code: 'VARCHAR',
	destination_name: 'VARCHAR',
	scheduled_departure: 'VARCHAR',
	scheduled_arrival: 'VARCHAR',
	status: 'VARCHAR',
	cancelled: 'BOOLEAN',
	final_delay_s: 'INTEGER',
	origin_delay_s: 'INTEGER',
	max_delay_s: 'INTEGER',
	has_disruptions: 'BOOLEAN',
	occupancy: 'INTEGER',
	units: 'VARCHAR',
	stops_total: 'SMALLINT',
	stops_observed: 'SMALLINT',
	first_seen: 'TIMESTAMPTZ',
	last_seen: 'TIMESTAMPTZ',
};
const STOP_TYPES: Record<(typeof STOP_COLUMNS)[number], string> = {
	run_date: 'DATE',
	train_number: 'INTEGER',
	seq: 'SMALLINT',
	station_code: 'VARCHAR',
	scheduled_arrival: 'VARCHAR',
	scheduled_departure: 'VARCHAR',
	arr_delay_s: 'INTEGER',
	dep_delay_s: 'INTEGER',
	platform: 'VARCHAR',
};
const NETWORK_TYPES: Record<(typeof NETWORK_COLUMNS)[number], string> = {
	ts: 'TIMESTAMPTZ',
	running: 'INTEGER',
	cancelled: 'INTEGER',
	avg_delay_s: 'INTEGER',
	median_delay_s: 'INTEGER',
	p90_delay_s: 'INTEGER',
	max_delay_s: 'INTEGER',
	delayed_5m: 'INTEGER',
};
const STATION_TYPES: Record<(typeof STATION_COLUMNS)[number], string> = {
	code: 'VARCHAR',
	name: 'VARCHAR',
	lat: 'DOUBLE',
	lon: 'DOUBLE',
	railways: 'VARCHAR',
};

const str = (s: string) => `'${s.replaceAll("'", "''")}'`;
const slashes = (path: string) => path.replaceAll('\\', '/');
const mib = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(2)} MiB`;

/** Relation over CSV files with a fixed schema (nothing is sniffed); empty when there are none. */
function csv(columns: readonly string[], types: Record<string, string>, files: readonly string[]): string {
	if (!files.length) {
		return `(SELECT ${columns.map((c) => `NULL::${types[c]} AS ${c}`).join(', ')}, ''::VARCHAR AS filename WHERE false)`;
	}
	return `read_csv([${files.map((f) => str(slashes(f))).join(', ')}], auto_detect = false, header = true,
		delim = ',', quote = '"', escape = '"', nullstr = '', filename = true,
		columns = {${columns.map((c) => `${c}: '${types[c]}'`).join(', ')}})`;
}

/** Hour 0–23 of an "HH:MM" column, NULL when absent or malformed (same rule as parseHm). */
const hourOf = (t: string) =>
	`CASE WHEN regexp_full_match(${t}, '([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-9]{2})?') THEN split_part(${t}, ':', 1)::TINYINT END`;

/** histBin() in SQL. */
const binOf = (d: string) =>
	`(CASE WHEN ${d} IS NULL THEN NULL ${HIST_EDGES_MIN.slice(1)
		.map((edge, i) => `WHEN ${d} < ${edge * 60} THEN ${i}`)
		.join(' ')} ELSE ${HIST_EDGES_MIN.length - 1} END)::TINYINT`;

/** The inner round removes interpolation noise, which would otherwise decide exact halves. */
const quantile = (i: 1 | 2) => `round(round(quantile_cont(d, [0.5, 0.9])[${i}], 6))::INTEGER`;

/** Metrics over rows with columns `cancelled` and `d` (delay in seconds, NULL = not measured). */
const COUNTS = `
	count(*)::INTEGER AS trips,
	(count(*) FILTER (cancelled))::INTEGER AS cancelled,
	count(d)::INTEGER AS measured,
	(count(*) FILTER (d < ${ON_TIME_LIMIT_S}))::INTEGER AS "onTime",
	round(avg(d))::INTEGER AS "avgDelay",
	${quantile(1)} AS "medianDelay",
	${quantile(2)} AS "p90Delay",
	max(d)::INTEGER AS "maxDelay"`;
/** Needs `bin` as well. */
const HIST = `[${HIST_EDGES_MIN.map((_, i) => `(count(*) FILTER (bin = ${i}))::INTEGER`).join(', ')}] AS hist`;

/**
 * The value on the latest run date, NULLs ignored. `tie` decides when one date has several, which
 * would otherwise depend on thread timing.
 */
const latest = (value: string, tie: string) => `arg_max(${value}, {day: run_date, tie: ${tie}}) FILTER (${value} IS NOT NULL)`;

/** Replaces `to`. On Windows that fails for a moment while somebody reads the old file. */
async function move(from: string, to: string) {
	for (let attempt = 1; ; attempt++) {
		try {
			return renameSync(from, to);
		} catch (e) {
			if (attempt === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
			await sleep(20 * attempt);
		}
	}
}

/** UTC milliseconds of a full hour on the Lisbon clock; the first one when it happens twice. */
export function lisbonHour(date: string, hour: number): number {
	const utc = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
	const summer = utc - 3_600_000;
	const t = lisbonTime(new Date(summer));
	// an hour skipped in spring gives the instant of the skip itself
	return t.date === date && t.hour === hour ? summer : utc;
}

/** 05:00 on the service day to 01:00 the next day, as UTC milliseconds [from, to). */
export function coverageWindow(date: string): { from: number; to: number } {
	return { from: lisbonHour(date, 5), to: lisbonHour(addDays(date, 1), 1) };
}

/** Worst average first; ties go to the larger sample, then to the smaller key. */
function worstFirst<T extends Counts>(rows: readonly T[], key: (r: T) => string | number): T[] {
	return rows
		.filter((r) => r.measured >= MIN_SAMPLE)
		.sort((a, b) => b.avgDelay! - a.avgDelay! || b.measured - a.measured || (key(a) < key(b) ? -1 : 1))
		.slice(0, RANKING_ROWS);
}

/** Rows with an index `i` as an array of fixed length. */
function dense(rows: readonly (Counts & { i: number })[] | undefined, length: number): Counts[] {
	const out = Array.from({ length }, () => ({ ...NO_COUNTS }));
	for (const { i, ...m } of rows ?? []) out[i] = m;
	return out;
}

export interface AggregateOptions {
	data: string;
	out: string;
	parquet: string;
	now?: Date;
	log?: (line: string) => void;
}
export interface AggregateResult {
	files: number;
	bytes: number;
	largest: { file: string; bytes: number };
	warnings: string[];
}

export async function aggregate(options: AggregateOptions): Promise<AggregateResult> {
	const tmp = mkdtempSync(join(tmpdir(), 'cp-aggregate-'));
	const staging = join(options.out, STAGING);
	try {
		// on disk, so that tables are compressed and big sorts can spill
		const instance = await DuckDBInstance.create(join(tmp, 'work.duckdb'), {
			memory_limit: `${Math.round(Math.min(8 * 1024 ** 3, totalmem() * 0.6) / 1024 ** 2)}MiB`,
			temp_directory: join(tmp, 'spill'),
			autoinstall_known_extensions: 'false',
			autoload_known_extensions: 'false',
		});
		const db = await instance.connect();
		try {
			return await build(db, options);
		} finally {
			db.closeSync();
			instance.closeSync();
		}
	} finally {
		rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	}
}

async function build(
	db: DuckDBConnection,
	{ data, out, parquet, now = new Date(), log = () => {} }: AggregateOptions,
): Promise<AggregateResult> {
	const started = performance.now();
	const step = (what: string) => log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)}s  ${what}`);
	const warnings: string[] = [];
	const warn = (text: string) => {
		warnings.push(text);
		log(`WARNING: ${text}`);
	};

	const run = async (sql: string) => void (await db.run(sql));
	// column names and types are decided by the SQL next to each call
	const all = async <T>(sql: string) => (await (await db.run(sql)).getRowObjectsJS()) as T[];
	/**
	 * Streams consecutive rows with the same `k`; the query must be ordered by k. No other query may
	 * run on this connection until the stream is used up.
	 */
	async function* groups<T extends object>(sql: string): AsyncGenerator<{ k: string | number; rows: T[] }> {
		let current: { k: string | number; rows: T[] } | undefined;
		const seen = new Set<string | number>();
		for await (const chunk of (await db.stream(sql)).yieldRowObjectJs()) {
			for (const { k, ...row } of chunk as unknown as (T & { k: string | number })[]) {
				if (!current || current.k !== k) {
					if (current) yield current;
					// a split group would silently overwrite the first half of a file
					if (seen.has(k)) throw new Error(`rows of ${k} do not arrive together`);
					seen.add(k);
					current = { k, rows: [] };
				}
				current.rows.push(row as unknown as T);
			}
		}
		if (current) yield current;
	}
	const grouped = async <T extends object>(sql: string) => {
		const map = new Map<string | number, T[]>();
		for await (const { k, rows } of groups<T>(sql)) map.set(k, rows);
		return map;
	};

	// ── load ─────────────────────────────────────────────────────────────────────────────────
	const days = { trips: listDays(data, 'trips'), stops: listDays(data, 'stops'), network: listDays(data, 'network') };
	const files = (kind: DayKind) => days[kind].map((d) => dayFile(data, kind, d));
	for (const kind of ['stops', 'network'] as const) {
		const have = new Set(days[kind]);
		const lacking = days.trips.filter((d) => !have.has(d));
		if (lacking.length) warn(`${lacking.length} day(s) have trips but no ${kind} file, first ${lacking[0]}`);
	}
	const firstDate = days.trips[0] ?? null;
	const lastDate = days.trips.at(-1) ?? null;

	await run(`CREATE TABLE trips_raw AS SELECT * FROM ${csv(TRIP_COLUMNS, TRIP_TYPES, files('trips'))}`);
	const [bad] = await all<{ file: string }>(`SELECT filename AS file FROM trips_raw
		WHERE run_date IS NULL OR train_number IS NULL OR NOT contains(filename, run_date::VARCHAR || '.csv') LIMIT 1`);
	if (bad) throw new Error(`rows without a key or of another date in ${bad.file}`);
	const [dup] = await all<{ date: string; n: number }>(`SELECT run_date::VARCHAR AS date, train_number AS n
		FROM trips_raw GROUP BY run_date, train_number HAVING count(*) > 1 LIMIT 1`);
	if (dup) throw new Error(`train ${dup.n} appears twice on ${dup.date}`);
	await run(`CREATE TABLE trips AS SELECT
		run_date, train_number AS n, coalesce(service_code, '') AS svc, service_name,
		coalesce(origin_code, '') AS o, origin_name, coalesce(destination_code, '') AS dst, destination_name,
		scheduled_departure AS dep, scheduled_arrival AS arr, ${hourOf('scheduled_departure')} AS hour,
		(isodow(run_date) - 1)::TINYINT AS wd,
		coalesce(status, '') AS status, coalesce(t.cancelled, false) AS cancelled,
		CASE WHEN NOT coalesce(t.cancelled, false) THEN final_delay_s END AS d, ${binOf('d')} AS bin,
		max_delay_s AS max_delay, coalesce(stops_observed, 0) AS seen
		FROM trips_raw t`);
	step(`trips loaded (${days.trips.length} days)`);

	await run(`CREATE TABLE stops_raw AS SELECT * EXCLUDE (filename) FROM ${csv(STOP_COLUMNS, STOP_TYPES, files('stops'))}`);
	step('stops loaded');

	mkdirSync(parquet, { recursive: true });
	for (const { name, columns, order } of [
		{ name: 'trips', columns: TRIP_COLUMNS, order: 'run_date, train_number' },
		{ name: 'stops', columns: STOP_COLUMNS, order: 'run_date, train_number, seq' },
	]) {
		const file = join(parquet, `${name}.parquet`);
		const partial = `${file}.tmp`;
		await run(`COPY (SELECT ${columns.join(', ')} FROM ${name}_raw ORDER BY ${order})
			TO ${str(slashes(partial))} (FORMAT parquet, COMPRESSION zstd)`);
		await move(partial, file);
		step(`${name}.parquet ${mib(statSync(file).size)}`);
	}

	for (const { code, rows } of await all<{ code: string; rows: number }>(
		`SELECT coalesce(station_code, '') AS code, count(*)::INTEGER AS rows FROM stops_raw
		WHERE ${SAFE_CODE} IS NOT TRUE GROUP BY 1 ORDER BY 1`,
	)) {
		warn(`station code ${JSON.stringify(code)} is unusable as a file name, ${rows} stop(s) left out`);
	}
	const [orphans] = await all<{ rows: number }>(`SELECT count(*)::INTEGER AS rows
		FROM stops_raw s ANTI JOIN trips t ON t.run_date = s.run_date AND t.n = s.train_number`);
	if (orphans!.rows) warn(`${orphans!.rows} stop(s) without a matching trip left out`);
	// A stop is judged by its arrival, at the origin by its departure. As for trips, only COMPLETED
	// trains count as measured: in the others, stops not reached yet hold forecasts.
	await run(`CREATE TABLE stops AS SELECT
		s.run_date, s.train_number AS n, s.seq, s.station_code AS code, t.wd, t.cancelled,
		s.scheduled_arrival AS arr, s.scheduled_departure AS dep,
		CASE WHEN s.seq = 1 THEN coalesce(s.scheduled_departure, s.scheduled_arrival)
			ELSE coalesce(s.scheduled_arrival, s.scheduled_departure) END AS hm,
		${hourOf('hm')} AS hour,
		CASE WHEN t.status <> 'COMPLETED' OR t.cancelled THEN NULL WHEN s.seq = 1 THEN s.dep_delay_s ELSE s.arr_delay_s END AS delay,
		${binOf('delay')} AS bin
		FROM stops_raw s JOIN trips t ON t.run_date = s.run_date AND t.n = s.train_number
		WHERE ${SAFE_CODE}`);
	// not named d above: the alias would lose against trips.d inside the bin expression
	await run('ALTER TABLE stops RENAME delay TO d');
	await run('DROP TABLE stops_raw');
	await run('DROP TABLE trips_raw');
	step('stops joined');

	await run(`CREATE TABLE network AS SELECT parse_filename(filename)[:10]::DATE AS date, * EXCLUDE (filename)
		FROM ${csv(NETWORK_COLUMNS, NETWORK_TYPES, files('network'))} WHERE ts IS NOT NULL`);

	// Codes are kept as recorded, names are the most recent ones known for a code.
	await run(`CREATE TABLE services AS SELECT svc AS code, coalesce(${latest('service_name', 'service_name')}, svc) AS name
		FROM trips GROUP BY svc`);
	const stationsCsv = join(data, 'stations.csv');
	const hasStations = statSync(stationsCsv, { throwIfNoEntry: false }) !== undefined;
	if (!hasStations && firstDate) warn('no stations.csv, stations have no position');
	await run(`CREATE TABLE stations AS
		WITH listed AS (SELECT code, any_value(name) AS name, any_value(lat) AS lat, any_value(lon) AS lon
				FROM ${csv(STATION_COLUMNS, STATION_TYPES, hasStations ? [stationsCsv] : [])} WHERE code IS NOT NULL GROUP BY code),
			seen AS (SELECT code, ${latest('name', 'name')} AS name FROM (
				SELECT o AS code, origin_name AS name, run_date FROM trips
				UNION ALL SELECT dst, destination_name, run_date FROM trips) GROUP BY code),
			used AS (SELECT DISTINCT code FROM stops)
		SELECT code, coalesce(l.name, s.name, code) AS name, l.lat, l.lon
		FROM listed l FULL JOIN seen s USING (code) FULL JOIN used USING (code)`);
	step('names resolved');

	// ── output ───────────────────────────────────────────────────────────────────────────────
	// Everything goes to a staging folder first: a failure leaves the previous output alone, and
	// whoever reads the output meanwhile always finds a complete file.
	const staging = join(out, STAGING);
	rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	for (const dir of DIRS) mkdirSync(join(staging, dir), { recursive: true });
	const written: string[] = [];
	const result: AggregateResult = { files: 0, bytes: 0, largest: { file: '', bytes: 0 }, warnings };
	const write = (file: string, content: unknown) => {
		const body = Buffer.from(JSON.stringify(content));
		if (body.length > MAX_FILE_BYTES) throw new Error(`${file} has ${mib(body.length)}, over the limit for a static asset`);
		if (++result.files > MAX_FILES) throw new Error(`more than ${MAX_FILES} output files`);
		result.bytes += body.length;
		if (body.length > result.largest.bytes) result.largest = { file, bytes: body.length };
		writeFileSync(join(staging, file), body);
		written.push(file);
	};

	// coverage, one row per calendar day
	const calendar: string[] = [];
	if (firstDate && lastDate) for (let d = firstDate; d <= lastDate; d = addDays(d, 1)) calendar.push(d);
	await run('CREATE TABLE calendar (date DATE, window_from TIMESTAMPTZ, window_to TIMESTAMPTZ, has_file BOOLEAN)');
	if (calendar.length) {
		const present = new Set(days.trips);
		const values = calendar.map((d) => {
			const w = coverageWindow(d);
			return `('${d}', to_timestamp(${w.from / 1000}), to_timestamp(${w.to / 1000}), ${present.has(d)})`;
		});
		await run(`INSERT INTO calendar VALUES ${values.join(', ')}`);
	}
	const coverage = await all<DayCoverage>(`
		SELECT c.date::VARCHAR AS date,
			CASE WHEN NOT has_file THEN 'missing'
				WHEN coalesce(m.inside, 0) < ${FULL_COVERAGE} * date_diff('minute', window_from, window_to) THEN 'partial'
				WHEN t.known < ${FULL_OUTCOMES} * t.trips THEN 'partial'
				ELSE 'ok' END AS status,
			coalesce(t.trips, 0)::INTEGER AS trips, coalesce(m.minutes, 0)::INTEGER AS minutes
		FROM calendar c
		LEFT JOIN (SELECT run_date, count(*) AS trips, count(*) FILTER (status IN ('COMPLETED', 'CANCELLED', 'UNTRACKED')) AS known
			FROM trips GROUP BY run_date) t ON t.run_date = c.date
		LEFT JOIN (SELECT n.date, count(DISTINCT date_trunc('minute', ts)) AS minutes,
				count(DISTINCT date_trunc('minute', ts)) FILTER (ts >= window_from AND ts < window_to) AS inside
			FROM network n JOIN calendar w ON w.date = n.date GROUP BY n.date) m ON m.date = c.date
		ORDER BY c.date`);

	write('daily.json', {
		rows: await all<DailyRow>(`
			SELECT run_date::VARCHAR AS date, svc AS service, count(*)::INTEGER AS trips,
				(count(*) FILTER (cancelled))::INTEGER AS cancelled, count(d)::INTEGER AS measured,
				coalesce(sum(d), 0)::DOUBLE AS "sumDelay", max(d) AS "maxDelay", ${HIST}
			FROM trips GROUP BY run_date, svc ORDER BY run_date, svc`),
	} satisfies DailyFile);

	const hourly = await grouped<{ row: HourlyRow }>(`
		SELECT strftime(run_date, '%Y-%m') AS k, run_date::VARCHAR AS date, svc, hour, count(*)::INTEGER AS trips,
			(count(*) FILTER (cancelled))::INTEGER AS cancelled, count(d)::INTEGER AS measured,
			(count(*) FILTER (d < ${ON_TIME_LIMIT_S}))::INTEGER AS on_time, coalesce(sum(d), 0)::DOUBLE AS sum_delay
		FROM trips WHERE hour IS NOT NULL GROUP BY run_date, svc, hour ORDER BY run_date, svc, hour`);
	// months without any data are written too, so that every month between two dates can be fetched
	for (const month of new Set(calendar.map((d) => d.slice(0, 7)))) {
		write(`hourly/${month}.json`, {
			month,
			rows: (hourly.get(month) ?? []).map((r) => Object.values(r) as unknown as HourlyRow),
		} satisfies HourlyFile);
	}
	const [unscheduled] = await all<{ rows: number }>('SELECT count(*)::INTEGER AS rows FROM trips WHERE hour IS NULL');
	if (unscheduled!.rows) warn(`${unscheduled!.rows} trip(s) without a scheduled departure are not in hourly/`);

	/** Joins the names of service, origin and destination to trips. */
	const NAMED = 'JOIN services s ON s.code = svc JOIN stations a ON a.code = o JOIN stations b ON b.code = dst';
	write('routes.json', {
		routes: await all<RouteSummary>(`
			SELECT o AS "originCode", any_value(a.name) AS "originName", dst AS "destinationCode", any_value(b.name) AS "destinationName",
				svc AS "serviceCode", any_value(s.name) AS "serviceName", ${COUNTS}, count(DISTINCT n)::INTEGER AS trains
			FROM trips ${NAMED} GROUP BY o, dst, svc ORDER BY count(*) DESC, o, dst, svc`),
	} satisfies RoutesFile);
	step('daily, hourly, routes');

	/** The last `n` calendar days of the archive. */
	const last = (n: number) => `run_date > DATE '${lastDate ?? '1970-01-01'}' - ${n}`;

	// trains
	const trainsOver = (where: string) =>
		all<TrainSummary>(`
			WITH latest AS (SELECT n, max(run_date) AS last_date, arg_max(svc, run_date) AS svc, arg_max(o, run_date) AS o,
					arg_max(dst, run_date) AS dst,
					arg_max({dep: dep, arr: arr}, run_date) FILTER (dep IS NOT NULL OR arr IS NOT NULL) AS schedule
				FROM trips GROUP BY n),
				m AS (SELECT n, ${COUNTS} FROM trips WHERE ${where} GROUP BY n)
			SELECT n AS "trainNumber", svc AS "serviceCode", s.name AS "serviceName", o AS "originCode", a.name AS "originName",
				dst AS "destinationCode", b.name AS "destinationName", schedule.dep AS departure, schedule.arr AS arrival,
				last_date::VARCHAR AS "lastDate", m.* EXCLUDE (n)
			FROM m JOIN latest USING (n) ${NAMED} ORDER BY n`);
	const trains = await trainsOver('true');
	const trainInfo = new Map<string | number, TrainSummary>(trains.map((t) => [t.trainNumber, t]));
	write('trains/index.json', { trains } satisfies TrainsFile);
	{
		const hists = new Map(
			(await all<{ n: string | number; hist: number[] }>(`SELECT n, ${HIST} FROM trips GROUP BY n`)).map((r) => [r.n, r.hist]),
		);
		const weekdays = await grouped<Counts & { i: number }>(
			`SELECT n AS k, wd AS i, ${COUNTS} FROM trips GROUP BY n, wd ORDER BY n, wd`,
		);
		const stops = await grouped<TrainFile['stops'][number]>(`
			WITH latest AS (SELECT n, max(run_date) AS run_date FROM stops GROUP BY n),
				m AS (SELECT n, code, ${COUNTS} FROM stops GROUP BY n, code)
			SELECT s.n AS k, s.code, st.name, s.arr AS arrival, s.dep AS departure, m.measured, m."avgDelay", m."medianDelay", m."p90Delay"
			FROM latest l JOIN stops s ON s.n = l.n AND s.run_date = l.run_date
			JOIN m ON m.n = s.n AND m.code = s.code JOIN stations st ON st.code = s.code
			ORDER BY s.n, s.seq`);
		step('train statistics');
		for await (const { k, rows } of groups<TrainFile['runs'][number]>(
			`SELECT n AS k, run_date::VARCHAR AS date, status, d AS delay, max_delay AS "maxDelay" FROM trips ORDER BY n, run_date DESC`,
		)) {
			write(`trains/${k}.json`, {
				info: trainInfo.get(k)!,
				hist: hists.get(k)!,
				runs: rows,
				stops: stops.get(k) ?? [],
				weekdays: dense(weekdays.get(k), 7),
			} satisfies TrainFile);
		}
	}
	step(`${trains.length} trains`);

	// stations
	const stationsOver = (where: string) =>
		all<StationSummary>(`SELECT st.code, any_value(st.name) AS name, any_value(st.lat) AS lat, any_value(st.lon) AS lon, ${COUNTS}
			FROM stops JOIN stations st ON st.code = stops.code WHERE ${where} GROUP BY st.code ORDER BY st.code`);
	const stations = await stationsOver('true');
	write('stations/index.json', { stations } satisfies StationsFile);
	{
		const info = new Map<string | number, StationSummary>(stations.map((s) => [s.code, s]));
		const hists = new Map(
			(await all<{ code: string | number; hist: number[] }>(`SELECT code, ${HIST} FROM stops GROUP BY code`)).map((r) => [r.code, r.hist]),
		);
		const hours = await grouped<Counts & { i: number }>(
			`SELECT code AS k, hour AS i, ${COUNTS} FROM stops WHERE hour IS NOT NULL GROUP BY code, hour ORDER BY code, hour`,
		);
		const weekdays = await grouped<Counts & { i: number }>(
			`SELECT code AS k, wd AS i, ${COUNTS} FROM stops GROUP BY code, wd ORDER BY code, wd`,
		);
		const worst = await grouped<{ n: number; time: string | null; measured: number; onTime: number; avgDelay: number }>(`
			WITH m AS (SELECT code, n, ${latest('hm', '-seq')} AS time, count(d)::INTEGER AS measured,
					(count(*) FILTER (d < ${ON_TIME_LIMIT_S}))::INTEGER AS on_time, avg(d) AS mean
				FROM stops GROUP BY code, n HAVING count(d) >= ${MIN_SAMPLE})
			SELECT code AS k, n, time, measured, on_time AS "onTime", round(mean)::INTEGER AS "avgDelay" FROM m
			QUALIFY row_number() OVER (PARTITION BY code ORDER BY mean DESC, measured DESC, n) <= ${STATION_TRAINS}
			ORDER BY code, mean DESC, measured DESC, n`);
		step('station statistics');
		for await (const { k, rows } of groups<StationFile['days'][number]>(`
			SELECT code AS k, run_date::VARCHAR AS date, count(*)::INTEGER AS trips, (count(*) FILTER (cancelled))::INTEGER AS cancelled,
				count(d)::INTEGER AS measured, (count(*) FILTER (d < ${ON_TIME_LIMIT_S}))::INTEGER AS "onTime", round(avg(d))::INTEGER AS "avgDelay"
			FROM stops GROUP BY code, run_date ORDER BY code, run_date`)) {
			write(`stations/${k}.json`, {
				info: info.get(k)!,
				hist: hists.get(k)!,
				hours: dense(hours.get(k), 24),
				weekdays: dense(weekdays.get(k), 7),
				days: rows,
				trains: (worst.get(k) ?? []).map(({ n, ...m }) => {
					const { serviceName, originName, destinationName } = trainInfo.get(n)!;
					return { trainNumber: n, serviceName, originName, destinationName, ...m };
				}),
			} satisfies StationFile);
		}
	}
	step(`${stations.length} stations`);

	// days; those without a file are written too, so that every date in meta.json can be fetched
	{
		const metrics = new Map(
			(await all<Metrics & { date: string }>(`SELECT run_date::VARCHAR AS date, ${COUNTS}, ${HIST} FROM trips GROUP BY run_date`)).map(
				({ date, ...m }) => [date, m],
			),
		);
		// The first tick of every 5 minutes, so that a skipped tick leaves no hole. Ticks without
		// `running` had no live feed: they count for the coverage, but are a hole here.
		const network = await grouped<{ ms: number; running: number; medianDelay: number | null; delayed5: number }>(`
			SELECT date::VARCHAR AS k, epoch_ms(ts)::DOUBLE AS ms, running,
				median_delay_s AS "medianDelay", coalesce(delayed_5m, 0) AS delayed5
			FROM network WHERE running IS NOT NULL QUALIFY row_number() OVER (PARTITION BY date, epoch_ms(ts) // 300000 ORDER BY ts) = 1
			ORDER BY date, ts`);
		const trips = groups<DayFile['trips'][number]>(`
			SELECT run_date::VARCHAR AS k, n AS "trainNumber", svc AS "serviceCode", s.name AS "serviceName", a.name AS "originName",
				b.name AS "destinationName", dep AS departure, arr AS arrival, status, d AS delay, max_delay AS "maxDelay"
			FROM trips ${NAMED} ORDER BY run_date, n`);
		let next = await trips.next();
		for (const c of coverage) {
			let rows: DayFile['trips'] = [];
			if (!next.done && next.value.k === c.date) {
				rows = next.value.rows;
				next = await trips.next();
			}
			write(`days/${c.date}.json`, {
				date: c.date,
				coverage: c,
				all: metrics.get(c.date) ?? { ...NO_COUNTS, hist: emptyHist() },
				trips: rows,
				network: (network.get(c.date) ?? []).map(({ ms, ...r }) => ({ ts: new Date(ms).toISOString(), ...r })),
			} satisfies DayFile);
		}
	}
	step(`${coverage.length} days`);

	// overview
	const metricsOver = async (where: string) => (await all<Metrics>(`SELECT ${COUNTS}, ${HIST} FROM trips WHERE ${where}`))[0]!;
	/** The n days before the last n. Null when they start before the archive or include a missing day. */
	const previous = async (n: number) => {
		if (coverage.length < 2 * n || coverage.slice(-2 * n, -n).some((d) => d.status === 'missing')) return null;
		return metricsOver(`${last(2 * n)} AND NOT (${last(n)})`);
	};
	write('overview.json', {
		all: await metricsOver('true'),
		last7: await metricsOver(last(7)),
		last30: await metricsOver(last(30)),
		prev7: await previous(7),
		prev30: await previous(30),
		worstTrains: worstFirst(await trainsOver(last(30)), (t) => t.trainNumber),
		worstStations: worstFirst(await stationsOver(last(30)), (s) => s.code),
		worstRuns: await all<RunRef>(`
			SELECT run_date::VARCHAR AS date, n AS "trainNumber", svc AS "serviceCode", s.name AS "serviceName", a.name AS "originName",
				b.name AS "destinationName", d AS delay
			FROM trips ${NAMED} WHERE d IS NOT NULL ORDER BY d DESC, run_date DESC, n LIMIT ${WORST_RUNS}`),
	} satisfies OverviewFile);

	const [totals] = await all<{ trips: number; seen: number }>(
		'SELECT count(*)::INTEGER AS trips, coalesce(sum(seen), 0)::DOUBLE AS seen FROM trips',
	);
	write('meta.json', {
		generatedAt: now.toISOString(),
		synthetic: isSynthetic(data),
		firstDate,
		lastDate,
		trips: totals!.trips,
		stopObservations: totals!.seen,
		services: await all<MetaFile['services'][number]>(`SELECT svc AS code, any_value(s.name) AS name, count(*)::INTEGER AS trips
			FROM trips JOIN services s ON s.code = svc GROUP BY svc ORDER BY count(*) DESC, svc`),
		days: coverage,
	} satisfies MetaFile);

	// meta.json was written last and is moved last, so its presence means the output is complete
	for (const dir of DIRS) mkdirSync(join(out, dir), { recursive: true });
	for (const file of written) await move(join(staging, file), join(out, file));
	const current = new Set(written);
	for (const dir of DIRS) {
		for (const name of readdirSync(join(out, dir))) {
			if (!current.has(`${dir}/${name}`)) rmSync(join(out, dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		}
	}
	if (result.files > MAX_FILES * 0.75) warn(`${result.files} files, the limit is ${MAX_FILES}`);
	step(`done: ${result.files} files, ${mib(result.bytes)}, largest ${result.largest.file} ${mib(result.largest.bytes)}`);
	return result;
}

if (import.meta.main) {
	const { values } = parseArgs({ options: { data: { type: 'string' }, out: { type: 'string' }, parquet: { type: 'string' } } });
	await aggregate({
		data: resolve(values.data ?? join(REPO_ROOT, 'data')),
		out: resolve(values.out ?? join(REPO_ROOT, 'site/public/agg')),
		parquet: resolve(values.parquet ?? join(REPO_ROOT, '.dataset')),
		log: console.log,
	});
}
