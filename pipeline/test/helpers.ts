import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { NETWORK_COLUMNS, STATION_COLUMNS, STOP_COLUMNS, TRIP_COLUMNS } from '@cp/shared';
import { afterAll } from 'vitest';
import { dayFile } from '../src/archive.ts';

const made: string[] = [];
afterAll(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

export function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'cp-pipeline-test-'));
	made.push(dir);
	return dir;
}

export function put(path: string, content: string) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, path.endsWith('.gz') ? gzipSync(content) : content);
}

/** Writes one archived day from CSV bodies, one row per line without indentation. */
export function putDay(data: string, date: string, body: { trips?: string; stops?: string; network?: string }) {
	const file = (columns: readonly string[], rows: string) =>
		[columns.join(','), ...rows.split('\n').map((l) => l.trim()).filter(Boolean)].join('\n') + '\n';
	if (body.trips !== undefined) put(dayFile(data, 'trips', date), file(TRIP_COLUMNS, body.trips));
	if (body.stops !== undefined) put(dayFile(data, 'stops', date), file(STOP_COLUMNS, body.stops));
	if (body.network !== undefined) put(dayFile(data, 'network', date), file(NETWORK_COLUMNS, body.network));
}

export function putStations(data: string, rows: string[]) {
	put(join(data, 'stations.csv'), [STATION_COLUMNS.join(','), ...rows].join('\n') + '\n');
}

/** One network row per minute from `from` (UTC ISO), `count` times. */
export function ticks(from: string, count: number): string {
	const t0 = Date.parse(from);
	return Array.from({ length: count }, (_, i) => `${new Date(t0 + i * 60_000).toISOString()},${i},0,,,,,0`).join('\n');
}
