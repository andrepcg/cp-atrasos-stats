import { MIN_SAMPLE, SERVICE_DAY_START_HOUR } from '@cp/shared';
import { HeatLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { heatLevel } from '../../lib/delay.ts';
import { formatAvg, formatHour, formatInt, formatPct, WEEKDAYS, WEEKDAYS_SHORT } from '../../lib/format.ts';
import { useIsNarrow } from '../../lib/hooks.ts';
import { avgDelay, lateShare, type HourCell } from '../../lib/stats.ts';

/** Hour × weekday, hours in service-day order. Wide: weekdays down. Narrow: hours down, like a station timetable. */
export function HourGrid({ cells }: { cells: HourCell[] }) {
	const narrow = useIsNarrow();
	const hours = Array.from({ length: 24 }, (_, i) => (i + SERVICE_DAY_START_HOUR) % 24).filter((h) =>
		WEEKDAYS.some((_, d) => cells[d * 24 + h]!.trips > 0),
	);
	const days = WEEKDAYS.map((_, i) => i);
	const cols = narrow ? days : hours;
	const rows = narrow ? hours : days;
	const colName = (c: number) => (narrow ? WEEKDAYS_SHORT[c]! : formatHour(c));
	const rowName = (r: number) => (narrow ? formatHour(r) : WEEKDAYS_SHORT[r]!);
	const at = (r: number, c: number) => (narrow ? cells[c * 24 + r]! : cells[r * 24 + c]!);
	const seen = cells.filter((c) => c.measured > 0);
	const sparse = seen.filter((c) => c.measured < MIN_SAMPLE).length;
	return (
		<Figure
			title="Hora e dia da semana"
			note="Hora de partida prevista. Cada número é a percentagem de comboios que chegaram com 5 min ou mais de atraso."
			legend={<HeatLegend few={sparse > 0} />}
		>
			{sparse > seen.length / 2 && (
				<p className="mb-3 text-sm font-medium">Há poucos comboios por hora nesta escolha. Um período mais longo mostra melhor o padrão.</p>
			)}
			<table className="w-full table-fixed border-separate border-spacing-0.5">
				<caption className="sr-only">Percentagem de comboios atrasados por hora de partida e dia da semana</caption>
				<thead>
					<tr>
						<td className="w-9" />
						{cols.map((c) => (
							<th key={c} scope="col" className="pb-1 text-center text-xs font-medium text-ink-2">
								{colName(c)}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => (
						<tr key={r}>
							<th scope="row" className="pr-1 text-right text-xs font-medium text-ink-2">
								{rowName(r)}
							</th>
							{cols.map((c) => (
								<Cell key={c} cell={at(r, c)} />
							))}
						</tr>
					))}
				</tbody>
			</table>
		</Figure>
	);
}

function Cell({ cell }: { cell: HourCell }) {
	const late = lateShare(cell);
	const when = `${WEEKDAYS[cell.weekday]}, ${formatHour(cell.hour)}`;
	if (late === null)
		return (
			<td className="hatch h-9 rounded-[2px]" title={`${when}: sem dados`}>
				<span className="sr-only">sem dados</span>
			</td>
		);
	const few = cell.measured < MIN_SAMPLE;
	return (
		<td
			data-swatch
			title={`${when}: ${formatPct(late)} com atraso; atraso médio ${formatAvg(avgDelay(cell))}; ${formatInt(cell.measured)} comboios medidos${few ? ' (poucos dados)' : ''}`}
			className={`tabular h-9 rounded-[2px] text-center text-xs ${few ? 'border border-dashed border-control text-ink-2' : `heat-${heatLevel(late)}`}`}
		>
			{few ? '·' : Math.round(late * 100)}
			<span className="sr-only">{few ? 'poucos dados' : '%'}</span>
		</td>
	);
}
