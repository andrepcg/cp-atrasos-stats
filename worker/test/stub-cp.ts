/**
 * Local stand-in for every upstream: www.cp.pt/fe-config.json, the CP travel API and comboios.live,
 * with a simulated network whose true delays are known.
 *   node test/stub-cp.ts [port=8790]
 * Then run the Worker with STUB_URL=http://127.0.0.1:8790.
 *
 *   POST /__stub {"now": <epoch ms> | null, "fail": {"cp"|"config"|"live"|"boards": <HTTP status> | "garbage" | null}, "rotate": true}
 * moves the simulated clock (null = real time), injects faults and replaces the published keys.
 */
import { createServer } from 'node:http';
import { addDays, formatHm, lisbonTime, parseHm, weekday, type CpBoard, type CpStaticTrain, type CpTimetable, type LiveVehicle } from '@cp/shared';
import { BOARDS } from '../src/boards.ts';

type Part = 'cp' | 'config' | 'live' | 'boards';
type Fault = number | 'garbage' | null;

export interface SimRun {
	info: CpStaticTrain;
	date: string;
	/** minutes since midnight of the run date; delays in whole minutes */
	stops: { code: string; arr: number | null; dep: number | null; delay: number }[];
	/** tracked: CP has delays. cancelled: only the live feed says so. untracked: nobody knows anything. */
	kind: 'tracked' | 'cancelled' | 'untracked';
	start: number;
	end: number;
}

const SERVICES: [code: string, name: string, coarse: string, stops: number, gap: number, share: number][] = [
	['1', 'Alfa Pendular', 'AP', 9, 20, 0.02],
	['2', 'Intercidades', 'IC', 14, 16, 0.06],
	['4', 'Regional', 'R', 18, 3, 0.2],
	['45', 'Urbano de Lisboa', 'U', 14, 1, 0.47],
	['55', 'Urbano do Porto', 'U', 5, 3, 0.25],
];

/** Deterministic pseudo-random number in [0, 1) for a key. */
function rnd(...key: (string | number)[]): number {
	let h = 2166136261;
	for (const c of key.join('/')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
	h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
	return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const entity = (code: string) => ({ code, designation: `Estação ${code.slice(3)}` });

/** Minutes between midnight of `date` and `now`, both in Lisbon. */
function elapsed(date: string, now: Date): number {
	const t = lisbonTime(now);
	return (Date.parse(t.date) - Date.parse(date)) / 60_000 + t.hour * 60 + t.minute;
}

export class StubUpstream {
	/** epoch ms, null = real time */
	now: number | null = null;
	fail: Partial<Record<Part, Fault>> = {};
	/** x-ratelimit-remaining */
	quota = 1500;
	calls = { config: 0, trains: 0, stations: 0, timetable: 0, boards: 0, live: 0, refused: 0 };
	/** asked train numbers, newest last */
	asked: number[] = [];
	private keyVersion = 1;
	private readonly size: number;
	private readonly timetables = new Map<string, Map<number, SimRun>>();

	constructor(trains = 1618) {
		this.size = trains;
	}

	rotateKeys(): void {
		this.keyVersion++;
	}

	private keys() {
		const v = `stub-v${this.keyVersion}-`;
		return { travelApiKey: `${v}api-key`, xcck: `${v}connect-id`, xccs: `${v}connect-secret` };
	}

	/** Adds a hand-made run: a stop every ten minutes, one per delay. */
	add(trainNumber: number, date: string, start: string, delays: number[] = [0, 0, 0], kind: SimRun['kind'] = 'tracked'): SimRun {
		const at = parseHm(start)!;
		const last = delays.length - 1;
		const stops = delays.map((delay, i) => ({ code: `94-${i + 1}`, arr: i ? at + i * 10 : null, dep: i < last ? at + i * 10 : null, delay }));
		const info = { trainNumber, trainService: { code: '4', designation: 'Regional' }, trainOrigin: entity(stops[0]!.code), trainDestination: entity(stops[last]!.code) };
		const run: SimRun = { info, date, stops, kind, start: at, end: at + last * 10 };
		this.day(date).set(trainNumber, run);
		return run;
	}

	/** What really happens on that date. */
	day(date: string): Map<number, SimRun> {
		let day = this.timetables.get(date);
		if (day) return day;
		this.timetables.set(date, (day = new Map()));
		for (let i = 0; i < this.size; i++) {
			if (i % 10 === 9 || (weekday(date) >= 5 && i % 4 === 3)) continue;
			let pick = rnd('service', i);
			const [code, name, , count, gap] = SERVICES.find((s) => (pick -= s[5]) < 0) ?? SERVICES[3]!;
			// two departure peaks on top of an even spread from 05:00 to midnight; a few leave after midnight
			const r = rnd('peak', i);
			const even = 300 + rnd('start', i) * 1135;
			const start = Math.round(r < 0.2 ? 450 + rnd('am', i) * 120 : r < 0.42 ? 1020 + rnd('pm', i) * 150 : r > 0.99 ? 5 + rnd('night', i) * 60 : even);
			const stops: SimRun['stops'] = [];
			let t = start;
			let delay = rnd(date, i, 'd0') * 2;
			for (let k = 0; k < count; k++) {
				if (k) t += gap + Math.floor(rnd(i, k) * 3);
				const arr = k ? t : null;
				if (k && k < count - 1) t += 1;
				if (rnd(date, i, k, 'bad') < 0.01) delay += 10 + rnd(date, i, k) * 40;
				delay = Math.max(-1, delay + (rnd(date, i, k, 'step') - 0.42) * 1.5);
				stops.push({ code: `94-${1000 + ((i * 7) % 40) * 10 + k}`, arr, dep: k < count - 1 ? t : null, delay: Math.round(delay) });
			}
			const trainNumber = 100 + i * 13;
			const fate = rnd(date, i, 'fate');
			day.set(trainNumber, {
				info: { trainNumber, trainService: { code, designation: name }, trainOrigin: entity(stops[0]!.code), trainDestination: entity(stops.at(-1)!.code) },
				date,
				stops,
				kind: fate < 0.015 ? 'cancelled' : fate < 0.045 ? 'untracked' : 'tracked',
				start,
				end: t,
			});
		}
		return day;
	}

	private at(): Date {
		return new Date(this.now ?? Date.now());
	}

	/** The run CP's overlay describes: the latest tracked one that has departed. */
	private current(trainNumber: number): SimRun | undefined {
		const now = this.at();
		const today = lisbonTime(now).date;
		for (const date of [today, addDays(today, -1), addDays(today, -2)]) {
			const run = this.day(date).get(trainNumber);
			if (run?.kind === 'tracked' && elapsed(date, now) >= run.start) return run;
		}
		return undefined;
	}

	private progress(run: SimRun) {
		const t = elapsed(run.date, this.at());
		const passed = run.stops.findLastIndex((s, i) => t >= (s.arr ?? s.dep!) + (i ? s.delay : Math.max(0, s.delay)));
		const done = passed === run.stops.length - 1;
		return { passed, done, delay: run.stops[Math.max(0, passed)]!.delay, status: done ? 'COMPLETED' : passed < 0 ? 'AT_ORIGIN' : 'IN_TRANSIT' };
	}

	private timetable(trainNumber: number, date: string): [number, unknown] {
		const run = this.day(date).get(trainNumber);
		if (!run) return [500, { status: 500, error: 'SIV:TSU:10', description: `Train [${trainNumber}] not valid for date [${date}]` }];
		const current = this.current(trainNumber);
		const p = current && this.progress(current);
		const hm = (m: number | null) => (m === null ? {} : formatHm(m));
		const body: CpTimetable & { duration: string } = {
			trainNumber,
			serviceCode: { code: SERVICES.find((s) => s[0] === run.info.trainService.code)![2], designation: 'Grosseiro' },
			duration: '01h00',
			...(p && { lastStationCode: run.stops[Math.max(0, p.passed)]!.code, delay: p.delay, status: p.status }),
			hasDisruptions: false,
			trainStops: run.stops.map((s, i) => {
				// stops ahead carry the present delay as a forecast
				const late = current && p ? (i <= p.passed ? current.stops[i]!.delay : p.delay) : null;
				return {
					station: entity(s.code),
					...(s.arr !== null && { arrival: hm(s.arr) as string, ...(late !== null && { ETA: formatHm(s.arr + late) }) }),
					...(s.dep !== null && { departure: hm(s.dep) as string, ...(late !== null && { ETD: formatHm(s.dep + late) }) }),
					platform: String(1 + (i % 5)),
					...(late !== null && { delay: late }),
				};
			}),
		};
		return [200, body];
	}

	/** Every train passes one of the stations with a board, at its second stop. */
	private board(station: string, date: string): CpBoard {
		const out: CpBoard['stationStops'] = [];
		for (const day of [addDays(date, -1), date]) {
			for (const run of this.day(day).values()) {
				const { arr, dep } = run.stops[1]!;
				const at = (dep ?? arr)!;
				if (BOARDS[run.info.trainNumber % BOARDS.length] !== station || addDays(day, Math.floor(at / 1440)) !== date) continue;
				const live = run.kind === 'tracked' && elapsed(day, this.at()) >= run.start;
				out.push({
					trainNumber: run.info.trainNumber,
					departureTime: formatHm(at),
					...(live && { delay: this.progress(run).delay }),
					...(run.kind === 'cancelled' && { delay: -1, supression: { code: 'CANCELLED', designation: 'Suprimido' } }),
				});
			}
		}
		return { stationStops: out };
	}

	private vehicles(): (LiveVehicle & { timestamp: number })[] {
		const now = this.at();
		const today = lisbonTime(now).date;
		const out: (LiveVehicle & { timestamp: number })[] = [];
		for (const date of [addDays(today, -1), today]) {
			const t = elapsed(date, now);
			for (const run of this.day(date).values()) {
				const cancelled = run.kind === 'cancelled' && t >= run.start - 30 && t < run.end + 120;
				if (!cancelled && (run.kind !== 'tracked' || t < run.start - 5)) continue;
				const p = this.progress(run);
				if (p.done && !cancelled) continue;
				out.push({
					agencyId: 'CP',
					trainNumber: run.info.trainNumber,
					runDate: date,
					delay: cancelled ? 0 : p.delay * 60 + (p.passed > 0 ? 17 : 0),
					lastStation: run.stops[Math.max(0, p.passed)]!.code,
					status: cancelled ? 'CANCELLED' : p.status,
					hasDisruptions: false,
					service: run.info.trainService,
					origin: run.info.trainOrigin,
					destination: run.info.trainDestination,
					timestamp: now.getTime(),
				});
			}
		}
		out.push({ ...out[0]!, agencyId: 'OTHER', trainNumber: 1 });
		return out;
	}

	answer(path: string, headers: Record<string, string | undefined>): { status: number; body: string } {
		const json = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });
		const part: Part = path === '/fe-config.json' ? 'config' : path === '/api/vehicles' ? 'live' : /\/stations\/./.test(path) ? 'boards' : 'cp';
		const fault = this.fail[part] ?? (part === 'boards' ? this.fail.cp : null);
		const count = (k: keyof StubUpstream['calls']) => void this.calls[k]++;
		const prefix = '/cp/services/travel-api';
		const route = path.slice(prefix.length);
		const bt = /^\/stations\/([\d-]+)\/timetable\/(\d{4}-\d{2}-\d{2})$/.exec(route);
		const tt = /^\/trains\/(\d+)\/timetable\/(\d{4}-\d{2}-\d{2})$/.exec(route);
		count(part === 'cp' ? (tt ? 'timetable' : route === '/trains' ? 'trains' : 'stations') : part);
		if (fault === 'garbage') return { status: 200, body: '<html>maintenance' };
		if (fault) return json(fault, { message: 'injected' });
		if (headers['user-agent'] !== 'train-delay-stats/1.0') return json(400, { message: 'unexpected user agent' });
		const keys = this.keys();
		if (part === 'config') return json(200, { travelApiUrl: `https://api-gateway.cp.pt${prefix}`, ...keys, realtimeApiKey: 'must-not-be-used', captchaKey: 'x' });
		if (part === 'live') return json(200, { vehicles: this.vehicles() });
		if (headers['x-api-key'] !== keys.travelApiKey || headers['x-cp-connect-id'] !== keys.xcck || headers['x-cp-connect-secret'] !== keys.xccs) {
			count('refused');
			return json(401, { message: 'unauthorized' });
		}
		if (tt) {
			this.asked.push(Number(tt[1]));
			return json(...this.timetable(Number(tt[1]), tt[2]!));
		}
		if (bt) return json(200, this.board(bt[1]!, bt[2]!));
		if (route === '/trains') {
			this.day('2026-12-14'); // a Monday: every simulated train
			return json(200, [...this.timetables.values()].flatMap((d) => Array.from(d.values(), (r) => r.info)));
		}
		if (route === '/stations') return json(200, stations());
		return json(404, { message: 'not found' });
	}

	/** For tests without a server. */
	readonly fetch = (async (url: string, init: RequestInit) => {
		const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
		const u = new URL(url);
		const { status, body } = this.answer(u.pathname, headers);
		return new Response(body, { status, headers: { 'x-ratelimit-limit': 'name=default,2000;', 'x-ratelimit-remaining': `name=default,${this.quota};` } });
	}) as unknown as typeof fetch;

	/** What the collector should have found out about a run, all in seconds. */
	truth(run: SimRun): { status: string; arrival: number | null } {
		if (run.kind === 'cancelled') return { status: 'CANCELLED', arrival: null };
		if (run.kind === 'untracked') return { status: 'UNTRACKED', arrival: null };
		return { status: 'COMPLETED', arrival: run.stops.at(-1)!.delay * 60 + 0 };
	}
}

function stations(): unknown[] {
	return Array.from({ length: 464 }, (_, i) => ({
		...entity(`94-${1000 + i}`),
		latitude: String(37 + i / 100),
		longitude: String(-9 + i / 300),
		region: null,
		railways: [String(1 + (i % 40))],
	}));
}

if (import.meta.main) {
	const port = Number(process.argv[2] ?? 8790);
	const stub = new StubUpstream();
	createServer(async (req, res) => {
		const send = (status: number, body: string) => {
			res.writeHead(status, { 'Content-Type': 'application/json', 'x-ratelimit-limit': 'name=default,2000;', 'x-ratelimit-remaining': `name=default,${stub.quota};` });
			res.end(body);
		};
		try {
			let body = '';
			for await (const chunk of req) body += chunk;
			if (req.url === '/__stub' && req.method === 'POST') {
				const set = JSON.parse(body);
				if ('now' in set) stub.now = set.now;
				Object.assign(stub.fail, set.fail);
				if (set.rotate) stub.rotateKeys();
				return send(200, JSON.stringify({ now: stub.now, fail: stub.fail, calls: stub.calls }));
			}
			if (req.method !== 'GET') return send(405, '{}');
			const { status, body: answer } = stub.answer(req.url ?? '/', req.headers as Record<string, string>);
			send(status, answer);
		} catch {
			send(400, '{"message":"bad request"}');
		}
	}).listen(port, '127.0.0.1', () => console.log(`stub on http://127.0.0.1:${port}, pid ${process.pid}`));
}
