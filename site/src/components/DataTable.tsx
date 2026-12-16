import { useMemo, useState, type ReactNode } from 'react';
import { MIN_SAMPLE } from '@cp/shared';
import { formatInt } from '../lib/format.ts';

export interface Column<T> {
	key: string;
	/** short header */
	label: string;
	/** full meaning, shown on hover and in the sort menu */
	title?: string;
	align?: 'left' | 'right';
	cell: (row: T) => ReactNode;
	/** makes the column sortable; null sorts last */
	sort?: (row: T) => number | string | null;
	/** direction of the first click; numbers usually start with the largest */
	first?: 'asc' | 'desc';
	/** what ascending and descending mean in the sort menu, when the size of the number says little (dates, times) */
	order?: readonly [asc: string, desc: string];
	/** a statistic: rows under MIN_SAMPLE go last whatever the direction */
	ranked?: boolean;
	/** smallest breakpoint that shows the column; below it, repeat the essentials in another cell */
	from?: 'sm' | 'md' | 'lg' | 'xl';
	className?: string;
}
/** "key" ascending, "-key" descending */
export type Sort = string;

const FROM = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' };
const collator = new Intl.Collator('pt-PT', { numeric: true });

function sorted<T>(rows: readonly T[], columns: readonly Column<T>[], sort: Sort, measured?: (r: T) => number): readonly T[] {
	const desc = sort.startsWith('-');
	const col = columns.find((c) => c.key === (desc ? sort.slice(1) : sort));
	if (!col?.sort) return rows;
	const keyed = rows.map((row) => ({ row, v: col.sort!(row), low: !!col.ranked && !!measured && measured(row) < MIN_SAMPLE }));
	keyed.sort((a, b) => {
		if (a.low !== b.low) return a.low ? 1 : -1;
		if (a.v === null || b.v === null) return a.v === b.v ? 0 : a.v === null ? 1 : -1;
		const d = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : collator.compare(String(a.v), String(b.v));
		return desc ? -d : d;
	});
	return keyed.map((k) => k.row);
}

/**
 * Sortable timetable. Renders `page` rows and a "Mostrar mais" button, so thousands of rows stay
 * cheap. Give `measured` so that small samples are never ranked. Controlled when `onSort` is set.
 */
export function DataTable<T>({
	caption,
	columns,
	rows,
	rowKey,
	sort: sortProp,
	onSort,
	measured,
	page = 100,
	empty = 'Nada a mostrar.',
}: {
	caption: string;
	columns: readonly Column<T>[];
	rows: readonly T[];
	rowKey: (row: T) => string | number;
	/** initial sort, or the current one with onSort */
	sort: Sort;
	onSort?: (s: Sort) => void;
	measured?: (row: T) => number;
	page?: number;
	empty?: ReactNode;
}) {
	const [own, setOwn] = useState(sortProp);
	const sort = onSort ? sortProp : own;
	const change = onSort ?? setOwn;
	const list = useMemo(() => sorted(rows, columns, sort, measured), [rows, columns, sort, measured]);
	const [shown, setShown] = useState({ list, n: page });
	const n = shown.list === list ? shown.n : page;
	const key = sort.replace(/^-/, '');
	const desc = sort.startsWith('-');
	const sortable = columns.filter((c) => c.sort);

	return (
		<div>
			{sortable.length > 1 && (
				<label className="mb-3 flex items-center gap-3 text-sm whitespace-nowrap text-ink-2 lg:hidden">
					Ordenar por
					<select className="control w-0 min-w-0 grow" value={sort} onChange={(e) => change(e.target.value)}>
						{sortable.flatMap((c) => {
							const text = typeof rows[0] !== 'undefined' && typeof c.sort!(rows[0]) === 'string';
							const up = { v: c.key, l: c.order?.[0] ?? (text ? 'A → Z' : 'menor primeiro') };
							const down = { v: `-${c.key}`, l: c.order?.[1] ?? (text ? 'Z → A' : 'maior primeiro') };
							return (c.first === 'desc' ? [down, up] : [up, down]).map((o) => (
								<option key={o.v} value={o.v}>
									{c.title ?? c.label}: {o.l}
								</option>
							));
						})}
					</select>
				</label>
			)}
			<table className="w-full border-t-4 border-rule-strong text-[0.95rem]">
				<caption className="sr-only">{caption}</caption>
				<thead className="sticky top-0 z-10 bg-paper">
					<tr className="border-b border-rule-strong">
						{columns.map((c) => {
							const active = c.key === key;
							return (
								<th
									key={c.key}
									scope="col"
									aria-sort={c.sort ? (active ? (desc ? 'descending' : 'ascending') : 'none') : undefined}
									title={c.title}
									className={`py-0 pl-4 align-bottom text-sm font-semibold first:pl-0 ${c.align === 'right' ? 'text-right' : 'text-left'} ${c.from ? FROM[c.from] : ''}`}
								>
									{c.sort ? (
										<button
											type="button"
											onClick={() => change(active ? (desc ? c.key : `-${c.key}`) : c.first === 'desc' ? `-${c.key}` : c.key)}
											className={`inline-flex min-h-11 items-center gap-1 py-2 whitespace-nowrap hover:underline ${c.align === 'right' ? 'flex-row-reverse text-right' : 'text-left'}`}
										>
											{c.label}
											<span aria-hidden className={`text-[0.65rem] ${active ? '' : 'text-control'}`}>
												{active ? (desc ? '▼' : '▲') : '↕'}
											</span>
										</button>
									) : (
										<span className="inline-flex min-h-11 items-center">{c.label}</span>
									)}
								</th>
							);
						})}
					</tr>
				</thead>
				<tbody>
					{list.slice(0, n).map((row) => (
						<tr key={rowKey(row)} className="border-b border-rule hover:bg-paper-2">
							{columns.map((c) => (
								<td
									key={c.key}
									className={`py-2.5 pl-4 align-top first:pl-0 ${c.align === 'right' ? 'tabular text-right' : ''} ${c.from ? FROM[c.from] : ''} ${c.className ?? ''}`}
								>
									{c.cell(row)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
			{list.length === 0 && <p className="py-10 text-center text-ink-2">{empty}</p>}
			{list.length > n && (
				<div className="mt-6 flex items-center justify-center gap-4 text-sm text-ink-2">
					<span className="tabular">
						{formatInt(n)} de {formatInt(list.length)}
					</span>
					<button type="button" className="control font-semibold text-ink" onClick={() => setShown({ list, n: n + page })}>
						Mostrar mais
					</button>
				</div>
			)}
		</div>
	);
}
