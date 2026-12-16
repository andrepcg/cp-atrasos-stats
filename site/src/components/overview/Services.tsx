import { MIN_SAMPLE, type MetaFile } from '@cp/shared';
import { DelayBar, DelayLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { LowSample } from '../states.tsx';
import { formatAvg, formatPct, plural } from '../../lib/format.ts';
import { cancelledShare, lateShare, medianDelay, punctuality, type Totals } from '../../lib/stats.ts';

export interface ServiceTotals {
	code: string;
	name: string;
	totals: Totals;
}

/** Least punctual first; services with few measurements at the end, without a rate. */
export function rankServices(services: MetaFile['services'], by: ReadonlyMap<string, Totals>): ServiceTotals[] {
	const rank = (s: ServiceTotals) => (s.totals.measured < MIN_SAMPLE ? -1 : lateShare(s.totals)!);
	return services
		.flatMap((s) => (by.has(s.code) ? [{ code: s.code, name: s.name, totals: by.get(s.code)! }] : []))
		.sort((a, b) => rank(b) - rank(a));
}

export function Services({ list, selected }: { list: ServiceTotals[]; selected: string | null }) {
	return (
		<Figure title="Por serviço" note="Como se dividem as chegadas ao destino, do serviço menos pontual para o mais pontual." legend={<DelayLegend />}>
			<table className="w-full border-t border-rule-strong">
				<caption className="sr-only">Pontualidade por serviço</caption>
				<thead>
					<tr className="border-b border-rule text-right text-sm text-ink-2">
						<th scope="col" className="py-2 pr-3 text-left font-medium">
							Serviço
						</th>
						<th scope="col" className="hidden w-2/5 py-2 text-left font-medium sm:table-cell">
							Chegadas
						</th>
						<th scope="col" className="py-2 pl-3 font-medium">
							A horas
						</th>
						<th scope="col" className="hidden py-2 pl-4 font-medium md:table-cell">
							Atraso mediano
						</th>
						<th scope="col" className="py-2 pl-4 font-medium">
							Suprimidos
						</th>
					</tr>
				</thead>
				<tbody>
					{list.map(({ code, name, totals }) => {
						const few = totals.measured < MIN_SAMPLE;
						return (
							<tr key={code} className={`border-b border-rule ${selected === code ? 'bg-paper-2' : ''}`}>
								<th scope="row" className="py-3 pr-3 text-left align-top font-semibold">
									{name}
									<span className="block text-sm font-normal text-ink-2">{plural(totals.trips, 'comboio', 'comboios')}</span>
									{!few && (
										<span className="mt-2 block sm:hidden">
											<DelayBar hist={totals.hist} className="h-2.5" />
										</span>
									)}
								</th>
								<td className="hidden py-3 align-middle sm:table-cell">{!few && <DelayBar hist={totals.hist} className="h-3.5" />}</td>
								<td className="tabular py-3 pl-3 text-right align-top text-lg font-semibold">
									{few ? <LowSample measured={totals.measured} /> : formatPct(punctuality(totals))}
								</td>
								<td className="tabular hidden py-3 pl-4 text-right align-top md:table-cell">{few ? '' : formatAvg(medianDelay(totals))}</td>
								<td className="tabular py-3 pl-4 text-right align-top">{formatPct(cancelledShare(totals))}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</Figure>
	);
}
