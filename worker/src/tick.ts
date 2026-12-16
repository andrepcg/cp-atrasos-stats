/** One collector tick: load state, ask CP, merge, write. Four or five D1 queries. */
import type { HealthResponse, TodayResponse } from '@cp/shared';
import { decodeLive, decodeRoster, encodeLive, encodeRoster } from './codec.ts';
import {
	applyPolls,
	choosePolls,
	clockAt,
	mergeTrip,
	pickWrites,
	replaceRoster,
	rowBudget,
	ROWS_PER_TICK,
	sameTrip,
	summarise,
} from './collect.ts';
import { UpstreamError, type TrainSource } from './cp.ts';
import { readState, readTrips, tripKey, writeNetwork, writeState, writeStations, writeTrips, type Meter } from './store.ts';

const ROSTER_EVERY_MIN = 30;
const ROSTER_RETRY_MIN = 5;
/** Past this age new trains are being missed: keep collecting, but report unhealthy. */
const ROSTER_MAX_AGE_MIN = 6 * 60;
const STATIONS_EVERY_MIN = 24 * 60;
const STATIONS_RETRY_MIN = 30;
/** This many trains asked about without one usable answer is an upstream fault, not a quiet night. */
const SUSPICIOUS_EMPTY = 20;

export type Health = Omit<HealthResponse, 'ok'>;

export interface TickResult {
	outcome: 'ok' | 'degraded' | 'failed' | 'duplicate';
	polled: number;
	valid: number;
	changed: number;
	written: number;
	running: number;
	/** already safe to log */
	errors: string[];
	d1: { queries: number; rowsRead: number; rowsWritten: number };
}

/** `connect` may throw an UpstreamError when the configuration is incomplete. */
export async function tick(db: D1Database, connect: () => TrainSource, scheduledTime: number): Promise<TickResult> {
	const clock = clockAt(scheduledTime);
	const result: TickResult = {
		outcome: 'ok',
		polled: 0,
		valid: 0,
		changed: 0,
		written: 0,
		running: 0,
		errors: [],
		d1: { queries: 0, rowsRead: 0, rowsWritten: 0 },
	};
	const meter: Meter = (meta) => {
		result.d1.queries++;
		result.d1.rowsRead += meta.rows_read ?? 0;
		result.d1.rowsWritten += meta.rows_written ?? 0;
	};
	const commit = async (statements: D1PreparedStatement[]) => {
		for (const { meta } of await db.batch(statements)) meter(meta);
	};

	const state = await readState(db, ['roster', 'live', 'today', 'health'], meter);
	const live = decodeLive(state.live);
	// Cron delivers at least once, and a slow tick may finish after its successor.
	if (live.tick >= clock.tick) return { ...result, outcome: 'duplicate' };

	let { roster, tick: rosterTick } = decodeRoster(state.roster);
	let lastUpstreamStatus: number | null = null;
	const failed = (e: unknown) => {
		if (!(e instanceof UpstreamError)) throw e;
		result.errors.push(e.message);
		lastUpstreamStatus = e.status;
	};
	const health = (ok: boolean): string => {
		const old = safeHealth(state.health);
		return JSON.stringify({
			lastSuccess: ok ? clock.iso : old.lastSuccess,
			lastAttempt: clock.iso,
			consecutiveFailures: ok ? 0 : old.consecutiveFailures + 1,
			lastUpstreamStatus: result.errors.length ? lastUpstreamStatus : old.lastUpstreamStatus,
		} satisfies Health);
	};

	let newRoster: string | undefined;
	try {
		const source = connect();

		if (clock.tick >= Math.max(rosterTick + ROSTER_EVERY_MIN, live.rosterRetry)) {
			try {
				roster = replaceRoster(live, roster, await source.trains(), clock);
				rosterTick = clock.tick;
				newRoster = encodeRoster(roster, clock.tick);
			} catch (e) {
				if (!roster.size) throw e;
				failed(e);
				live.rosterRetry = clock.tick + ROSTER_RETRY_MIN;
			}
		}

		// The train list is a large payload too: skip the rotating slice in the tick that parses it.
		const { numbers, cursor } = choosePolls(live, roster, clock, !newRoster);
		const answers = numbers.length ? await source.details(numbers) : {};
		const { changes, valid } = applyPolls(live, numbers, answers, roster, clock);
		if (!valid && numbers.length >= SUSPICIOUS_EMPTY) throw new UpstreamError('details', 'no usable entries');
		Object.assign(result, { polled: numbers.length, valid, changed: changes.length });

		const picked = pickWrites(changes, rowBudget(live.rows, clock), clock);
		const stored = await readTrips(db, picked.map(({ poll }) => [poll.run, poll.trainNumber]), meter);
		const rows = picked.flatMap((c) => {
			const prev = stored.get(tripKey(c.poll.run, c.poll.trainNumber)) ?? null;
			const next = mergeTrip(c, prev, roster.get(c.poll.trainNumber), clock);
			return sameTrip(prev, next) ? [] : [next];
		});
		const statements = rows.length ? [writeTrips(db, rows)] : [];

		if (clock.tick >= live.stationsDue && !newRoster) {
			try {
				statements.push(writeStations(db, await source.stations()));
				live.stationsDue = clock.tick + STATIONS_EVERY_MIN;
			} catch (e) {
				failed(e);
				live.stationsDue = clock.tick + STATIONS_RETRY_MIN;
			}
		}

		const utcDay = clock.iso.slice(0, 10);
		live.rows = { day: utcDay, n: (live.rows.day === utcDay ? live.rows.n : 0) + rows.length + ROWS_PER_TICK };
		live.cursor = cursor;
		live.tick = clock.tick;
		const { network, today } = summarise(live, roster, safeToday(state.today), clock);
		const fresh = clock.tick - rosterTick <= ROSTER_MAX_AGE_MIN;

		// One transaction: fingerprints in `live` and the rows they describe never disagree.
		await commit([
			...statements,
			writeNetwork(db, network),
			writeState(
				db,
				{
					...(newRoster && { roster: newRoster }),
					live: encodeLive(live),
					today: JSON.stringify(today),
					health: health(fresh),
				},
				clock.iso,
			),
		]);
		result.written = rows.length;
		result.running = network.running;
		if (result.errors.length || !fresh) result.outcome = 'degraded';
	} catch (e) {
		if (!(e instanceof UpstreamError)) {
			// our own fault or D1's: make it visible in the health and in the cron's status
			await commit([writeState(db, { health: health(false) }, clock.iso)]).catch(() => {});
			throw e;
		}
		failed(e);
		result.outcome = 'failed';
		await commit([writeState(db, { ...(newRoster && { roster: newRoster }), health: health(false) }, clock.iso)]);
	}
	return result;
}

const NO_HEALTH: Health = { lastSuccess: null, lastAttempt: null, consecutiveFailures: 0, lastUpstreamStatus: null };

export function safeHealth(json: string | undefined): Health {
	return { ...NO_HEALTH, ...safeParse<Health>(json) };
}

function safeToday(json: string | undefined): TodayResponse | null {
	const t = safeParse<TodayResponse>(json);
	return Array.isArray(t?.series) ? t : null;
}

function safeParse<T>(json: string | undefined): T | null {
	try {
		return json ? (JSON.parse(json) as T) : null;
	} catch {
		return null;
	}
}
