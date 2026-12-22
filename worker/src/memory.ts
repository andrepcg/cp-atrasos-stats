/** What the collector remembers between ticks, and the health derived from it. */
import type { HealthResponse } from '@cp/shared';

/** Times are ticks (minutes since the epoch), days are service days, timestamps UTC ISO. */
export interface Memory {
	// CP
	lastSuccess: string | null;
	lastAttempt: string | null;
	consecutiveFailures: number;
	lastUpstreamStatus: number | null;
	/** no CP call before this tick */
	cpRetry: number;
	quota: number | null;
	keysDay: string;
	/** last time fe-config.json was asked for, successfully or not */
	keysTried: number;
	/** /trains */
	listDay: string;
	listRetry: number;
	listSuccess: string | null;
	listSize: number;
	stationsDay: string;
	stationsRetry: number;
	/** the roster had nothing left to ask for this date: do not scan it again before this tick */
	rosterIdle: number;
	rosterDate: string;
	// live feed: comboios.live, or CP's station boards while it is down
	liveSuccess: string | null;
	liveFails: number;
	/** the feed was empty while trains were running, and has shown none since */
	liveDown: boolean;
	/** no live call before this tick */
	liveRetry: number;
	/** ticks of the successful reads of comboios.live, and of all station boards, in the last day or so */
	liveReads: number[];
}

const EMPTY: Memory = {
	lastSuccess: null,
	lastAttempt: null,
	consecutiveFailures: 0,
	lastUpstreamStatus: null,
	cpRetry: 0,
	quota: null,
	keysDay: '',
	keysTried: 0,
	listDay: '',
	listRetry: 0,
	listSuccess: null,
	listSize: 0,
	stationsDay: '',
	stationsRetry: 0,
	rosterIdle: 0,
	rosterDate: '',
	liveSuccess: null,
	liveFails: 0,
	liveDown: false,
	liveRetry: 0,
	liveReads: [],
};

export function safeParse<T>(json: string | undefined): T | null {
	try {
		return json ? (JSON.parse(json) as T) : null;
	} catch {
		return null;
	}
}

/** One failure is a hiccup. */
const FALLBACK_FAILS = 2;
/** comboios.live is down: time to read CP's station boards instead. */
export const onFallback = (m: Pick<Memory, 'liveDown' | 'liveFails'>) => m.liveDown || m.liveFails >= FALLBACK_FAILS;

export const readMemory = (json: string | undefined): Memory => ({ ...EMPTY, ...safeParse<Memory>(json) });

const CP_OK_MS = 10 * 60_000;
/** Longer, and the day's network data drops below the 90% that make a full day. */
const LIVE_OK_MS = 2 * 3_600_000;
/** New train numbers are being missed by then. */
const LIST_OK_MS = 3 * 86_400_000;

/**
 * All fields but lastLiveSuccess describe the CP side. `ok` also needs the live feed and a current
 * train list: "not ok" with both successes recent means that the list is what is missing.
 */
export function healthOf(memory: string | undefined, now: number): HealthResponse {
	const m = readMemory(memory);
	const within = (iso: string | null, ms: number) => iso !== null && now - Date.parse(iso) < ms;
	return {
		ok: within(m.lastSuccess, CP_OK_MS) && within(m.liveSuccess, LIVE_OK_MS) && within(m.listSuccess, LIST_OK_MS),
		lastSuccess: m.lastSuccess,
		lastAttempt: m.lastAttempt,
		consecutiveFailures: m.consecutiveFailures,
		lastUpstreamStatus: m.lastUpstreamStatus,
		lastLiveSuccess: m.liveSuccess,
		liveFallback: onFallback(m),
	};
}
