/**
 * Runs simulated days through the real tick code on in-memory SQLite, compares the result with what
 * really happened in the simulation, and prints what it costs. Re-run it after touching the rules.
 *   node test/simulate.ts [first date=2026-12-16] [days=2] [trains=1618] [quota left=1500]
 */
import { addDays, type StopRecord } from '@cp/shared';
import { lisbonTick } from '../src/rules.ts';
import { tick } from '../src/tick.ts';
import { testD1 } from './d1.ts';
import { StubUpstream } from './stub-cp.ts';

const date = process.argv[2] ?? '2026-12-16';
const days = Number(process.argv[3] ?? 2);
const stub = new StubUpstream(Number(process.argv[4] ?? 1618));
stub.quota = Number(process.argv[5] ?? 1500);
const { d1, sqlite, spent } = testD1();

// Only the stub's own work and SQLite's are taken off the clock: parsing answers stays on it.
const answer = stub.answer.bind(stub);
stub.answer = (path, headers) => {
	const started = performance.now();
	const a = answer(path, headers);
	spent.ms += performance.now() - started;
	return a;
};

const cpu: Record<string, number[]> = {};
const perDay: Record<string, number>[] = [];
const start = lisbonTick(date, 4);
const total = days * 1440 + 300;
for (let m = 0; m < total; m++) {
	const now = (start + m) * 60_000;
	stub.now = now;
	spent.ms = 0;
	const started = performance.now();
	const r = await tick(d1, now, { fetcher: stub.fetch });
	const ms = performance.now() - started - spent.ms;
	if (r.outcome !== 'ok') throw new Error(JSON.stringify(r));
	(cpu[`${r.kind}${r.kind !== 'trains' ? '' : r.live === null ? ', no feed' : ', feed'}${r.cpCalls >= 12 ? ', 12+ calls' : ''}`] ??= []).push(ms);
	const d = (perDay[Math.floor(m / 1440)] ??= { cpCalls: 0, maxPerTick: 0, rowsWritten: 0, maxQueries: 0 });
	d.cpCalls! += r.cpCalls;
	d.maxPerTick = Math.max(d.maxPerTick!, r.cpCalls);
	d.rowsWritten! += r.d1.rowsWritten;
	d.maxQueries = Math.max(d.maxQueries!, r.d1.queries);
}

const wrong: string[] = [];
let checked = 0;
for (let i = 0; i < days; i++) {
	const d = addDays(date, i);
	const rows = new Map(
		(sqlite.prepare('SELECT train_number AS n, status, stops_json AS stops, due FROM trips WHERE run_date = ?').all(d) as { n: number; status: string; stops: string; due: number | null }[]).map((r) => [r.n, r]),
	);
	for (const [n, run] of stub.day(d)) {
		checked++;
		const want = stub.truth(run);
		const got = rows.get(n);
		const stops = got ? (JSON.parse(got.stops) as StopRecord[]) : [];
		const ok =
			got?.status === want.status &&
			got.due === null &&
			(want.status !== 'COMPLETED' || stops.every((s, k) => (s.arrDelay ?? s.depDelay) === run.stops[k]!.delay * 60));
		if (!ok) wrong.push(`${d} ${n} start ${run.start}: want ${want.status} ${want.arrival}, got ${got?.status} ${stops.at(-1)?.arrDelay} due ${got?.due}`);
	}
}

const spread = (v: number[]) => {
	v.sort((a, b) => a - b);
	const at = (q: number) => Number(v[Math.min(v.length - 1, Math.floor(v.length * q))]!.toFixed(2));
	return { ticks: v.length, median: at(0.5), p95: at(0.95), max: at(1) };
};
console.log({
	cpuMs: Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, spread(v)])),
	// rows written here are table rows only; D1 also bills those of the trips_due index
	perDay: perDay.slice(0, days),
	upstreamCalls: stub.calls,
	checked,
	wrong: wrong.length,
	examples: wrong.slice(0, 15),
	statuses: sqlite.prepare('SELECT run_date, status, count(*) AS n FROM trips GROUP BY 1, 2').all().map((r) => Object.values(r).join(' ')),
	state: sqlite.prepare('SELECT key, length(value_json) AS bytes FROM state').all().map((r) => Object.values(r).join(' ')),
});
