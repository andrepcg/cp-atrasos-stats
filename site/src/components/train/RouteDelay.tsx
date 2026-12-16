import { MIN_SAMPLE, type TrainFile } from '@cp/shared';
import { formatAvg } from '../../lib/format.ts';
import { Figure } from '../Figure.tsx';
import { StationLink } from '../links.tsx';
import { LowSample } from '../states.tsx';
import type { Leg } from './runs.ts';

/** Minutes between marks of the scale, so that there are never more than five. */
const step = (max: number) => [5, 10, 15, 30, 60].find((m) => max / (m * 60) <= 5) ?? 120;

/**
 * The stops as a timetable with the delay beside each one. Medians and "bad day" values summarise many
 * runs, so the bars are neutral: the delay colours belong to single runs.
 */
export function RouteDelay({ stops, leg }: { stops: TrainFile['stops']; leg: Leg | null }) {
	const enough = stops.some((s) => s.measured >= MIN_SAMPLE);
	const top = Math.max(300, ...stops.map((s) => (s.measured >= MIN_SAMPLE ? (s.p90Delay ?? 0) : 0))) * 1.04;
	const gap = step(top) * 60;
	const marks = Array.from({ length: Math.floor(top / gap) + 1 }, (_, i) => i * gap);
	const x = (s: number) => `${(Math.max(0, s) / top) * 100}%`;
	return (
		<Figure
			title="Atraso em cada paragem"
			note={
				enough
					? 'Atraso à chegada a cada estação (na primeira, à partida). Horas previstas no horário mais recente.'
					: `Horário mais recente. O atraso por estação aparece quando houver ${MIN_SAMPLE} viagens medidas.`
			}
			legend={
				enough && (
					<ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-ink-2">
						<li className="flex items-center gap-2">
							<span aria-hidden data-swatch className="h-3 w-5 rounded-r-[3px] bg-ink" />
							habitual: metade das viagens tem menos
						</li>
						<li className="flex items-center gap-2">
							<span aria-hidden data-swatch className="h-3 w-5 rounded-r-[3px] bg-control/60" />
							dia mau: 1 em cada 10 viagens tem mais
						</li>
					</ul>
				)
			}
		>
			<table className="w-full border-t border-rule-strong">
				<caption className="sr-only">Atraso habitual e atraso num dia mau, por paragem</caption>
				<thead>
					<tr className="border-b border-rule text-sm text-ink-2">
						<th scope="col" className="w-14 py-2 text-left font-medium">
							Hora
						</th>
						<th scope="col" className="py-2 pl-7 text-left font-medium">
							Estação
						</th>
						{enough && (
							<>
								<td aria-hidden className="tabular relative hidden w-2/5 md:table-cell">
									{marks.map((m) => (
										<span
											key={m}
											className={`absolute bottom-2 text-xs whitespace-nowrap ${m ? '-translate-x-1/2' : ''}`}
											style={{ left: x(m) }}
										>
											{m / 60}
											{m === marks.at(-1) && ' min'}
										</span>
									))}
								</td>
								<th scope="col" className="w-20 py-2 text-right font-medium">
									Habitual
								</th>
								<th scope="col" className="w-20 py-2 text-right font-medium">
									Dia mau
								</th>
							</>
						)}
					</tr>
				</thead>
				<tbody>
					{stops.map((s, i) => {
						const few = s.measured < MIN_SAMPLE;
						const last = i === stops.length - 1;
						const bars = !few && (
							<div aria-hidden className="relative h-3">
								<div data-swatch className="absolute inset-y-0 left-0 rounded-r-[4px] bg-control/60" style={{ width: x(s.p90Delay ?? 0) }} />
								<div
									data-swatch
									className="absolute inset-y-0 left-0 rounded-r-[4px] border-paper bg-ink"
									style={{ width: x(s.medianDelay ?? 0), borderRightWidth: (s.p90Delay ?? 0) > (s.medianDelay ?? 0) ? 2 : 0 }}
								/>
							</div>
						);
						return (
							<tr key={`${s.code}-${i}`} className="border-b border-rule">
								<td className="tabular py-2.5 align-top">{(last ? s.arrival : s.departure) ?? s.arrival ?? s.departure ?? '—'}</td>
								<th scope="row" className="relative py-2.5 pr-3 pl-7 text-left align-top font-normal">
									{/* the line of the route */}
									<span
										aria-hidden
										className={`absolute left-[7px] w-[3px] bg-rule-strong ${i === 0 ? 'top-5' : 'top-0'} ${last ? 'h-5' : '-bottom-px'}`}
									/>
									<span aria-hidden className="absolute top-[0.95rem] left-[3px] size-[11px] rounded-full border-[3px] border-rule-strong bg-paper" />
									<StationLink code={s.code} name={s.name} />
									{leg?.to === s && (
										<span className="block text-sm font-medium">
											mais {formatAvg(leg.lost)} desde {leg.from.name}
										</span>
									)}
									{enough && !few && <span className="mt-2 block md:hidden">{bars}</span>}
								</th>
								{enough && (
									<>
										<td className="relative hidden py-2.5 align-top md:table-cell">
											{marks.map((m) => (
												<span
													key={m}
													aria-hidden
													className={`absolute inset-y-0 w-px ${m ? 'bg-rule' : 'bg-control'}`}
													style={{ left: x(m) }}
												/>
											))}
											<div className="relative pt-1.5">{bars}</div>
										</td>
										{few ? (
											<td colSpan={2} className="py-2.5 text-right align-top">
												<LowSample measured={s.measured} />
											</td>
										) : (
											<>
												<td className="tabular py-2.5 text-right align-top font-semibold whitespace-nowrap">{formatAvg(s.medianDelay)}</td>
												<td className="tabular py-2.5 text-right align-top whitespace-nowrap">{formatAvg(s.p90Delay)}</td>
											</>
										)}
									</>
								)}
							</tr>
						);
					})}
				</tbody>
			</table>
		</Figure>
	);
}
