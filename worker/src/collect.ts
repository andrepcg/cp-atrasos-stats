/** Pure collector logic: no I/O and no clock. One tick = choosePolls → applyPolls → pickWrites → mergeTrip → summarise. */
import {
	addDays,
	FINAL_STATUSES,
	formatHm,
	lisbonTime,
	ON_TIME_LIMIT_S,
	orderStops,
	parseHm,
	RUNNING_STATUSES,
	serviceDay,
	type NetworkMinute,
	type StopRecord,
	type TodayResponse,
	type TodayTrain,
	type TripRecord,
} from '@cp/shared';
import { isObject, text, type TrainInfo } from './cp.ts';

// ---------------------------------------------------------------- time

export interface Clock {
	/** minutes since the epoch */
	tick: number;
	/** UTC ISO of the tick, floored to the minute */
	iso: string;
	/** Lisbon calendar date and minute of the day */
	date: string;
	yesterday: string;
	minute: number;
	/** service day, see serviceDay() */
	day: string;
	/** run dates believed when CP reports them */
	runDates: readonly string[];
}

export function clockAt(ms: number): Clock {
	const tick = Math.floor(ms / 60_000);
	const at = new Date(tick * 60_000);
	const { date, hour, minute } = lisbonTime(at);
	const yesterday = addDays(date, -1);
	return {
		tick,
		iso: at.toISOString(),
		date,
		yesterday,
		minute: hour * 60 + minute,
		day: serviceDay(at),
		runDates: [addDays(date, -2), yesterday, date, addDays(date, 1)],
	};
}

// ---------------------------------------------------------------- collector memory

/** What the collector remembers about the latest run of a train number. */
export interface LiveTrain {
	run: string;
	status: string;
	delay: number | null;
	maxDelay: number | null;
	lastStation: string | null;
	/** scheduled departure, minutes of the day, when known */
	start: number | null;
	/** fingerprints of what is stored in D1: `shape` is everything but the delay values */
	shape: number;
	values: number;
	/** ticks; written = 0 means there is no row yet */
	written: number;
	changed: number;
	/** final and polled once more after that: never polled again for this run */
	confirmed: boolean;
}

export interface Live {
	tick: number;
	cursor: number;
	/** do not retry a failed train list before this tick */
	rosterRetry: number;
	stationsDue: number;
	/** D1 rows written in this UTC day */
	rows: { day: string; n: number };
	/** runs of this service day whose number already moved on to the next run date */
	gone: { day: string; services: Record<string, { completed: number; cancelled: number }> };
	trains: Map<number, LiveTrain>;
}

export type Roster = Map<number, TrainInfo>;

export function emptyLive(): Live {
	return {
		tick: 0,
		cursor: 0,
		rosterRetry: 0,
		stationsDue: 0,
		rows: { day: '', n: 0 },
		gone: { day: '', services: {} },
		trains: new Map(),
	};
}

const isFinal = (status: string) => FINAL_STATUSES.includes(status);

/** An active train nothing has changed about for this long is stuck upstream, not running. */
const STUCK_MIN = 180;

function isRunning(t: LiveTrain, clock: Clock): boolean {
	return RUNNING_STATUSES.includes(t.status) && clock.tick - t.changed <= STUCK_MIN;
}

// ---------------------------------------------------------------- which trains to poll

/** Payload size is CPU time. The rotating slice fills up to this many trains… */
const POLL_TARGET = 120;
/** …but always moves by at least this many. */
const MIN_SLICE = 40;
/** If CP ever reports everything as active, take turns instead of running out of CPU. */
const MAX_ACTIVE = 300;
/** Poll a NOT_STARTED train every tick from shortly before its departure. */
const BEFORE_START_MIN = 5;
const AFTER_START_MIN = 180;

function nearDeparture(t: LiveTrain, clock: Clock): boolean {
	if (t.start === null || (t.run !== clock.date && t.run !== clock.yesterday)) return false;
	const now = clock.minute + (t.run === clock.yesterday ? 1440 : 0);
	return now >= t.start - BEFORE_START_MIN && now <= t.start + AFTER_START_MIN;
}

function pollNeed(t: LiveTrain, clock: Clock): 'active' | 'idle' | 'done' {
	// yesterday's result is settled, but the number may by now belong to today's run
	if (isFinal(t.status)) return !t.confirmed ? 'active' : t.run < clock.date ? 'idle' : 'done';
	if (t.status === 'NOT_STARTED') return nearDeparture(t, clock) ? 'active' : 'idle';
	return clock.tick - t.changed <= STUCK_MIN ? 'active' : 'idle';
}

/** Active trains every tick, plus the next slice of the waiting ones in train-number order. */
export function choosePolls(live: Live, roster: Roster, clock: Clock, slice = true): { numbers: number[]; cursor: number } {
	let active: number[] = [];
	const idle: number[] = [];
	for (const n of roster.keys()) {
		const t = live.trains.get(n);
		const need = t ? pollNeed(t, clock) : 'idle';
		if (need === 'active') active.push(n);
		else if (need === 'idle') idle.push(n);
	}
	for (const [n, t] of live.trains) {
		if (roster.has(n)) continue;
		// gone from CP's list: follow it to the end, but do not wait for a next run
		const need = pollNeed(t, clock);
		if (need === 'active') active.push(n);
		else if (need === 'idle' && !t.confirmed) idle.push(n);
	}
	if (active.length > MAX_ACTIVE) {
		const from = (clock.tick * MAX_ACTIVE) % active.length;
		active = [...active.slice(from), ...active.slice(0, from)].slice(0, MAX_ACTIVE);
	}
	if (!slice || !idle.length) return { numbers: active, cursor: live.cursor };
	idle.sort((a, b) => a - b);
	const size = Math.min(idle.length, Math.max(MIN_SLICE, POLL_TARGET - active.length));
	const from = Math.max(0, idle.findIndex((n) => n > live.cursor));
	const picked = [...idle.slice(from, from + size), ...idle.slice(0, Math.max(0, from + size - idle.length))];
	return { numbers: active.concat(picked), cursor: picked.at(-1)! };
}

// ---------------------------------------------------------------- reading a poll

export interface Poll {
	trainNumber: number;
	run: string;
	status: string;
	delay: number | null;
	lastStation: string | null;
	/** null = not said */
	hasDisruptions: boolean | null;
	occupancy: number | null;
	units: string[];
	/** still raw: most polls change nothing, so only readStops() pays for looking inside */
	rawStops: Record<string, unknown>;
	rawPlatforms: Record<string, unknown>;
	shape: number;
	values: number;
}

const MAX_DELAY_S = 86_400;

function delayOf(v: unknown): number | null {
	return typeof v === 'number' && Math.abs(v) <= MAX_DELAY_S ? Math.round(v) : null;
}

/** One FNV-1a step per character or number. Runs over every stop of every poll, so it allocates nothing. */
function mix(h: number, v: unknown): number {
	if (typeof v === 'string') {
		for (let i = 0; i < v.length && i < 64; i++) h = Math.imul(h ^ v.charCodeAt(i), 0x01000193);
		return Math.imul(h ^ 0xff, 0x01000193);
	}
	return Math.imul(h ^ (typeof v === 'number' ? v : v === true ? 0x101 : v === false ? 0x102 : 0x103), 0x01000193);
}
const SEED = 0x811c9dc5 | 0;

/** Null when the entry cannot be trusted to identify a run. Bad details inside it only lose themselves. */
export function parsePoll(trainNumber: number, raw: unknown, clock: Clock): Poll | null {
	if (!isObject(raw) || !isObject(raw.status)) return null;
	const s = raw.status;
	if (typeof s.runDate !== 'string' || !clock.runDates.includes(s.runDate)) return null;
	if (typeof s.status !== 'string' || !/^[A-Z][A-Z_]{0,39}$/.test(s.status)) return null;

	const rawStops = isObject(raw.stops) ? raw.stops : {};
	const rawPlatforms = isObject(raw.platforms) ? raw.platforms : {};
	// Summed over the stops, so that the order of the keys does not count as a change.
	let shape = 0;
	let values = 0;
	for (const code in rawStops) {
		const stop = rawStops[code];
		if (!isObject(stop)) continue;
		const arr = delayOf(stop.arrDelay);
		const dep = delayOf(stop.depDelay);
		const h = mix(SEED, code);
		shape += mix(mix(mix(mix(h, stop.arrival), stop.departure), rawPlatforms[code]), (arr === null ? 0 : 1) + (dep === null ? 0 : 2));
		values += mix(mix(h, arr), dep);
	}
	const delay = delayOf(s.delay);
	const hasDisruptions = typeof s.hasDisruptions === 'boolean' ? s.hasDisruptions : null;
	const occupancy = typeof s.occupancy === 'number' && Number.isFinite(s.occupancy) ? Math.round(s.occupancy) : null;
	const units = Array.isArray(s.units) ? s.units.slice(0, 20).map((u) => text(String(u), 40)).filter(Boolean) : [];
	return {
		trainNumber,
		run: s.runDate,
		status: s.status,
		delay,
		lastStation: text(s.lastStation, 20) || null,
		hasDisruptions,
		occupancy,
		units,
		rawStops,
		rawPlatforms,
		shape: (shape + mix(mix(mix(SEED, s.status), hasDisruptions), units.join())) | 0,
		values: (values + mix(mix(SEED, delay), occupancy)) | 0,
	};
}

interface PolledStop {
	code: string;
	/** scheduled "HH:MM" */
	arrival: string | null;
	departure: string | null;
	arrDelay: number | null;
	depDelay: number | null;
	platform: string | null;
}

const hm = (v: unknown): string | null => {
	const m = typeof v === 'string' ? parseHm(v.trim()) : null;
	return m === null ? null : formatHm(m);
};

function readStops({ rawStops, rawPlatforms }: Poll): PolledStop[] {
	const out: PolledStop[] = [];
	for (const [key, stop] of Object.entries(rawStops)) {
		const code = text(key, 20);
		if (!code || !isObject(stop)) continue;
		const p = rawPlatforms[key];
		out.push({
			code,
			arrival: hm(stop.arrival),
			departure: hm(stop.departure),
			arrDelay: delayOf(stop.arrDelay),
			depDelay: delayOf(stop.depDelay),
			platform: text(typeof p === 'number' ? String(p) : p, 20) || null,
		});
	}
	return out;
}

/** A train whose stored row is out of date. */
export interface Change {
	poll: Poll;
	train: LiveTrain;
	/** 0: final, 1: new row or new fact, 2: only delay values moved */
	priority: 0 | 1 | 2;
	confirms: boolean;
}

/** Updates `live` with the answers and returns the trains that differ from what D1 holds. */
export function applyPolls(
	live: Live,
	asked: readonly number[],
	answers: Record<string, unknown>,
	roster: Roster,
	clock: Clock,
): { changes: Change[]; valid: number } {
	if (live.gone.day !== clock.day) live.gone = { day: clock.day, services: {} };
	const changes: Change[] = [];
	let valid = 0;
	for (const n of asked) {
		const poll = parsePoll(n, answers[n], clock);
		let train = live.trains.get(n);
		const wasFinal = train !== undefined && isFinal(train.status);
		if (!poll) {
			if (train && wasFinal) train.confirmed = true;
			continue;
		}
		valid++;
		// CP's caches may answer with the previous run after showing the next one
		if (train && poll.run < train.run) continue;
		if (!train || train.run !== poll.run) {
			if (train && wasFinal && train.run === clock.day) {
				const code = roster.get(n)?.serviceCode ?? '';
				const g = (live.gone.services[code] ??= { completed: 0, cancelled: 0 });
				g[train.status === 'CANCELLED' ? 'cancelled' : 'completed']++;
			}
			train = {
				run: poll.run,
				status: '',
				delay: null,
				maxDelay: null,
				lastStation: null,
				start: null,
				shape: 0,
				values: 0,
				written: 0,
				changed: clock.tick,
				confirmed: false,
			};
			live.trains.set(n, train);
		}
		const newShape = train.written === 0 || train.shape !== poll.shape;
		const changed = newShape || train.values !== poll.values;
		const confirms = isFinal(train.status) && isFinal(poll.status);
		if (changed || (poll.lastStation !== null && poll.lastStation !== train.lastStation)) train.changed = clock.tick;
		train.status = poll.status;
		train.delay = poll.delay ?? train.delay;
		train.maxDelay = maxOf(train.maxDelay, poll.delay);
		train.lastStation = poll.lastStation ?? train.lastStation;
		if (newShape && poll.status === 'NOT_STARTED') train.start = departureOf(poll, roster.get(n)?.originCode) ?? train.start;
		if (changed) changes.push({ poll, train, priority: isFinal(poll.status) ? 0 : newShape ? 1 : 2, confirms });
		else if (confirms) train.confirmed = true;
		if (!isFinal(poll.status)) train.confirmed = false;
	}
	return { changes, valid };
}

function departureOf(poll: Poll, originCode: string | undefined): number | null {
	const stops = readStops(poll);
	const first = stops.find((s) => s.code === originCode) ?? orderStops(stops)[0];
	return parseHm(first?.departure) ?? parseHm(first?.arrival);
}

function maxOf(a: number | null, b: number | null): number | null {
	return a === null ? b : b === null ? a : Math.max(a, b);
}

// ---------------------------------------------------------------- what to write

/** The free plan allows 100k written rows per UTC day. The rest is left for the daily prune and manual work. */
const DAILY_ROWS = 88_000;
/** network_minute and the state rows */
export const ROWS_PER_TICK = 5;

/** Spreads what is left of the daily budget over the rest of the UTC day. */
export function rowBudget(rows: Live['rows'], clock: Clock): { pace: number; burst: number } {
	const minutesLeft = 1440 - (clock.tick % 1440);
	const used = rows.day === clock.iso.slice(0, 10) ? rows.n : 0;
	const left = Math.max(0, DAILY_ROWS - used - minutesLeft * ROWS_PER_TICK);
	const pace = Math.floor(left / minutesLeft);
	return { pace, burst: Math.min(left, pace * 3) };
}

/**
 * New facts may use the burst; trains where only delay values moved share the pace, longest
 * waiting first. Whatever is left out stays different from its fingerprint and comes back.
 * Marks the chosen ones as stored, so `live` must be saved together with the rows.
 */
export function pickWrites(changes: Change[], budget: { pace: number; burst: number }, clock: Clock): Change[] {
	const sorted = [...changes].sort((a, b) => a.priority - b.priority || a.train.written - b.train.written);
	const picked: Change[] = [];
	for (const c of sorted) {
		if (picked.length >= (c.priority === 2 ? budget.pace : budget.burst)) break;
		picked.push(c);
		c.train.shape = c.poll.shape;
		c.train.values = c.poll.values;
		c.train.written = clock.tick;
		if (c.confirms) c.train.confirmed = true;
	}
	return picked;
}

export interface StoredTrip extends TripRecord {
	/** first tick that saw a final status */
	finalizedAt: string | null;
}

/** What CP says now on top of what is stored. A missing value never replaces a known one. */
export function mergeTrip({ poll, train }: Pick<Change, 'poll' | 'train'>, prev: StoredTrip | null, info: TrainInfo | undefined, clock: Clock): StoredTrip {
	// The stored names win: after midnight the train list may already describe the next run.
	const originCode = prev?.originCode || info?.originCode || '';
	const destinationCode = prev?.destinationCode || info?.destinationCode || '';
	return {
		runDate: poll.run,
		trainNumber: poll.trainNumber,
		serviceCode: prev?.serviceCode || info?.serviceCode || '',
		serviceName: prev?.serviceName || info?.serviceName || '',
		originCode,
		originName: prev?.originName || info?.originName || '',
		destinationCode,
		destinationName: prev?.destinationName || info?.destinationName || '',
		status: poll.status,
		delay: poll.delay ?? prev?.delay ?? null,
		maxDelay: maxOf(prev?.maxDelay ?? null, maxOf(train.maxDelay, poll.delay)),
		hasDisruptions: poll.hasDisruptions ?? prev?.hasDisruptions ?? false,
		occupancy: poll.occupancy ?? prev?.occupancy ?? null,
		units: poll.units.length ? poll.units : (prev?.units ?? []),
		stops: mergeStops(readStops(poll), prev?.stops ?? [], originCode, destinationCode),
		firstSeen: prev?.firstSeen ?? clock.iso,
		lastSeen: clock.iso,
		finalizedAt: isFinal(poll.status) ? (prev?.finalizedAt ?? clock.iso) : null,
	};
}

/** Stops CP no longer lists are kept: they may be the ones already passed. */
function mergeStops(now: readonly PolledStop[], before: readonly StopRecord[], originCode: string, destinationCode: string): StopRecord[] {
	if (!now.length) return [...before];
	const left = new Map(before.map((s) => [s.code, s]));
	const all = now.map((s) => {
		const old = left.get(s.code);
		left.delete(s.code);
		return {
			code: s.code,
			arrival: s.arrival ?? old?.arr ?? null,
			departure: s.departure ?? old?.dep ?? null,
			arrDelay: s.arrDelay ?? old?.arrDelay ?? null,
			depDelay: s.depDelay ?? old?.depDelay ?? null,
			platform: s.platform ?? old?.platform ?? null,
		};
	});
	for (const { arr, dep, ...s } of left.values()) all.push({ ...s, arrival: arr, departure: dep });
	return orderStops(all).map((s) => ({
		code: s.code,
		arr: s.code === originCode && s.departure ? null : s.arrival,
		dep: s.code === destinationCode && s.arrival ? null : s.departure,
		arrDelay: s.arrDelay,
		depDelay: s.depDelay,
		platform: s.platform,
	}));
}

/** True when writing `next` would change nothing but lastSeen. */
export function sameTrip(prev: StoredTrip | null, next: StoredTrip): boolean {
	if (!prev) return false;
	return (Object.keys(next) as (keyof StoredTrip)[]).every((k) => k === 'lastSeen' || JSON.stringify(prev[k]) === JSON.stringify(next[k]));
}

// ---------------------------------------------------------------- train list

/** Takes over CP's new list, keeping the trains still being followed, and forgets settled old runs. */
export function replaceRoster(live: Live, old: Roster, list: readonly TrainInfo[], clock: Clock): Roster {
	const roster: Roster = new Map(list.map((t) => [t.trainNumber, t]));
	const listed = new Set(roster.keys());
	for (const [n, t] of live.trains) {
		if (listed.has(n)) continue;
		if (t.run < clock.day && pollNeed(t, clock) !== 'active') live.trains.delete(n);
		else if (old.has(n)) roster.set(n, old.get(n)!);
	}
	return roster;
}

// ---------------------------------------------------------------- summary

const quantile = (sorted: readonly number[], q: number): number | null => sorted[Math.floor(sorted.length * q)] ?? null;
const average = (v: readonly number[]): number | null => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);
const late = (v: readonly number[]): number => v.filter((d) => d >= ON_TIME_LIMIT_S).length;

const SERIES_STEP_MIN = 15;

export function summarise(live: Live, roster: Roster, before: TodayResponse | null, clock: Clock): { network: NetworkMinute; today: TodayResponse } {
	let running = 0;
	let completed = 0;
	let cancelled = 0;
	let notStarted = 0;
	const delays: number[] = [];
	const worst: { n: number; t: LiveTrain; delay: number }[] = [];
	const services = new Map<string, { name: string; running: number; cancelled: number; delays: number[] }>();
	const service = (code: string, name: string) => {
		let s = services.get(code);
		if (!s) services.set(code, (s = { name, running: 0, cancelled: 0, delays: [] }));
		s.name ||= name;
		return s;
	};
	for (const [n, t] of live.trains) {
		const now = isRunning(t, clock);
		const ofToday = t.run === clock.day;
		if (!now && !ofToday) continue;
		const info = roster.get(n);
		const s = service(info?.serviceCode ?? '', info?.serviceName ?? '');
		if (now) {
			running++;
			s.running++;
			if (t.delay !== null) {
				delays.push(t.delay);
				s.delays.push(t.delay);
				if (t.delay > 0) worst.push({ n, t, delay: t.delay });
			}
		} else if (t.status === 'COMPLETED') completed++;
		else if (t.status === 'NOT_STARTED') notStarted++;
		else if (t.status === 'CANCELLED') {
			cancelled++;
			s.cancelled++;
		}
	}
	if (live.gone.day === clock.day) {
		for (const [code, g] of Object.entries(live.gone.services)) {
			completed += g.completed;
			cancelled += g.cancelled;
			service(code, '').cancelled += g.cancelled;
		}
	}
	delays.sort((a, b) => a - b);
	worst.sort((a, b) => b.delay - a.delay || a.n - b.n);
	const stats = {
		avgDelay: average(delays),
		medianDelay: quantile(delays, 0.5),
		maxDelay: delays.at(-1) ?? null,
		delayed5: late(delays),
	};

	const series = before?.runDate === clock.day ? [...before.series] : [];
	const slot = (tick: number) => Math.floor(tick / SERIES_STEP_MIN);
	const last = series.at(-1);
	if (!last || slot(Date.parse(last.ts) / 60_000) < slot(clock.tick)) {
		series.push({ ts: clock.iso, running, medianDelay: stats.medianDelay, delayed5: stats.delayed5 });
	}

	return {
		network: { ts: clock.iso, running, cancelled, ...stats, p90Delay: quantile(delays, 0.9) },
		today: {
			runDate: clock.day,
			updatedAt: clock.iso,
			running,
			completed,
			cancelled,
			notStarted,
			...stats,
			worst: worst.slice(0, 10).map(({ n, t, delay }): TodayTrain => {
				const info = roster.get(n);
				return {
					trainNumber: n,
					serviceName: info?.serviceName ?? '',
					originName: info?.originName ?? '',
					destinationName: info?.destinationName ?? '',
					delay,
					status: t.status,
					lastStationCode: t.lastStation,
				};
			}),
			byService: [...services]
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([code, s]) => ({
					code,
					name: s.name,
					running: s.running,
					avgDelay: average(s.delays),
					delayed5: late(s.delays),
					cancelled: s.cancelled,
				})),
			series,
		},
	};
}
