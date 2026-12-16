/**
 * Generates fake but plausible days in the archive format, for local development only.
 *   node shared/src/synthetic.ts [days=60] [lastDate=yesterday]   → .synthetic/data/
 * The SYNTHETIC marker file makes the aggregation set meta.synthetic, which blocks deploys.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
	addDays,
	formatHm,
	isDate,
	networkRow,
	NETWORK_COLUMNS,
	serviceDay,
	stationRow,
	STATION_COLUMNS,
	STOP_COLUMNS,
	stopRows,
	toCsv,
	TRIP_COLUMNS,
	tripRow,
	UNTRACKED,
	weekday,
	type NetworkMinute,
	type StationRecord,
	type StopRecord,
	type TripRecord,
} from './index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, '.synthetic/data');
const stations: StationRecord[] = JSON.parse(readFileSync(join(root, 'shared/fixtures/stations.json'), 'utf8'));
const byCode = new Map(stations.map((s) => [s.code, s]));

const days = Number(process.argv[2] ?? 60);
const lastDate = process.argv[3] ?? addDays(serviceDay(new Date()), -1);
if (!Number.isInteger(days) || days < 1 || !isDate(lastDate)) throw new Error('usage: synthetic.ts [days] [YYYY-MM-DD]');

let seed = 20261216;
function rnd(): number {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

interface Line {
	service: [code: string, name: string];
	first: number;
	/** departures per day and direction */
	trains: number;
	/** typical delay level, minutes */
	level: number;
	/** [station code without "94-", minutes from the previous stop] */
	path: [number, number][];
}
const LINES: Line[] = [
	{ service: ['1', 'Alfa Pendular'], first: 121, trains: 8, level: 7, path: [[2006, 0], [39164, 5], [38000, 32], [36004, 26], [31039, 95], [30007, 8]] },
	{ service: ['2', 'Intercidades'], first: 521, trains: 8, level: 9, path: [[2006, 0], [39164, 5], [39008, 12], [38299, 11], [38000, 17], [36004, 30], [34645, 22], [34009, 35], [32185, 20], [31039, 36], [30007, 8]] },
	{ service: ['2', 'Intercidades'], first: 571, trains: 4, level: 11, path: [[31039, 0], [66050, 8], [17087, 14], [68007, 18], [77008, 75], [78006, 48], [78063, 6], [78238, 12], [73007, 14]] },
	{ service: ['2', 'Intercidades'], first: 541, trains: 3, level: 8, path: [[30007, 0], [31039, 8], [32185, 36], [34009, 18], [52001, 24], [53009, 65], [53546, 45], [54007, 18], [49007, 50]] },
	{ service: ['4', 'Regional'], first: 4401, trains: 9, level: 6, path: [[36004, 0], [37002, 12], [37051, 7], [37218, 14], [38000, 18], [38158, 13], [38299, 16], [39008, 14], [2006, 25]] },
	{ service: ['4', 'Regional'], first: 4101, trains: 5, level: 7, path: [[9001, 0], [9191, 22], [10009, 35], [10249, 25], [11007, 14], [12005, 48]] },
	{ service: ['4', 'Regional'], first: 5901, trains: 7, level: 5, path: [[73007, 0], [73106, 10], [73205, 12], [73320, 17], [73544, 20], [73569, 6]] },
	{ service: ['3', 'InterRegional'], first: 851, trains: 6, level: 6, path: [[2006, 0], [4630, 22], [5074, 10], [6007, 8], [6122, 12], [18002, 28], [18242, 24], [7005, 25]] },
	{ service: ['5', 'Urbano do Porto'], first: 15101, trains: 34, level: 2.5, path: [[1008, 0], [2006, 5], [4002, 10], [4630, 14], [5074, 10], [6007, 8], [29157, 18]] },
	{ service: ['5', 'Urbano do Porto'], first: 15601, trains: 30, level: 2, path: [[1008, 0], [2006, 5], [39164, 6], [39040, 14], [39008, 6], [38299, 16], [38000, 22]] },
	{ service: ['6', 'Urbano de Lisboa'], first: 18201, trains: 60, level: 2.5, path: [[59006, 0], [60004, 5], [60046, 4], [60087, 5], [60103, 5], [61002, 6], [61044, 4], [61101, 12]] },
	{ service: ['6', 'Urbano de Lisboa'], first: 19201, trains: 60, level: 1.5, path: [[69005, 0], [69039, 4], [69088, 8], [69179, 9], [69187, 4], [69245, 8], [69260, 6]] },
	{ service: ['6', 'Urbano de Lisboa'], first: 16201, trains: 36, level: 4, path: [[67025, 0], [66076, 8], [66050, 4], [66035, 3], [31039, 7], [31187, 16], [31278, 12], [33001, 16]] },
	{ service: ['7', 'Urbano de Coimbra'], first: 16801, trains: 14, level: 3, path: [[36004, 0], [35139, 8], [35006, 12], [65029, 14], [64113, 22]] },
];

const rush = (min: number) => {
	const h = min / 60;
	return 1 + 1.1 * Math.exp(-((h - 8.3) ** 2) / 2) + 1.4 * Math.exp(-((h - 18.2) ** 2) / 2.5);
};

function write(rel: string, data: string | Uint8Array) {
	const p = join(out, rel);
	mkdirSync(dirname(p), { recursive: true });
	writeFileSync(p, data);
}

/** UTC instant of a Lisbon wall-clock minute; DST ignored, good enough for fake data. */
const at = (date: string, min: number) => new Date(Date.parse(`${date}T00:00:00Z`) + min * 60_000).toISOString();

function buildDay(date: string): { trips: TripRecord[]; network: NetworkMinute[] } {
	const weekend = weekday(date) >= 5;
	const mood = Math.exp(normal() * 0.35) * (weekday(date) === 4 ? 1.25 : 1);
	const strike = rnd() < 0.04;
	const trips: TripRecord[] = [];
	const live: { from: number; to: number; delay: number }[] = [];
	for (const line of LINES) {
		const n = line.path.length;
		for (let i = 0; i < line.trains * 2; i++) {
			if (weekend && line.trains > 10 && i % 5 >= 3) continue;
			const back = i % 2 === 1;
			// the way back visits the same stations in reverse, with the matching running times
			const path = line.path.map(([c, dur], k): [number, number] =>
				back ? [line.path[n - 1 - k]![0], k ? line.path[n - k]![1] : 0] : [c, dur],
			);
			const slot = Math.floor(i / 2) / Math.max(1, line.trains - 1);
			const start = Math.round(330 + slot * 1080) + (back ? 7 : 0);
			let t = start;
			const cancelled = rnd() < (strike ? 0.45 : 0.008);
			const bad = rnd() < 0.03 ? 15 + rnd() * 70 : 0;
			const badAt = Math.floor(rnd() * n);
			const perStop = (line.level * mood * rush(start)) / n;
			let delay = Math.max(-0.5, normal() * 0.8 + 0.5);
			const stops = path.map(([c, dur], k): StopRecord => {
				t += dur;
				const arr = k ? formatHm(t) : null;
				const arrDelay = k && !cancelled && rnd() >= 0.02 ? Math.round(delay * 60) : null;
				if (k && k < n - 1) t++;
				const dep = k < n - 1 ? formatHm(t) : null;
				if (k === badAt) delay += bad;
				delay = Math.max(-1, delay + perStop * (0.4 + normal() * 0.9));
				return {
					code: `94-${c}`,
					arr,
					dep,
					arrDelay,
					depDelay: dep && !cancelled ? Math.round(delay * 60) : null,
					platform: String(1 + Math.floor(rnd() * 6)),
				};
			});
			const trainNumber = line.first + i;
			const dayNumber = Date.parse(date) / 86_400_000;
			// derived from the numbers, not from rnd(), so that the other trips stay the same
			if (trainNumber % 97 === 0 && dayNumber % 9 !== 0) continue; // a train that rarely runs
			const untracked = !cancelled && (trainNumber * 31 + dayNumber * 17) % 71 === 0;
			if (untracked) for (const s of stops) s.arrDelay = s.depDelay = null;
			const origin = byCode.get(stops[0]!.code)!;
			const dest = byCode.get(stops.at(-1)!.code)!;
			const seen = stops.flatMap((s) => [s.arrDelay, s.depDelay]).filter((d) => d !== null);
			const last = seen.at(-1) ?? null;
			trips.push({
				runDate: date,
				trainNumber,
				serviceCode: line.service[0],
				serviceName: line.service[1],
				originCode: origin.code,
				originName: origin.name,
				destinationCode: dest.code,
				destinationName: dest.name,
				status: cancelled ? 'CANCELLED' : untracked ? UNTRACKED : 'COMPLETED',
				delay: last,
				maxDelay: seen.length ? Math.max(...seen) : null,
				hasDisruptions: bad > 0 || strike,
				occupancy: null,
				units: [],
				stops,
				firstSeen: at(date, start - 30),
				lastSeen: at(date, t + Math.max(0, Math.round((last ?? 0) / 60))),
			});
			if (!cancelled && !untracked) live.push({ from: start, to: t, delay: last ?? 0 });
		}
	}
	const cancelled = trips.filter((t) => t.status === 'CANCELLED').length;
	const gap = rnd() < 0.05 ? 400 + rnd() * 600 : Infinity;
	const network: NetworkMinute[] = [];
	for (let m = 240; m < 1680; m++) {
		if (m > gap && m < gap + 300) continue;
		const d = live
			.filter((x) => x.from <= m && m <= x.to)
			.map((x) => x.delay)
			.sort((a, b) => a - b);
		network.push({
			ts: at(date, m),
			running: d.length,
			cancelled: Math.round((cancelled * (m - 240)) / 1440),
			avgDelay: d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length) : null,
			medianDelay: d[Math.floor(d.length / 2)] ?? null,
			p90Delay: d[Math.floor(d.length * 0.9)] ?? null,
			maxDelay: d.at(-1) ?? null,
			delayed5: d.filter((x) => x >= 300).length,
		});
	}
	return { trips: trips.sort((a, b) => a.trainNumber - b.trainNumber), network };
}

rmSync(out, { recursive: true, force: true });
write('SYNTHETIC', 'Generated by shared/src/synthetic.ts. Not real data.\n');
write('stations.csv', toCsv(STATION_COLUMNS, [...stations].sort((a, b) => (a.code < b.code ? -1 : 1)).map(stationRow)));
let total = 0;
for (let d = days - 1; d >= 0; d--) {
	const date = addDays(lastDate, -d);
	if (d > 0 && d < days - 1 && rnd() < 0.02) continue; // a missing day
	const { trips, network } = buildDay(date);
	const y = date.slice(0, 4);
	write(`trips/${y}/${date}.csv`, toCsv(TRIP_COLUMNS, trips.map(tripRow)));
	write(`stops/${y}/${date}.csv.gz`, gzipSync(toCsv(STOP_COLUMNS, trips.flatMap(stopRows))));
	write(`network/${y}/${date}.csv.gz`, gzipSync(toCsv(NETWORK_COLUMNS, network.map(networkRow))));
	total += trips.length;
}
console.log(`${total} trips over ${days} days in ${out}`);
