/** What to believe and when to ask again. No I/O and no clock. Times are minutes since the epoch. */
import {
	addDays,
	lisbonTime,
	parseHm,
	RUNNING_STATUSES,
	serviceDay,
	SERVICE_DAY_START_HOUR,
	UNTRACKED,
	type StopRecord,
} from '@cp/shared';
import { serviceOf, type Service, type Timetable, type TimetableStop } from './cp.ts';
import type { LiveTrain } from './live.ts';

// ---------------------------------------------------------------- time

export interface Clock {
	tick: number;
	/** UTC ISO of the tick, floored to the minute */
	iso: string;
	/** service day */
	day: string;
	/** between midnight and the start of the service day: the calendar date, else null */
	smallHours: string | null;
}

export function clockAt(ms: number): Clock {
	const tick = Math.floor(ms / 60_000);
	const at = new Date(tick * 60_000);
	const { date, hour } = lisbonTime(at);
	return { tick, iso: at.toISOString(), day: serviceDay(at), smallHours: hour < SERVICE_DAY_START_HOUR ? date : null };
}

/** Tick of a Lisbon wall-clock hour: Lisbon is at UTC+0 or UTC+1. */
export function lisbonTick(date: string, hour: number): number {
	const winter = Date.parse(`${date}T00:00:00Z`) / 60_000 + hour * 60;
	return lisbonTime(new Date(winter * 60_000)).hour === hour ? winter : winter - 60;
}

/** Scheduled departure and arrival. Every step backwards in the list of times is a midnight. */
export function scheduleOf(runDate: string, stops: readonly Pick<TimetableStop, 'arr' | 'dep'>[]): { depAt: number; arrAt: number } {
	let first: number | null = null;
	let last = 0;
	for (const s of stops) {
		for (const hm of [s.arr, s.dep]) {
			let m = parseHm(hm);
			if (m === null) continue;
			// small steps backwards are sloppy data, not another day
			while (first !== null && m < last - 720) m += 1440;
			first ??= m;
			last = Math.max(last, m);
		}
	}
	const midnight = lisbonTick(runDate, 12) - 720;
	return { depAt: midnight + (first ?? 0), arrAt: midnight + last };
}

// ---------------------------------------------------------------- runs

/** The part of a trips row that timetable answers change. */
export interface Run {
	runDate: string;
	trainNumber: number;
	destinationCode: string;
	status: string;
	delay: number | null;
	maxDelay: number | null;
	hasDisruptions: boolean;
	occupancy: number | null;
	stops: StopRecord[];
	depAt: number;
	arrAt: number;
	due: number | null;
	overlay: string | null;
	reads: number;
	misses: number;
}

export interface NewRun extends Run {
	serviceCode: string;
	serviceName: string;
	originCode: string;
	originName: string;
	destinationName: string;
}

/** Time for the arrival to show up at CP. */
const AFTER_ARRIVAL = 3;
const GIVE_UP = 240;
/** Pauses between reads of a train that is still running. */
const STILL_RUNNING = [3, 6, 12, 24, 30];
/** Pauses after a read without usable delays: about 15 and 60 min after the arrival. */
const NO_DATA = [12, 45];
/** By then the number may belong to the next day's run. */
const NEXT_RUN = 23 * 60;

/** A run as its timetable describes it, before anything is known about its delays. */
export function planRun(runDate: string, t: Timetable, services: readonly Service[], tick: number): NewRun {
	const first = t.stops[0]!;
	const last = t.stops.at(-1)!;
	const [serviceCode, serviceName] = serviceOf(services, first.code, last.code) ?? [t.serviceCode, t.serviceName];
	const { depAt, arrAt } = scheduleOf(runDate, t.stops);
	return {
		runDate,
		trainNumber: t.trainNumber,
		serviceCode,
		serviceName,
		originCode: first.code,
		originName: first.name,
		destinationCode: last.code,
		destinationName: last.name,
		status: 'NOT_STARTED',
		delay: null,
		maxDelay: null,
		hasDisruptions: false,
		occupancy: null,
		stops: t.stops.map((s) => ({ code: s.code, arr: s.arr, dep: s.dep, arrDelay: null, depDelay: null, platform: s.platform })),
		depAt,
		arrAt,
		due: arrAt + AFTER_ARRIVAL,
		// before the departure CP can only be talking about an earlier run
		overlay: tick < depAt ? t.signature : null,
		reads: 0,
		misses: 0,
	};
}

/** Expected end of a run the live feed still shows as running; null when it does not. */
export function liveArrival(run: Pick<Run, 'runDate' | 'arrAt'>, live: LiveTrain | undefined): number | null {
	if (!live || live.run !== run.runDate || !RUNNING_STATUSES.includes(live.status)) return null;
	return Math.ceil(run.arrAt + Math.max(0, live.delay ?? 0) / 60);
}

/** Where to postpone a due read to without asking CP, null when it is time to ask. */
export function postpone(run: Pick<Run, 'runDate' | 'arrAt'>, live: LiveTrain | undefined, tick: number): number | null {
	const arrival = liveArrival(run, live);
	const due = Math.min(arrival === null ? 0 : arrival + AFTER_ARRIVAL, run.arrAt + GIVE_UP);
	// a change of one minute is not worth the write
	return due > tick + 1 ? due : null;
}

/** Too late to ask: CP may already be describing the next run. */
export const expired = (run: Pick<Run, 'depAt'>, tick: number) => tick >= run.depAt + NEXT_RUN;

/**
 * CP's delays carry no date. They belong to this run unless
 * - it has not departed yet,
 * - they claim an arrival that has not happened yet, or
 * - they are exactly what CP already said before the departure. Two on-time runs can look the same
 *   though, so that does not count when the live feed, which has reliable dates, saw this run move
 *   (maxDelay is set). Without any live feed to ask, a run on time at every stop is believed.
 */
export function believable(run: Run, t: Timetable, tick: number, liveUp: boolean): boolean {
	if (!t.status || tick < run.depAt) return false;
	if (t.status === 'COMPLETED') {
		const late = t.stops.at(-1)!.arrDelay ?? t.delay ?? 0;
		if (run.arrAt + late / 60 > tick + 1) return false;
	}
	if (t.signature !== run.overlay) return true;
	return run.maxDelay !== null || (t.trivial && !liveUp);
}

/** The run after one more answer from CP; null = no timetable in it. `due` is null once it is settled. */
export function applyRead(run: Run, t: Timetable | null, tick: number, liveUp: boolean): Run {
	const giveUp = run.arrAt + GIVE_UP;
	if (t?.suppressed && tick >= run.depAt) return { ...run, status: 'CANCELLED', due: null };
	if (!t || !believable(run, t, tick, liveUp)) {
		const misses = run.misses + 1;
		const pause = NO_DATA[run.misses];
		// the live feed said so and CP has nothing to the contrary
		if (run.status === 'CANCELLED') return { ...run, misses, due: null };
		if (pause === undefined || tick >= giveUp) return { ...unfinished(run), misses };
		return { ...run, misses, due: tick + pause };
	}
	const next: Run = {
		...run,
		status: t.status!,
		delay: t.delay ?? run.delay,
		maxDelay: maxDelay(run.maxDelay, t.delay),
		hasDisruptions: run.hasDisruptions || t.hasDisruptions,
		occupancy: t.occupancy ?? run.occupancy,
		stops: mergeStops(run.stops, t.stops),
		due: null,
	};
	if (t.status === 'COMPLETED' || t.status === 'CANCELLED') return next;
	if (tick >= giveUp) return t.lastStation === run.destinationCode ? { ...next, status: 'COMPLETED' } : next;
	const pause = STILL_RUNNING[Math.min(run.reads, STILL_RUNNING.length - 1)]!;
	const arrival = run.arrAt + (t.stops.at(-1)!.arrDelay ?? t.delay ?? 0) / 60;
	return { ...next, reads: run.reads + 1, due: Math.min(giveUp, Math.max(tick + pause, Math.ceil(arrival) + AFTER_ARRIVAL)) };
}

/** A run nobody will ask about again: it keeps its last status, if it ever had one. */
export function unfinished(run: Run): Run {
	return { ...run, status: run.status === 'NOT_STARTED' ? UNTRACKED : run.status, due: null };
}

/** CP rounds to the minute, so only a clearly higher value beats what the live feed saw in seconds. */
function maxDelay(known: number | null, cp: number | null): number | null {
	return known === null ? cp : cp !== null && cp >= known + 60 ? cp : known;
}

/** The new list decides about the stops, but a missing value never replaces a known one. */
function mergeStops(before: readonly StopRecord[], now: readonly TimetableStop[]): StopRecord[] {
	return now.map((s, i) => {
		const old = before[i]?.code === s.code ? before[i] : before.find((b) => b.code === s.code);
		return {
			code: s.code,
			arr: s.arr,
			dep: s.dep,
			arrDelay: s.arrDelay ?? old?.arrDelay ?? null,
			depDelay: s.depDelay ?? old?.depDelay ?? null,
			platform: s.platform ?? old?.platform ?? null,
		};
	});
}

// ---------------------------------------------------------------- pacing

/** 2^fails growth from `base` to `cap` minutes. */
export const backoff = (base: number, fails: number, cap: number) => Math.min(cap, base * 2 ** Math.min(fails, 12));

/**
 * CP calls per tick. The quota (x-ratelimit-limit: 2000, shared with the visitors of www.cp.pt) is
 * advisory: CP keeps answering at 0. Go at half speed while it is nearly used up.
 */
export const callBudget = (quota: number | null) => (quota !== null && quota < 200 ? 12 : 25);

/** UTC ISO instant at which serviceDay() turns to `date`. */
export const serviceDayStart = (date: string) => new Date(lisbonTick(date, SERVICE_DAY_START_HOUR) * 60_000).toISOString();

/** Run dates the live feed may plausibly report. */
export const plausibleDates = (day: string) => [addDays(day, -1), day, addDays(day, 1)];
