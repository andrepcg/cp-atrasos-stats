import type { Cell } from './records.ts';

function cell(v: Cell): string {
	if (v === null) return '';
	const s = String(v);
	return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** RFC 4180 with LF line ends and a header row. */
export function toCsv(columns: readonly string[], rows: Iterable<readonly Cell[]>): string {
	let out = columns.join(',') + '\n';
	for (const r of rows) out += r.map(cell).join(',') + '\n';
	return out;
}

/** Parses what toCsv writes into objects keyed by header. Empty cells become ''. */
export function fromCsv(text: string): Record<string, string>[] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (quoted) {
			if (c !== '"') field += c;
			else if (text[i + 1] === '"') {
				field += '"';
				i++;
			} else quoted = false;
		} else if (c === '"') quoted = true;
		else if (c === ',') {
			row.push(field);
			field = '';
		} else if (c === '\n') {
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
		} else if (c !== '\r') field += c;
	}
	if (field || row.length) rows.push([...row, field]);
	const [header = [], ...body] = rows;
	return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}
