/** Pure logic over single runs, used by the pages of a train and of a day. */
import { emptyHist, histBin, MIN_SAMPLE, ON_TIME_LIMIT_S, parseHm, weekday, type TrainFile } from '@cp/shared';
import { formatDelay, formatDuration, formatStatus } from '../../lib/format.ts';

export interface RunLike {
	status: string;
	delay: number | null;
}

/** untracked = scheduled, but never had real-time data. lost = followed, but the arrival was not recorded. */
export type RunState = 'measured' | 'cancelled' | 'untracked' | 'lost';
export const runState = (r: RunLike): RunState =>
	r.status === 'CANCELLED' ? 'cancelled' : r.delay !== null ? 'measured' : r.status === 'UNTRACKED' ? 'untracked' : 'lost';

export type Tally = Record<RunState, number>;
export function tally(runs: readonly RunLike[]): Tally {
	const t: Tally = { measured: 0, cancelled: 0, untracked: 0, lost: 0 };
	for (const r of runs) t[runState(r)]++;
	return t;
}

/** When many runs have no arrival, a share "of the trains" would claim too much. */
export const mostMeasured = (t: { measured: number; trips: number }) => t.measured >= 0.9 * t.trips;

/** The result of a run inside a sentence. */
export function runText(r: RunLike): string {
	const s = runState(r);
	if (s === 'lost') return 'chegada não registada';
	if (s !== 'measured') return formatStatus(r.status).toLowerCase();
	const d = r.delay!;
	if (Math.abs(d) < 60) return 'chegou à tabela';
	return d < 0 ? `chegou ${formatDuration(-d)} adiantado` : `chegou com ${formatDelay(d).slice(1)} de atraso`;
}

export interface WeekdayRuns {
	/** 0 = Monday */
	day: number;
	trips: number;
	cancelled: number;
	measured: number;
	onTime: number;
	hist: number[];
}
export function byWeekday(runs: TrainFile['runs']): WeekdayRuns[] {
	const out = Array.from({ length: 7 }, (_, day): WeekdayRuns => ({ day, trips: 0, cancelled: 0, measured: 0, onTime: 0, hist: emptyHist() }));
	for (const r of runs) {
		const w = out[weekday(r.date)]!;
		w.trips++;
		if (r.status === 'CANCELLED') w.cancelled++;
		else if (r.delay !== null) {
			w.measured++;
			if (r.delay < ON_TIME_LIMIT_S) w.onTime++;
			w.hist[histBin(r.delay)]!++;
		}
	}
	return out;
}

type Stop = TrainFile['stops'][number];
export interface Leg {
	from: Stop;
	to: Stop;
	/** rise of the median delay, seconds */
	lost: number;
}
/** The stretch where the typical delay grows the most. Null when it never grows by a full minute. */
export function worstLeg(stops: readonly Stop[]): Leg | null {
	let worst: Leg | null = null;
	let prev: Stop | null = null;
	for (const s of stops) {
		if (s.measured < MIN_SAMPLE || s.medianDelay === null) continue;
		if (prev) {
			const lost = s.medianDelay - prev.medianDelay!;
			if (lost >= 60 && (!worst || lost > worst.lost)) worst = { from: prev, to: s, lost };
		}
		prev = s;
	}
	return worst;
}

/** Scheduled journey time in seconds, also across midnight. */
export function journey(departure: string | null, arrival: string | null): number | null {
	const a = parseHm(departure);
	const b = parseHm(arrival);
	return a === null || b === null ? null : ((b - a + 1440) % 1440) * 60;
}
