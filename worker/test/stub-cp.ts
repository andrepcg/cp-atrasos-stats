/**
 * Local stand-in for the CP gateway with a simulated timetable of about 1500 trains a day.
 *   node test/stub-cp.ts [port=8790]
 * Then run the Worker with CP_BASE_URL=http://127.0.0.1:8790 and any non-empty keys, and trigger a tick with
 *   curl "http://127.0.0.1:8787/cdn-cgi/handler/scheduled?time=<epoch ms>"
 * (/__scheduled does not reach the Worker: the single-page fallback of the assets answers it).
 *
 *   POST /__stub {"now": <epoch ms> | null, "fail": <HTTP status> | "garbage" | null}
 * moves the simulated clock (null = real time) and injects faults.
 *
 * What it simulates is our reading of the API, not a recording of it.
 */
import { createServer } from 'node:http';
import type { CpStaticTrain, CpStop, CpTrainDetails } from '@cp/shared';
import { addDays, formatHm, lisbonTime, weekday } from '@cp/shared';

interface Run {
	info: CpStaticTrain;
	date: string;
	stops: { code: string; arr: number | null; dep: number | null; delay: number }[];
	cancelled: boolean;
	start: number;
	end: number;
}

const SERVICES: [code: string, name: string, stops: number, gap: number, share: number][] = [
	['AP', 'Alfa Pendular', 9, 20, 0.02],
	['IC', 'Intercidades', 14, 16, 0.04],
	['R', 'Regional', 18, 3, 0.2],
	['IR', 'InterRegional', 14, 6, 0.06],
	['U', 'Urbano de Lisboa', 14, 1, 0.43],
	['UP', 'Urbano do Porto', 16, 1, 0.25],
];
const TRAINS = 1500;

/** Deterministic pseudo-random number in [0, 1) for a key. */
function rnd(...key: (string | number)[]): number {
	let h = 2166136261;
	for (const c of key.join('/')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
	h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
	return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const timetables = new Map<string, Map<number, Run>>();

function timetable(date: string): Map<number, Run> {
	let day = timetables.get(date);
	if (day) return day;
	day = new Map();
	for (let i = 0; i < TRAINS; i++) {
		if (weekday(date) >= 5 && i % 4 === 3) continue;
		let pick = rnd('service', i);
		const service = SERVICES.find((s) => (pick -= s[4]) < 0) ?? SERVICES[4]!;
		const [code, name, count, gap] = service;
		const trainNumber = 100 + i * 13;
		// two departure peaks on top of an even spread from 05:00 to 00:40
		const r = rnd('peak', i);
		const even = 300 + rnd('start', i) * 1180;
		const start = Math.round(r < 0.2 ? 450 + rnd('am', i) * 120 : r < 0.42 ? 1020 + rnd('pm', i) * 150 : even);
		const stops: Run['stops'] = [];
		let t = start;
		let delay = rnd(date, i, 'd0') * 120 - 20;
		for (let k = 0; k < count; k++) {
			if (k) t += gap + Math.floor(rnd(i, k) * 3);
			const arr = k ? t : null;
			if (k && k < count - 1) t += 1;
			if (rnd(date, i, k, 'bad') < 0.01) delay += 600 + rnd(date, i, k) * 2400;
			delay = Math.max(-60, delay + (rnd(date, i, k, 'step') - 0.42) * 90);
			stops.push({ code: `94-${1000 + ((i * 7) % 40) * 10 + k}`, arr, dep: k < count - 1 ? t : null, delay: Math.round(delay) });
		}
		const entity = (c: string) => ({ code: c, designation: `Estação ${c.slice(3)}` });
		day.set(trainNumber, {
			info: {
				trainNumber,
				trainService: { code, designation: name },
				trainOrigin: entity(stops[0]!.code),
				trainDestination: entity(stops.at(-1)!.code),
			},
			date,
			stops,
			cancelled: rnd(date, i, 'cancel') < 0.015,
			start,
			end: t,
		});
	}
	timetables.set(date, day);
	return day;
}

/** Minutes since midnight of the run date. */
function elapsed(run: Run, now: Date): number {
	const t = lisbonTime(now);
	return t.hour * 60 + t.minute + (t.date === run.date ? 0 : t.date > run.date ? 1440 : -1440);
}

function finished(run: Run, now: Date): boolean {
	return run.cancelled || elapsed(run, now) >= run.end + run.stops.at(-1)!.delay / 60;
}

/** The run CP would answer with: yesterday's until 02:00, or until half an hour after its arrival. */
function currentRun(trainNumber: number, now: Date): Run | undefined {
	const t = lisbonTime(now);
	const before = timetable(addDays(t.date, -1)).get(trainNumber);
	const today = timetable(t.date).get(trainNumber);
	if (before && (!today || t.hour < 2 || !finished(before, new Date(now.getTime() - 30 * 60_000)))) return before;
	return today;
}

export function stubTrains(now: Date): CpStaticTrain[] {
	return [...timetable(lisbonTime(now).date).values()].map((r) => r.info);
}

export function stubDetails(numbers: readonly number[], now: Date): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const n of numbers) {
		const run = currentRun(n, now);
		if (!run || n % 97 === 0) continue; // a few trains are never answered for
		out[n] = n % 89 === 0 ? { status: { runDate: 'soon', status: 42 }, stops: 'x' } : details(run, now);
	}
	return out;
}

function details(run: Run, now: Date): CpTrainDetails {
	const t = elapsed(run, now);
	const { trainNumber } = run.info;
	const i = (trainNumber - 100) / 13;
	const passedArr = (s: Run['stops'][number]) => s.arr !== null && t >= s.arr + s.delay / 60;
	const passedDep = (s: Run['stops'][number]) => s.dep !== null && t >= s.dep + s.delay / 60;
	const done = finished(run, now);
	const last = run.stops.findLastIndex((s) => passedArr(s) || passedDep(s));
	const started = t >= run.start - 8;
	const at = run.stops[Math.max(0, last)]!;
	// the live estimate wobbles about twice in three minutes
	const delay = started ? at.delay + (done ? 0 : Math.round(rnd(run.date, i, t - (t % 2)) * 60)) : 0;
	const status = run.cancelled
		? t >= run.start - 60 ? 'CANCELLED' : 'NOT_STARTED'
		: done ? 'COMPLETED' : !started ? 'NOT_STARTED' : last < 0 ? 'AT_ORIGIN' : passedDep(at) ? 'IN_TRANSIT' : 'AT_STATION';
	const stops: Record<string, CpStop> = {};
	const platforms: Record<string, string> = {};
	// every tenth train loses its stop delays once it has arrived
	const wiped = status === 'CANCELLED' || (done && i % 10 === 0);
	const value = (s: Run['stops'][number], passed: boolean) => (wiped || !started ? null : passed ? s.delay : delay);
	for (const s of run.stops) {
		stops[s.code] = {
			arrival: s.arr === null ? null : formatHm(s.arr),
			departure: s.dep === null ? null : formatHm(s.dep),
			arrDelay: s.arr === null ? null : value(s, passedArr(s)),
			depDelay: s.dep === null ? null : value(s, passedDep(s)),
		};
		if (rnd(i, s.code, 'p') < 0.8) platforms[s.code] = String(1 + Math.floor(rnd(i, s.code) * 6));
	}
	return {
		status: {
			trainNumber,
			runDate: run.date,
			delay: started ? delay : null,
			speed: status === 'IN_TRANSIT' ? 80 : 0,
			occupancy: null,
			lastStation: last < 0 ? null : at.code,
			lastDependency: null,
			latitude: '38.7139',
			longitude: '-9.1223',
			source: 'STUB',
			status,
			hasDisruptions: at.delay > 1200,
			units: started ? [`35${trainNumber}`] : null,
		},
		stops,
		platforms,
	};
}

export function stubStations(): unknown[] {
	return Array.from({ length: 464 }, (_, i) => ({
		code: `94-${1000 + i}`,
		designation: `Estação ${1000 + i}`,
		latitude: String(37 + i / 100),
		longitude: String(-9 + i / 300),
		region: null,
		railways: [String(1 + (i % 40))],
	}));
}

if (import.meta.main) {
	const port = Number(process.argv[2] ?? 8790);
	let now: number | null = null;
	let fail: number | 'garbage' | null = null;
	createServer(async (req, res) => {
		const send = (status: number, body: unknown) => {
			res.writeHead(status, { 'Content-Type': 'application/json' });
			res.end(typeof body === 'string' ? body : JSON.stringify(body));
		};
		try {
			let body = '';
			for await (const chunk of req) body += chunk;
			if (req.url === '/__stub' && req.method === 'POST') {
				const set = JSON.parse(body);
				if ('now' in set) now = set.now;
				if ('fail' in set) fail = set.fail;
				return send(200, { now, fail });
			}
			for (const h of ['x-api-key', 'x-cp-connect-id', 'x-cp-connect-secret', 'user-agent']) {
				if (!req.headers[h]) return send(401, { message: 'unauthorized' });
			}
			if (fail === 'garbage') return send(200, '<html>maintenance');
			if (fail) return send(fail, { message: 'injected' });
			const at = new Date(now ?? Date.now());
			if (req.method === 'GET' && req.url === '/cp/services/travel-api/trains') return send(200, stubTrains(at));
			if (req.method === 'GET' && req.url === '/cp/services/travel-api/stations') return send(200, stubStations());
			if (req.method === 'POST' && req.url === '/cp/services/realtime-api/trains/details') return send(200, stubDetails(JSON.parse(body), at));
			send(404, { message: 'not found' });
		} catch {
			send(400, { message: 'bad request' });
		}
	}).listen(port, '127.0.0.1', () => console.log(`CP stub on http://127.0.0.1:${port}, pid ${process.pid}`));
}
