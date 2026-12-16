/** The slice of the D1 API the Worker uses, over node:sqlite and the real migrations. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = join(import.meta.dirname, '../migrations');

export interface TestD1 {
	d1: D1Database;
	sqlite: DatabaseSync;
	/** milliseconds spent inside SQLite, which is not Worker CPU time in production */
	spent: { ms: number };
}

export function testD1(): TestD1 {
	const sqlite = new DatabaseSync(':memory:');
	for (const f of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
	const spent = { ms: 0 };
	const total = () => (sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n;

	const statement = (sql: string, args: unknown[] = []) => ({
		bind: (...a: unknown[]) => statement(sql, a),
		async all() {
			const started = performance.now();
			const before = total();
			const json = JSON.stringify(sqlite.prepare(sql).all(...(args as never[])));
			const rows_written = total() - before;
			spent.ms += performance.now() - started;
			// D1 answers in JSON, and parsing that is Worker CPU time
			const results = JSON.parse(json);
			return { results, success: true, meta: { rows_written, rows_read: 0 } };
		},
	});
	const d1 = {
		prepare: (sql: string) => statement(sql),
		async batch(statements: ReturnType<typeof statement>[]) {
			sqlite.exec('BEGIN');
			try {
				const out = [];
				for (const s of statements) out.push(await s.all());
				sqlite.exec('COMMIT');
				return out;
			} catch (e) {
				sqlite.exec('ROLLBACK');
				throw e;
			}
		},
	};
	return { d1: d1 as unknown as D1Database, sqlite, spent };
}
