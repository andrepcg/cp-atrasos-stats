/**
 * Stand-in for comboios.live: CP's station boards. A few stations see every train of the day, and
 * unlike those of a single train, the delays on a board belong to the date that was asked for.
 * What a board does not tell is a train's status, position, occupancy and units.
 */
import { LIVE_EVERY_MIN, type Vehicle } from './live.ts';
import type { Clock } from './rules.ts';

/**
 * Found by picking, again and again, the station with most trains that no other one has yet. They had
 * all trains but one of 2026-12-17 to 21, a weekend included. The busiest come first.
 */
export const BOARDS = [
	'94-31039', // Lisboa Oriente
	'94-2006', // Porto Campanhã
	'94-69088', // Algés
	'94-61002', // Agualva - Cacém
	'94-36004', // Coimbra-B
	'94-68007', // Pinhal Novo
	'94-73007', // Faro
	'94-10009', // Régua
	'94-62471', // Torres Vedras
	'94-38000', // Aveiro
	'94-6007', // Nine
	'94-44016', // Espinho - Vouga
	'94-75002', // Beja
	'94-34009', // Entroncamento
	'94-49007', // Guarda
	'94-54007', // Covilhã
	'94-63875', // Louriçal
	'94-7005', // Valença
] as const;

/** Each is up to 100 KB of JSON: a round of 18 takes 9 ticks. */
export const BOARDS_PER_TICK = 2;
/** What a board costs in CPU time, in timetable calls. */
export const BOARD_COST = 2;
/** A round that ticks without CP calls have delayed is dropped after this long. */
const ROUND_MAX_MIN = LIVE_EVERY_MIN + 5;
/** With more boards missing, too many trains would be. */
const MAX_MISSED = 2;

/** One pass over all boards, as kept in the state table. */
export interface Round {
	/** tick it began in */
	start: number;
	/** calendar date of the boards */
	date: string;
	/** boards asked for so far, and those of them that failed */
	next: number;
	missed: number;
	/** seconds by train number; the latest board wins */
	delays: Record<string, number>;
	/**
	 * In the small hours, the delays of the evening before: a train that passed its stations before
	 * midnight is not on the boards of the new date.
	 */
	before: Record<string, number>;
	/** by train number: whether every board so far has it as suppressed */
	cancelled: Record<string, boolean>;
}

/** The round to go on with in this tick, null when the next one is not due yet. */
export function currentRound(last: Round | null, clock: Clock): Round | null {
	const age = last ? clock.tick - last.start : Infinity;
	if (last && last.next < BOARDS.length && age < ROUND_MAX_MIN) return last;
	if (age < LIVE_EVERY_MIN) return null;
	const date = clock.smallHours ?? clock.day;
	const before = !last || !clock.smallHours ? {} : last.date === date ? last.before : last.date === clock.day ? last.delays : {};
	return { start: clock.tick, date, next: 0, missed: 0, delays: {}, before, cancelled: {} };
}

/** `entries` is null for a board that could not be read. */
export function addBoard(round: Round, entries: readonly BoardEntry[] | null, smallHours: boolean): Round {
	if (!entries) return { ...round, next: round.next + 1, missed: round.missed + 1 };
	const delays = { ...round.delays };
	const cancelled = { ...round.cancelled };
	for (const e of entries) {
		// A number can be on a board twice: for the run that passed after midnight, and for the next one
		// late in the evening.
		if (e.smallHours !== smallHours) continue;
		if (e.delay !== null) delays[e.trainNumber] = e.delay;
		cancelled[e.trainNumber] = e.cancelled && cancelled[e.trainNumber] !== false;
	}
	return { ...round, next: round.next + 1, delays, cancelled };
}

export const isComplete = (round: Round) => round.next >= BOARDS.length;
export const isUsable = (round: Round) => round.missed <= MAX_MISSED;

/** A train on a board. */
export interface BoardEntry {
	trainNumber: number;
	/** seconds, null = no real-time data */
	delay: number | null;
	/** does not stop here, or does not run at all */
	cancelled: boolean;
	/** passes between midnight and the start of the service day */
	smallHours: boolean;
}

/** A run that has departed and is not settled. */
export interface OpenRun {
	trainNumber: number;
	runDate: string;
	serviceCode: string;
	serviceName: string;
	originName: string;
	destinationName: string;
	arrAt: number;
}

/**
 * What the boards say about the open runs: the ones that CP has a delay for and that, with it, had not
 * arrived at `tick` are running. The ones suppressed at every station are cancelled.
 */
export function boardVehicles(runs: readonly OpenRun[], round: Round, tick: number): Vehicle[] {
	const delays = { ...round.before, ...round.delays };
	const out: Vehicle[] = [];
	for (const r of runs) {
		const cancelled = round.cancelled[r.trainNumber] === true;
		const delay = cancelled ? null : (delays[r.trainNumber] ?? null);
		if (!cancelled && (delay === null || r.arrAt + delay / 60 <= tick)) continue;
		out.push({
			trainNumber: r.trainNumber,
			run: r.runDate,
			status: cancelled ? 'CANCELLED' : 'IN_TRANSIT',
			delay,
			lastStation: null,
			hasDisruptions: false,
			occupancy: null,
			units: [],
			service: { code: r.serviceCode, name: r.serviceName },
			originName: r.originName,
			destinationName: r.destinationName,
		});
	}
	return out;
}
