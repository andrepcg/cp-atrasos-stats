import { MIN_SAMPLE, type TrainFile } from '@cp/shared';
import { capitalize, formatAvg, formatInt, formatPct, plural, WEEKDAYS } from '../../lib/format.ts';
import { punctuality } from '../../lib/stats.ts';
import { DelayBar, DelayLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import type { WeekdayRuns } from './runs.ts';

/** How the arrivals split on each day of the week. Small samples show counts instead of a share. */
export function Weekdays({ list, medians }: { list: WeekdayRuns[]; medians: TrainFile['weekdays'] }) {
	const seen = list.filter((w) => w.trips > 0);
	const rated = seen.some((w) => w.measured >= MIN_SAMPLE);
	const sparse = seen.some((w) => w.measured < MIN_SAMPLE);
	return (
		<Figure
			title="Por dia da semana"
			note={
				sparse
					? `Com menos de ${MIN_SAMPLE} viagens medidas num dia da semana, mostra-se a contagem em vez da percentagem: ainda é cedo para conclusões.`
					: 'Como se dividem as chegadas ao destino em cada dia da semana.'
			}
			legend={<DelayLegend />}
		>
			<table className="w-full border-t border-rule-strong">
				<caption className="sr-only">Pontualidade por dia da semana</caption>
				<thead>
					<tr className="border-b border-rule text-right text-sm text-ink-2">
						<th scope="col" className="py-2 pr-3 text-left font-medium">
							Dia
						</th>
						<th scope="col" className="w-2/5 py-2 text-left font-medium">
							Chegadas
						</th>
						<th scope="col" className="py-2 pl-3 font-medium">
							A horas
						</th>
						{rated && (
							<th scope="col" className="hidden py-2 pl-4 font-medium md:table-cell">
								Atraso mediano
							</th>
						)}
						<th scope="col" className="hidden py-2 pl-4 font-medium sm:table-cell">
							Suprimidas
						</th>
					</tr>
				</thead>
				<tbody>
					{seen.map((w) => {
						const few = w.measured < MIN_SAMPLE;
						return (
							<tr key={w.day} className="border-b border-rule">
								<th scope="row" className="py-2.5 pr-3 text-left align-top font-semibold">
									{capitalize(WEEKDAYS[w.day]!)}
									<span className="block text-sm font-normal text-ink-2">{plural(w.trips, 'viagem', 'viagens')}</span>
								</th>
								<td className="py-2.5 align-middle">
									<DelayBar hist={w.hist} className="h-3.5" />
								</td>
								<td className="tabular py-2.5 pl-3 text-right align-top whitespace-nowrap">
									{few ? (
										w.measured ? (
											<>
												{w.onTime} de {w.measured}
											</>
										) : (
											<span className="text-ink-2">—</span>
										)
									) : (
										<strong className="text-lg font-semibold">{formatPct(punctuality(w))}</strong>
									)}
								</td>
								{rated && (
									<td className="tabular hidden py-2.5 pl-4 text-right align-top whitespace-nowrap md:table-cell">
										{few ? '' : formatAvg(medians[w.day]?.medianDelay)}
									</td>
								)}
								<td className="tabular hidden py-2.5 pl-4 text-right align-top sm:table-cell">{formatInt(w.cancelled)}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</Figure>
	);
}
