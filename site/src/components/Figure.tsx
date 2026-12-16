import { useId, useState, type ReactNode } from 'react';

export interface FigureTable {
	columns: string[];
	/** first cell is the row header */
	rows: (string | number)[][];
}

/**
 * Frame of every chart: title, one-line explanation, legend slot and the "Ver tabela" switch that
 * shows the same numbers as text. A canvas chart must always be given `table`.
 */
export function Figure({
	title,
	note,
	legend,
	table,
	children,
}: {
	title: string;
	note?: ReactNode;
	legend?: ReactNode;
	table?: FigureTable;
	children: ReactNode;
}) {
	const [asTable, setAsTable] = useState(false);
	const id = useId();
	return (
		<figure aria-labelledby={id}>
			<div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
				<figcaption className="max-w-2xl min-w-0 flex-1 basis-64">
					<h3 id={id} className="sign text-xl">
						{title}
					</h3>
					{note && <p className="mt-1 text-sm text-ink-2">{note}</p>}
				</figcaption>
				{table && (
					<button
						type="button"
						aria-pressed={asTable}
						onClick={() => setAsTable(!asTable)}
						className="link min-h-8 text-sm whitespace-nowrap text-ink-2 hover:text-ink"
					>
						{asTable ? 'Ver gráfico' : 'Ver tabela'}
					</button>
				)}
			</div>
			{asTable && table ? (
				<div className="max-h-112 overflow-auto border-y border-rule" tabIndex={0} role="region" aria-label={`Tabela: ${title}`}>
					<table className="tabular w-full text-sm">
						<thead className="sticky top-0 bg-paper-2">
							<tr>
								{table.columns.map((c, i) => (
									<th key={c} scope="col" className={`px-3 py-2 font-semibold ${i ? 'text-right' : 'text-left'}`}>
										{c}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{table.rows.map((r) => (
								<tr key={r[0]} className="border-t border-rule">
									{r.map((c, i) =>
										i ? (
											<td key={i} className="px-3 py-1.5 text-right">
												{c}
											</td>
										) : (
											<th key={i} scope="row" className="px-3 py-1.5 text-left font-medium whitespace-nowrap">
												{c}
											</th>
										),
									)}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<>
					{legend && <div className="mb-3">{legend}</div>}
					{children}
				</>
			)}
		</figure>
	);
}
