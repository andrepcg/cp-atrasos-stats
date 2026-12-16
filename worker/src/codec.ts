/**
 * Compact JSON for the two state rows that are read every tick and hold every train: flat number
 * arrays with the repeated strings in a table. Parsing them is most of a quiet tick's CPU time.
 */
import { emptyLive, type Live, type LiveTrain, type Roster } from './collect.ts';

/** Bump when a layout changes: an unknown version is dropped and rebuilt from CP and D1. */
const VERSION = 1;

class Strings {
	readonly list: string[] = [];
	private readonly index = new Map<string, number>();
	id(s: string | null): number {
		if (s === null) return -1;
		let i = this.index.get(s);
		if (i === undefined) {
			i = this.list.push(s) - 1;
			this.index.set(s, i);
		}
		return i;
	}
}

interface Packed {
	v: number;
	strings: string[];
	flat: (number | null)[];
}

const LIVE_WIDTH = 12;

export function encodeLive({ trains, ...head }: Live): string {
	const strings = new Strings();
	const flat: (number | null)[] = [];
	for (const [n, t] of trains) {
		flat.push(
			n,
			strings.id(t.run),
			strings.id(t.status),
			strings.id(t.lastStation),
			t.delay,
			t.maxDelay,
			t.start,
			t.shape,
			t.values,
			t.written && head.tick - t.written,
			head.tick - t.changed,
			(t.confirmed ? 1 : 0) + (t.written ? 2 : 0),
		);
	}
	return JSON.stringify({ v: VERSION, ...head, strings: strings.list, flat });
}

export function decodeLive(json: string | undefined): Live {
	const p = parse<Packed & Omit<Live, 'trains'>>(json);
	if (!p) return emptyLive();
	const { v: _v, strings, flat, ...head } = p;
	const trains = new Map<number, LiveTrain>();
	for (let i = 0; i < flat.length; i += LIVE_WIDTH) {
		const at = (k: number) => flat[i + k] as number;
		trains.set(at(0), {
			run: strings[at(1)]!,
			status: strings[at(2)]!,
			lastStation: strings[at(3)] ?? null,
			delay: flat[i + 4]!,
			maxDelay: flat[i + 5]!,
			start: flat[i + 6]!,
			shape: at(7),
			values: at(8),
			written: at(11) & 2 ? head.tick - at(9) : 0,
			changed: head.tick - at(10),
			confirmed: (at(11) & 1) === 1,
		});
	}
	return { ...head, trains };
}

const ROSTER_WIDTH = 7;

export function encodeRoster(roster: Roster, tick: number): string {
	const strings = new Strings();
	const flat: number[] = [];
	for (const t of roster.values()) {
		flat.push(
			t.trainNumber,
			strings.id(t.serviceCode),
			strings.id(t.serviceName),
			strings.id(t.originCode),
			strings.id(t.originName),
			strings.id(t.destinationCode),
			strings.id(t.destinationName),
		);
	}
	return JSON.stringify({ v: VERSION, tick, strings: strings.list, flat });
}

/** `tick` is when CP last answered with a list; 0 when there is none. */
export function decodeRoster(json: string | undefined): { roster: Roster; tick: number } {
	const roster: Roster = new Map();
	const p = parse<Packed & { tick: number }>(json);
	if (!p) return { roster, tick: 0 };
	for (let i = 0; i < p.flat.length; i += ROSTER_WIDTH) {
		const trainNumber = p.flat[i]!;
		const s = (k: number) => p.strings[p.flat[i + k]!]!;
		roster.set(trainNumber, {
			trainNumber,
			serviceCode: s(1),
			serviceName: s(2),
			originCode: s(3),
			originName: s(4),
			destinationCode: s(5),
			destinationName: s(6),
		});
	}
	return { roster, tick: p.tick };
}

function parse<T extends { v: number }>(json: string | undefined): T | null {
	if (!json) return null;
	try {
		const p = JSON.parse(json) as T;
		return p?.v === VERSION ? p : null;
	} catch {
		return null;
	}
}
