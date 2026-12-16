import { histAtLeast } from '@cp/shared';
import { DELAY_BG } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { delayClass } from '../../lib/delay.ts';
import { formatInt, formatPct } from '../../lib/format.ts';

const STEPS = [1, 3, 5, 10, 15, 30, 60, 120] as const;
const name = (m: number) => (m < 60 ? `${m} min` : m === 60 ? '1 hora' : `${m / 60} horas`);

/** The distribution as "at least N minutes": no uneven bins to misread. */
export function Chances({
	hist,
	measured,
	title = 'Quantos chegam atrasados pelo menos…',
	note = `Contado na chegada ao destino, em ${formatInt(measured)} viagens medidas.`,
}: {
	hist: readonly number[];
	measured: number;
	title?: string;
	note?: string;
}) {
	return (
		<Figure
			title={title}
			note={`${note} O azul ainda conta como «a horas».`}
		>
			<table className="w-full">
				<caption className="sr-only">Percentagem de comboios por atraso mínimo</caption>
				<tbody>
					{STEPS.map((m) => {
						const n = histAtLeast(hist, m);
						const p = measured ? n / measured : 0;
						return (
							<tr key={m} className="border-t border-rule last:border-b">
								<th scope="row" className="w-20 py-2.5 text-left font-medium whitespace-nowrap">
									{name(m)}
								</th>
								<td aria-hidden className="py-2.5">
									<div
										data-swatch
										className={`h-3.5 rounded-r-[4px] ${DELAY_BG[delayClass(m * 60)]}`}
										style={{ width: `${p * 100}%`, minWidth: n ? 2 : 0 }}
									/>
								</td>
								<td className="tabular w-16 py-2.5 text-right font-semibold">{formatPct(p)}</td>
								<td className="tabular hidden w-36 py-2.5 text-right text-sm text-ink-2 sm:table-cell">
									{!n ? 'nenhum' : p > 0.5 ? 'mais de metade' : `1 em cada ${formatInt(Math.round(1 / p))}`}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</Figure>
	);
}
