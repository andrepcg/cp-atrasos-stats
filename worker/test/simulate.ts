/**
 * Runs a whole simulated day, 1440 ticks, through the real tick code on in-memory SQLite and
 * prints what it costs. Re-run it after touching the polling or write rules.
 *   node test/simulate.ts [YYYY-MM-DD=2026-12-16]
 */
import { parseStations, parseTrains, type TrainSource } from '../src/cp.ts';
import { tick } from '../src/tick.ts';
import { testD1 } from './d1.ts';
import { stubDetails, stubStations, stubTrains } from './stub-cp.ts';

const date = process.argv[2] ?? '2026-12-16';
const { d1, sqlite, spent } = testD1();
let now = 0;
let bytes = 0;
const source: TrainSource = {
	trains: async () => {
		const started = performance.now();
		const body = JSON.stringify(stubTrains(new Date(now)));
		spent.ms += performance.now() - started;
		return parseTrains(JSON.parse(body));
	},
	stations: async () => parseStations(stubStations()),
	details: async (n) => {
		const started = performance.now();
		const body = JSON.stringify(stubDetails(n, new Date(now)));
		spent.ms += performance.now() - started;
		bytes += body.length;
		return JSON.parse(body);
	},
};

const start = Date.parse(`${date}T00:00:00Z`);
const rows = { trips: 0, all: 0, maxTick: 0 };
const polls = { total: 0, max: 0 };
let peak = 0;
const cpu = { normal: [] as number[], busy: [] as number[], roster: [] as number[] };
for (let m = 0; m < 1440; m++) {
	now = start + m * 60_000;
	spent.ms = 0;
	const started = performance.now();
	const r = await tick(d1, () => source, now);
	const ms = performance.now() - started - spent.ms;
	if (m > 60) cpu[m % 30 === 0 ? 'roster' : r.running >= 130 ? 'busy' : 'normal'].push(ms);
	if (r.outcome !== 'ok') throw new Error(JSON.stringify(r));
	rows.trips += r.written;
	rows.all += r.d1.rowsWritten;
	rows.maxTick = Math.max(rows.maxTick, r.d1.rowsWritten);
	polls.total += r.polled;
	polls.max = Math.max(polls.max, r.polled);
	peak = Math.max(peak, r.running);
}
const sum = (sql: string) => sqlite.prepare(sql).all().map((r) => Object.values(r).join(' '));
const spread = (v: number[]) => {
	v.sort((a, b) => a - b);
	const at = (q: number) => Number(v[Math.floor(v.length * q)]?.toFixed(2));
	return { ticks: v.length, median: at(0.5), p95: at(0.95), max: at(0.9999) };
};
console.log({
	// everything but SQLite and the stub, so JSON parsing of CP's and D1's answers is included
	cpuMs: { normal: spread(cpu.normal), busy130plus: spread(cpu.busy), withTrainList: spread(cpu.roster) },
	rowsWritten: rows,
	polls: { ...polls, average: Math.round(polls.total / 1440), averageKB: Math.round(bytes / 1440 / 1024) },
	peakRunning: peak,
	trips: sum('SELECT run_date, status, count(*) AS n FROM trips GROUP BY 1, 2'),
	state: sum('SELECT key, length(value_json) AS bytes FROM state'),
});
