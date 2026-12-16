import { useState } from 'react';
import type { DayCoverage } from '@cp/shared';
import { capitalize, formatDateMedium, formatInt, formatMonth } from '../../lib/format.ts';
import { DayLink } from '../links.tsx';
import { dayFiles } from './files.ts';

const COVERAGE = { ok: 'completa', partial: 'incompleta', missing: 'sem dados' } as const;
const FILES = [
	['trips', 'Viagens', 'CSV'],
	['stops', 'Paragens', 'CSV.gz'],
	['network', 'Rede', 'CSV.gz'],
] as const;

/** The days of one month, newest first. Without `files` the days are listed, but nothing is offered. */
export function DayTable({ days, files }: { days: readonly DayCoverage[]; files: boolean }) {
	const months = [...new Set(days.map((d) => d.date.slice(0, 7)))].reverse();
	const [month, setMonth] = useState(months[0]!);
	const shown = days.filter((d) => d.date.startsWith(month)).reverse();
	return (
		<div>
			<label className="mb-4 flex flex-col gap-1 text-sm text-ink-2 sm:w-60">
				Mês
				<select className="control" value={month} onChange={(e) => setMonth(e.target.value)}>
					{months.map((m) => (
						<option key={m} value={m}>
							{capitalize(formatMonth(m))}
						</option>
					))}
				</select>
			</label>
			<table className="w-full border-t-4 border-rule-strong text-[0.95rem]">
				<caption className="sr-only">Ficheiros de {formatMonth(month)}, por dia</caption>
				<thead>
					<tr className="border-b border-rule-strong text-left text-sm">
						<th scope="col" className="py-3 font-semibold">
							Dia
						</th>
						<th scope="col" className="hidden py-3 pl-4 font-semibold sm:table-cell">
							Recolha
						</th>
						<th scope="col" className="hidden py-3 pl-4 text-right font-semibold md:table-cell">
							Comboios
						</th>
						{files && (
							<th scope="col" className="py-3 pl-4 font-semibold sm:pl-10">
								Ficheiros
							</th>
						)}
					</tr>
				</thead>
				<tbody>
					{shown.map((d) => {
						const gone = d.status === 'missing';
						const url = dayFiles(d.date);
						const state = (
							<span className="inline-flex items-center gap-2">
								{d.status !== 'ok' && (
									<span aria-hidden className={`relative size-4 shrink-0 border border-rule ${gone ? 'hatch' : 'partial'}`} />
								)}
								{COVERAGE[d.status]}
							</span>
						);
						return (
							<tr key={d.date} className="border-b border-rule hover:bg-paper-2">
								<th scope="row" className="py-2 text-left align-top font-normal sm:align-middle">
									<span className="inline-flex min-h-8 items-center">
										{gone ? <span className="whitespace-nowrap text-ink-2">{formatDateMedium(d.date)}</span> : <DayLink date={d.date} />}
									</span>
									<span className={`block text-sm text-ink-2 sm:hidden ${d.status === 'ok' ? 'sr-only' : ''}`}>{state}</span>
								</th>
								<td className={`hidden py-2 pl-4 sm:table-cell ${d.status === 'ok' ? 'text-ink-2' : ''}`}>{state}</td>
								<td className="tabular hidden py-2 pl-4 text-right md:table-cell">{gone ? '—' : formatInt(d.trips)}</td>
								{files && (
									<td className="py-2 pl-4 sm:pl-10">
										{gone ? (
											<span className="flex min-h-8 items-center text-ink-2">nenhum</span>
										) : (
											<ul className="flex flex-wrap gap-x-6">
												{FILES.map(([kind, name, type]) => (
													<li key={kind}>
														<a
															href={url[kind]}
															className="link inline-flex min-h-8 items-center gap-1.5"
															rel="noreferrer"
															aria-label={`${name} de ${formatDateMedium(d.date)}, ${type}`}
														>
															{name} <span className="hidden text-xs text-ink-2 sm:inline">{type}</span>
														</a>
													</li>
												))}
											</ul>
										)}
									</td>
								)}
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
