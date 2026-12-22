/**
 * One collector tick. The live feed and CP are separate: each commits its own results, and neither
 * stops the other. While comboios.live is down, CP's station boards take the place of the live feed.
 * A tick that fetches CP's train list (700 KB of JSON) does nothing else.
 */
import { addDays, parseHm, type TodayResponse } from '@cp/shared';
import { addBoard, BOARD_COST, BOARDS, BOARDS_PER_TICK, boardVehicles, currentRound, isComplete, isUsable, type OpenRun, type Round } from './boards.ts';
import { cpClient, fetchKeys, sameKeys, type CpClient, type Keys, type Timetable, type TimetableAnswer } from './cp.ts';
import { UpstreamError } from './http.ts';
import { fetchVehicles, FRESH_MIN, isDown, LIVE_EVERY_MIN, summarise, type DayCount, type Snapshot, type Vehicle } from './live.ts';
import { onFallback, readMemory, safeParse, type Memory } from './memory.ts';
import { applyRead, backoff, CALLS_PER_TICK, clockAt, expired, planRun, plausibleDates, postpone, settledSignature, unfinished, watched, type Clock, type NewRun, type Run } from './rules.ts';
import {
	addToRoster,
	claimTick,
	countDay,
	insertTrips,
	postponeTrips,
	readDue,
	readOpenRuns,
	readRoster,
	readState,
	updateFromLive,
	updateRoster,
	updateTrips,
	writeNetwork,
	writeRoster,
	writeSettled,
	writeState,
	writeStations,
	type RosterEntry,
	type RosterUpdate,
} from './store.ts';

/** fe-config.json at most once in this many minutes, whatever happens. */
const KEYS_EVERY_MIN = 5;
/** Simultaneous CP calls. */
const PARALLEL = 4;
/** No new CP call after this: a tick must be over before the next one starts. */
const DEADLINE_MS = 40_000;
/** This many unusable answers and not one good one is an upstream fault, not a few odd trains. */
const SUSPICIOUS = 5;
/** Asked again after 10, 20 and 40 min, then given up for the day. */
const MAX_TRAIN_FAILS = 4;
/** Longer than any run and its reads. */
const KEEP_LIVE_READS_MIN = 36 * 60;
/** A list this much shorter than the last one is taken for a broken answer. */
const MIN_LIST_SHARE = 0.5;

export interface TickResult {
	outcome: 'ok' | 'failed' | 'duplicate';
	kind: 'list' | 'stations' | 'trains' | 'waiting';
	cpCalls: number;
	planned: number;
	settled: number;
	stillRunning: number;
	noData: number;
	postponed: number;
	/** trains without a usable answer */
	unusable: number;
	/** vehicles in the live feed, null when it was not read */
	live: number | null;
	quota: number | null;
	/** already safe to log */
	errors: string[];
	d1: { queries: number; rowsRead: number; rowsWritten: number };
}

export interface Options {
	fetcher?: typeof fetch;
	/** see Env.STUB_URL */
	stub?: string | undefined;
}

interface Job {
	train: number;
	date: string;
	/** a final read… */
	run?: Run;
	/** …or a schedule */
	entry?: RosterEntry;
}

export async function tick(db: D1Database, scheduledTime: number, options: Options = {}): Promise<TickResult> {
	return new Tick(db, clockAt(scheduledTime), options).run();
}

class Tick {
	private readonly db: D1Database;
	private readonly clock: Clock;
	private readonly fetcher: typeof fetch;
	private readonly stub: string | undefined;
	private readonly started = Date.now();
	private memory!: Memory;
	private keys: Keys | null = null;
	private snapshot: Snapshot | null = null;
	private today: TodayResponse | null = null;
	private round: Round | null = null;
	private readonly result: TickResult = {
		outcome: 'ok',
		kind: 'trains',
		cpCalls: 0,
		planned: 0,
		settled: 0,
		stillRunning: 0,
		noData: 0,
		postponed: 0,
		unusable: 0,
		live: null,
		quota: null,
		errors: [],
		d1: { queries: 0, rowsRead: 0, rowsWritten: 0 },
	};

	constructor(db: D1Database, clock: Clock, { fetcher = fetch, stub }: Options) {
		this.db = db;
		this.clock = clock;
		// the runtime's fetch must not be called as a method of something else
		this.fetcher = (url, init) => fetcher(url, init);
		this.stub = stub || undefined;
	}

	async run(): Promise<TickResult> {
		const { clock, result } = this;
		if (!(await claimTick(this.db, clock.iso, this.meter))) return { ...result, outcome: 'duplicate' };
		const state = await readState(this.db, ['memory', 'keys', 'live', 'today', 'boards'], this.meter);
		const memory = (this.memory = readMemory(state.memory));
		this.keys = safeParse<Keys>(state.keys);
		this.snapshot = safeParse<Snapshot>(state.live);
		const today = safeParse<TodayResponse>(state.today);
		this.today = Array.isArray(today?.series) ? today : null;
		this.round = safeParse<Round>(state.boards);

		const isDue = (day: string, retry: number) => day !== clock.day && clock.tick >= retry;
		if (clock.tick < memory.cpRetry) result.kind = 'waiting';
		else if (isDue(memory.listDay, memory.listRetry)) result.kind = 'list';
		else if (isDue(memory.stationsDay, memory.stationsRetry)) result.kind = 'stations';

		if (result.kind !== 'list') await this.live();
		const statements = result.kind === 'waiting' ? [] : await this.cp();
		const fresh = this.freshSnapshot();
		// One row per minute although the feed is read less often: "how it was, as known then".
		if (fresh) statements.push(writeNetwork(this.db, { ts: clock.iso, ...fresh.stats }));
		await this.commit([...statements, writeState(this.db, { memory: JSON.stringify(memory) }, clock.iso)]);
		result.quota = memory.quota;
		return result;
	}

	private readonly meter = (meta: D1Meta) => {
		this.result.d1.queries++;
		this.result.d1.rowsRead += meta.rows_read ?? 0;
		this.result.d1.rowsWritten += meta.rows_written ?? 0;
	};

	private async commit(statements: D1PreparedStatement[]): Promise<D1Result[]> {
		const results = await this.db.batch(statements);
		for (const { meta } of results) this.meter(meta);
		return results;
	}

	private failed(e: unknown): UpstreamError {
		if (!(e instanceof UpstreamError)) throw e;
		this.result.outcome = 'failed';
		this.result.errors.push(e.message);
		return e;
	}

	/** Null when it is too old, or will be in `ahead` minutes. */
	private freshSnapshot(ahead = 0): Snapshot | null {
		return this.snapshot && this.clock.tick + ahead - this.snapshot.tick <= FRESH_MIN ? this.snapshot : null;
	}

	// ------------------------------------------------------------ live feed

	private async live(): Promise<void> {
		const { db, clock, memory } = this;
		if (clock.tick < memory.liveRetry) return;
		try {
			const vehicles = await fetchVehicles(this.fetcher, plausibleDates(clock.day), this.stub);
			const results = await this.commit([
				updateFromLive(db, vehicles, clock.iso),
				addToRoster(db, vehicles),
				countDay(db, clock.day, clock.tick),
			]);
			const counts = results[2]!.results as DayCount[];
			const down = isDown(vehicles, counts, memory.liveDown);
			// what was known a moment ago, from the station boards or from this feed, is better than nothing
			const usable = this.freshSnapshot(LIVE_EVERY_MIN)?.stats.running ?? null;
			if (!down || usable === null) await this.summarise(down ? null : vehicles, counts);
			memory.liveDown = down;
			memory.liveFails = 0;
			memory.liveRetry = clock.tick + LIVE_EVERY_MIN;
			this.result.live = vehicles.length;
			// not a read: a train missing from it may well have run
			if (down) return void this.failed(new UpstreamError('live feed', 'empty while trains are running'));
			memory.liveSuccess = clock.iso;
			this.liveRead(clock.tick);
		} catch (e) {
			const { retryAfter, refused } = this.failed(e);
			memory.liveRetry = clock.tick + Math.max(retryAfter, backoff(refused ? 10 : 2, memory.liveFails++, 60));
		}
	}

	/** Notes that any train with real-time data that was under way at `tick` has been seen. */
	private liveRead(tick: number): void {
		this.memory.liveReads = [...this.memory.liveReads.filter((t) => t > this.clock.tick - KEEP_LIVE_READS_MIN), tick];
	}

	private async summarise(vehicles: readonly Vehicle[] | null, counts: readonly DayCount[]): Promise<void> {
		const { snapshot, today } = summarise(vehicles, counts, this.today, this.clock);
		await this.commit([writeState(this.db, { live: JSON.stringify(snapshot), today: JSON.stringify(today) }, this.clock.iso)]);
		this.snapshot = snapshot;
		this.today = today;
	}

	/**
	 * Goes on with the round over the station boards, while they are needed. Returns how many were
	 * asked for. A board that fails is left out; only a refusal concerns the other CP calls.
	 */
	private async boards(): Promise<number> {
		const { db, clock, memory } = this;
		if (!onFallback(memory)) return 0;
		let round = currentRound(this.round, clock);
		if (!round) return 0;
		const { date } = round;
		const stations = BOARDS.slice(round.next, round.next + BOARDS_PER_TICK);
		for (const station of stations) {
			this.result.cpCalls++;
			const entries = await this.withKeys((cp) => cp.board(station, date)).catch((e) => {
				if (this.failed(e).refused) throw e;
				return null;
			});
			round = addBoard(round, entries, date !== clock.day);
		}
		await this.commit([writeState(db, { boards: JSON.stringify(round) }, clock.iso)]);
		if (isComplete(round) && isUsable(round)) {
			const [runs] = await this.commit([readOpenRuns(db, clock.day, clock.tick)]);
			const open = runs!.results as OpenRun[];
			// like the live feed, the boards have reliable dates: what they say is stored with the trips
			const [, day] = await this.commit([updateFromLive(db, boardVehicles(open, round, round.start), clock.iso), countDay(db, clock.day, clock.tick)]);
			const counts = day!.results as DayCount[];
			const vehicles = boardVehicles(open, round, clock.tick);
			const running = vehicles.filter((v) => v.delay !== null);
			// CP without any delays while trains run is no better than an empty feed
			if (!isDown(running, counts, false)) {
				await this.summarise(vehicles, counts);
				memory.liveSuccess = clock.iso;
				// dated to its start: trains that departed since may not have been on their board yet
				if (!round.missed) this.liveRead(round.start);
				this.result.live = running.length;
			}
		}
		return stations.length;
	}

	// ------------------------------------------------------------ CP

	private async cp(): Promise<D1PreparedStatement[]> {
		const { clock, memory, result } = this;
		const statements: D1PreparedStatement[] = [];
		memory.lastAttempt = clock.iso;
		try {
			if (memory.keysDay !== clock.day && clock.tick >= memory.keysTried + (this.keys ? 30 : KEYS_EVERY_MIN)) {
				await this.renewKeys().catch((e) => {
					// yesterday's keys will do while the config is unreachable
					if (!this.keys) throw e;
					this.failed(e);
				});
			}
			if (!this.keys) throw new UpstreamError('CP config', 'no keys yet');
			if (result.kind === 'list') statements.push(...(await this.list()));
			else if (result.kind === 'stations') statements.push(await this.stations());
			else await this.trains(statements, CALLS_PER_TICK - BOARD_COST * (await this.boards()));
			memory.lastSuccess = clock.iso;
			memory.consecutiveFailures = 0;
		} catch (e) {
			const { status, refused, retryAfter } = this.failed(e);
			memory.lastUpstreamStatus = status;
			const wait = backoff(refused ? 5 : 1, memory.consecutiveFailures++, refused ? 120 : 30);
			memory.cpRetry = clock.tick + Math.min(12 * 60, Math.max(retryAfter, wait));
		}
		return statements;
	}

	/** True when CP now publishes other keys than the ones in use. */
	private async renewKeys(): Promise<boolean> {
		const { clock, memory } = this;
		if (clock.tick < memory.keysTried + KEYS_EVERY_MIN) return false;
		memory.keysTried = clock.tick;
		const keys = await fetchKeys(this.fetcher, this.stub);
		memory.keysDay = clock.day;
		const changed = !sameKeys(this.keys, keys);
		this.keys = keys;
		if (changed) await this.commit([writeState(this.db, { keys: JSON.stringify(keys) }, clock.iso)]);
		return changed;
	}

	/** Runs `use`, and once more when CP refused the keys and has published new ones since. */
	private async withKeys<T>(use: (client: CpClient) => Promise<T>): Promise<T> {
		const attempt = async () => {
			const client = cpClient(this.keys!, this.fetcher, this.stub);
			try {
				return await use(client);
			} finally {
				this.memory.quota = client.quota ?? this.memory.quota;
			}
		};
		try {
			return await attempt();
		} catch (e) {
			if (!(e instanceof UpstreamError) || (e.status !== 401 && e.status !== 403)) throw e;
			const changed = await this.renewKeys().catch((e) => (this.failed(e), false));
			if (!changed) throw e;
			return attempt();
		}
	}

	private async list(): Promise<D1PreparedStatement[]> {
		const { db, clock, memory, result } = this;
		// Saved first: should this tick be killed for its CPU time, the next ones must get on with their work.
		memory.listRetry = clock.tick + (memory.listSuccess ? 60 : 5);
		await this.commit([writeState(db, { memory: JSON.stringify(memory) }, clock.iso)]);
		result.cpCalls++;
		const trains = await this.withKeys((cp) => cp.trains());
		if (trains.length < memory.listSize * MIN_LIST_SHARE) throw new UpstreamError('CP trains', 'list is suspiciously short');
		memory.listDay = clock.day;
		memory.listSuccess = clock.iso;
		memory.listSize = trains.length;
		memory.rosterIdle = 0;
		return writeRoster(db, trains);
	}

	private async stations(): Promise<D1PreparedStatement> {
		const { clock, memory, result } = this;
		memory.stationsRetry = clock.tick + 60;
		result.cpCalls++;
		const stations = await this.withKeys((cp) => cp.stations());
		memory.stationsDay = clock.day;
		return writeStations(this.db, stations);
	}

	/** Timetable calls: final reads of arrived trains, then the schedules of trains not asked about today. */
	private async trains(statements: D1PreparedStatement[], budget: number): Promise<void> {
		const { db, clock, memory, result } = this;
		if (!memory.listSuccess) throw new UpstreamError('CP trains', 'no list yet');
		const liveTrains = this.freshSnapshot()?.trains ?? {};
		const date = clock.smallHours ?? clock.day;

		let open: RosterEntry[] = [];
		if (clock.tick >= memory.rosterIdle || date !== memory.rosterDate) {
			memory.rosterDate = date;
			const running = Object.keys(liveTrains).map(Number);
			open = await readRoster(db, { date, smallHours: clock.smallHours !== null, running, tick: clock.tick, limit: budget }, this.meter);
			if (!open.length) memory.rosterIdle = clock.tick + 10;
		}

		const reads: Run[] = [];
		const changed: Run[] = [];
		const postponed: { runDate: string; trainNumber: number; due: number }[] = [];
		for (const run of await readDue(db, clock.tick, 2 * budget, this.meter)) {
			const later = postpone(run, liveTrains[run.trainNumber], clock.tick);
			if (expired(run, clock.tick)) changed.push(unfinished(run));
			else if (later !== null) postponed.push({ ...run, due: later });
			else reads.push(run);
		}
		result.postponed = postponed.length;
		// Schedules get a third of the calls even then: early trains should be planned before they depart.
		const maxReads = Math.max(Math.ceil((budget * 2) / 3), budget - open.length);
		const jobs: Job[] = reads.slice(0, maxReads).map((run) => ({ train: run.trainNumber, date: run.runDate, run }));
		for (const entry of open.slice(0, budget - jobs.length)) jobs.push({ train: entry.trainNumber, date, entry });

		const { answers, error } = await this.ask(jobs);
		// "does not run that day" is no answer for a train planned from that day's timetable
		result.unusable = [...answers].filter(([job, a]) => a.kind === 'bad' || (a.kind === 'off' && job.run)).length;
		if (result.unusable >= SUSPICIOUS && result.unusable === answers.size) throw new UpstreamError('CP timetable', 'no usable answers', 500);

		const planned: NewRun[] = [];
		const roster: RosterUpdate[] = [];
		const settled: { trainNumber: number; signature: string | null }[] = [];
		const read = <T extends Run>(run: T, timetable: Timetable | null): T => {
			const next = { ...run, ...applyRead(run, timetable, clock.tick, watched(run, memory.liveReads)) };
			if (next.due === null && timetable) settled.push({ trainNumber: run.trainNumber, signature: settledSignature(timetable) });
			return next;
		};
		for (const [{ train: trainNumber, run, entry }, answer] of answers) {
			const timetable = answer.kind === 'ok' ? answer.timetable : null;
			if (run) changed.push(read(run, timetable));
			else if (timetable) {
				// a day we know nothing about may have had a run of its own
				const gapless = entry!.day !== null && entry!.day >= addDays(date, -1);
				let plan = planRun(date, timetable, entry!.services, clock.tick, { seen: entry!.liveDay === date, settled: gapless ? entry!.settled : null });
				// already arrived, as on the day of the first deploy: this answer is its final read, too
				if (clock.tick >= plan.due!) plan = read(plan, timetable);
				planned.push(plan);
				const { dep, arr } = timetable.stops[0]!;
				roster.push({ trainNumber, day: date, dep: parseHm(dep ?? arr), fails: 0, retry: 0, forget: true });
			} else {
				const fails = answer.kind === 'bad' ? entry!.fails + 1 : 0;
				const again = fails > 0 && fails < MAX_TRAIN_FAILS;
				roster.push({ trainNumber, day: again ? null : date, dep: null, fails: again ? fails : 0, retry: again ? clock.tick + backoff(5, fails, 60) : 0, forget: fails > 0 });
			}
		}
		for (const r of [...changed, ...planned]) {
			if (r.due === null) result.settled++;
			else if (r.misses) result.noData++;
			else if (r.reads) result.stillRunning++;
		}
		result.planned = planned.length;
		if (planned.length) statements.push(insertTrips(db, planned, clock.iso));
		if (changed.length) statements.push(updateTrips(db, changed, clock.iso));
		if (postponed.length) statements.push(postponeTrips(db, postponed));
		if (roster.length) statements.push(updateRoster(db, roster));
		if (settled.length) statements.push(writeSettled(db, settled));

		if (error) {
			// What was answered is kept either way. A refusal stops us; one slow answer among good ones does not.
			if (error.refused || !answers.size) throw error;
			this.failed(error);
		}
	}

	/** Asks until done, out of time, or the first failure that is not about a single train. */
	private async ask(jobs: readonly Job[]): Promise<{ answers: Map<Job, TimetableAnswer>; error: UpstreamError | null }> {
		const answers = new Map<Job, TimetableAnswer>();
		const round = async (client: CpClient) => {
			const queue = jobs.filter((j) => !answers.has(j));
			let error: unknown = null;
			const worker = async () => {
				while (error === null && Date.now() - this.started < DEADLINE_MS) {
					const job = queue.shift();
					if (!job) return;
					this.result.cpCalls++;
					try {
						answers.set(job, await client.timetable(job.train, job.date));
					} catch (e) {
						error ??= e;
					}
				}
			};
			await Promise.all(Array.from({ length: PARALLEL }, worker));
			if (error !== null) throw error;
		};
		try {
			if (jobs.length) await this.withKeys(round);
			return { answers, error: null };
		} catch (e) {
			if (!(e instanceof UpstreamError)) throw e;
			return { answers, error: e };
		}
	}
}
