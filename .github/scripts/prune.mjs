// Deletes run dates older than KEEP_DAYS from D1, but only those already archived in data/.
// D1 is a live buffer; git is the archive of record.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const KEEP_DAYS = 30;

/** Splits the dates found in D1 into those safe to delete and those missing from the archive. */
export function plan(dates, cutoff, isArchived) {
	const old = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < cutoff).sort();
	return { remove: old.filter(isArchived), missing: old.filter((d) => !isArchived(d)) };
}

export function archived(date, data = 'data') {
	const y = date.slice(0, 4);
	return [`trips/${y}/${date}.csv`, `stops/${y}/${date}.csv.gz`, `network/${y}/${date}.csv.gz`].every((f) =>
		existsSync(`${data}/${f}`),
	);
}

function d1(sql) {
	const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'cp-atrasos', '--remote', '--json', '--command', sql], {
		cwd: 'worker',
		encoding: 'utf8',
	});
	return JSON.parse(out)[0].results;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
	const dates = d1(`SELECT DISTINCT run_date FROM trips WHERE run_date < '${cutoff}'`).map((r) => r.run_date);
	const { remove, missing } = plan(dates, cutoff, (d) => archived(d));
	for (const date of remove) d1(`DELETE FROM trips WHERE run_date = '${date}'`);
	// Midnight UTC is before the 04:00 Lisbon start of the cutoff day, so this only drops older service days.
	if (!missing.length) d1(`DELETE FROM network_minute WHERE ts < '${cutoff}T00:00'`);
	console.log(`removed ${remove.length} days older than ${cutoff}`);
	if (missing.length) {
		console.log(`::error::kept in D1 because data/ has no complete copy: ${missing.join(', ')}`);
		process.exitCode = 1;
	}
}
