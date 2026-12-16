import { MIN_SAMPLE, type StationFile } from '@cp/shared';
import { heatLevel } from '../../lib/delay.ts';
import { capitalize, formatAvg, formatInt, formatPct, WEEKDAYS } from '../../lib/format.ts';
import { lateShare } from '../../lib/stats.ts';
import { Figure } from '../Figure.tsx';
import { LowSample } from '../states.tsx';

export function Weekdays({ weekdays }: { weekdays: StationFile['weekdays'] }) {
	const max = Math.max(0, ...weekdays.map((d) => (d.measured >= MIN_SAMPLE ? lateShare(d)! : 0)));
	return (
		<Figure title="Por dia da semana" note="Percentagem de paragens com 5 min ou mais de atraso.">
			<table className="w-full border-t border-rule-strong">
				<caption className="sr-only">Atrasos por dia da semana</caption>
				<thead>
					<tr className="border-b border-rule text-right text-sm text-ink-2">
						<th scope="col" className="w-32 py-2 text-left font-medium">
							Dia
						</th>
						<td />
						<th scope="col" className="py-2 pl-3 font-medium">
							Atrasadas
						</th>
						<th scope="col" className="hidden py-2 pl-4 font-medium sm:table-cell">
							Atraso médio
						</th>
						<th scope="col" className="hidden py-2 pl-4 font-medium md:table-cell">
							Paragens medidas
						</th>
					</tr>
				</thead>
				<tbody>
					{weekdays.map((d, i) => {
						const few = d.measured < MIN_SAMPLE;
						const late = lateShare(d) ?? 0;
						return (
							<tr key={WEEKDAYS[i]} className="border-b border-rule">
								<th scope="row" className="py-2.5 pr-3 text-left font-medium whitespace-nowrap">
									{capitalize(WEEKDAYS[i]!)}
								</th>
								<td aria-hidden className="w-full py-2.5">
									{!few && (
										<div
											data-swatch
											className={`heat-${heatLevel(late)} h-3.5 rounded-r-[4px] border-[0.5px] border-control`}
											style={{ width: `${max ? (late / max) * 100 : 0}%`, minWidth: late ? 2 : 0 }}
										/>
									)}
								</td>
								<td className="tabular py-2.5 pl-3 text-right font-semibold">{few ? <LowSample measured={d.measured} /> : formatPct(late)}</td>
								<td className="tabular hidden py-2.5 pl-4 text-right whitespace-nowrap sm:table-cell">{few ? '' : formatAvg(d.avgDelay)}</td>
								<td className="tabular hidden py-2.5 pl-4 text-right md:table-cell">{formatInt(d.measured)}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</Figure>
	);
}
