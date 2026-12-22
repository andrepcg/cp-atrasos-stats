import { useState } from 'react';
import { Link } from 'react-router';
import { ON_TIME_LIMIT_S, type TodayResponse } from '@cp/shared';
import { DelayValue } from '../delay.tsx';
import { RouteName } from '../links.tsx';
import { formatClock, formatInt } from '../../lib/format.ts';

/** the feed is read every 10 min */
const STALE_MS = 25 * 60_000;

/** The departure board: what is happening now. Independent of the filters. Renders nothing without the API. */
export function LiveStrip({ today, startOpen = false }: { today: TodayResponse | null; startOpen?: boolean }) {
	const [open, setOpen] = useState(startOpen);
	if (!today) return null;
	const stale = Date.now() - Date.parse(today.updatedAt) > STALE_MS;
	const [worst] = today.worst;
	return (
		<section aria-label="Agora" className="on-plate board bg-plate-2 text-plate-ink">
			<div className="page py-2 md:py-3">
				<div className="flex flex-wrap items-center gap-x-4 md:gap-x-8">
					<h2 className="sign text-xl">
						{stale ? 'Última leitura' : 'Agora'} <span className="tabular font-medium text-plate-ink-2">{formatClock(today.updatedAt)}</span>
					</h2>
					<ul className="order-last flex w-full flex-wrap justify-between gap-x-3 sm:gap-x-6 gap-y-1 text-[0.95rem] text-plate-ink-2 sm:justify-start md:order-none md:w-auto">
						{today.running === null || today.delayed5 === null ? (
							<li>Sem dados em direto: não sabemos que comboios circulam agora</li>
						) : (
							<>
								<Count n={today.running} one="em circulação" many="em circulação" />
								<Count n={today.delayed5} one="atrasado" many="atrasados" />
							</>
						)}
						<Count n={today.cancelled} one="suprimido" many="suprimidos" />
					</ul>
					{worst && (
						<button
							type="button"
							aria-expanded={open}
							aria-controls="agora-lista"
							onClick={() => setOpen(!open)}
							className="inline-flex min-h-11 items-center gap-2 text-[0.95rem] underline decoration-1 underline-offset-4 hover:decoration-2 ml-auto"
						>
							{worst.delay >= ON_TIME_LIMIT_S ? (
								<>
									Maior atraso: <span className="max-sm:sr-only">{worst.trainNumber}</span> <DelayValue seconds={worst.delay} />
								</>
							) : (
								'Ver comboios'
							)}
							<span aria-hidden className="text-xs">
								{open ? '▲' : '▼'}
							</span>
						</button>
					)}
				</div>
				{open && (
					<table id="agora-lista" className="mt-2 mb-2 w-full text-[0.95rem]">
						<caption className="sr-only">Comboios em circulação com maior atraso</caption>
						<thead>
							<tr className="border-b border-plate-ink-2/40 text-left text-sm text-plate-ink-2">
								<th scope="col" className="py-1.5 pr-3 font-medium">
									Comboio
								</th>
								<th scope="col" className="hidden py-1.5 pr-3 font-medium sm:table-cell">
									Serviço
								</th>
								<th scope="col" className="py-1.5 pr-3 font-medium">
									Percurso
								</th>
								<th scope="col" className="py-1.5 font-medium">
									Atraso
								</th>
							</tr>
						</thead>
						<tbody>
							{today.worst.map((t) => (
								<tr key={t.trainNumber} className="border-b border-plate-ink-2/20 align-top">
									<td className="py-2 pr-3">
										<Link to={`/comboios/${t.trainNumber}`} className="tabular font-semibold underline underline-offset-4">
											{t.trainNumber}
										</Link>
									</td>
									<td className="hidden py-2 pr-3 sm:table-cell">{t.serviceName}</td>
									<td className="py-2 pr-3">
										<RouteName from={t.originName} to={t.destinationName} />
									</td>
									<td className="py-2">
										<DelayValue seconds={t.delay} />
									</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</div>
		</section>
	);
}

const Count = ({ n, one, many }: { n: number; one: string; many: string }) => (
	<li>
		<strong className="tabular text-lg font-semibold text-plate-ink">{formatInt(n)}</strong> {n === 1 ? one : many}
	</li>
);
