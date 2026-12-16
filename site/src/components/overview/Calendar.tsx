import { useState } from 'react';
import { Link } from 'react-router';
import { weekday, type DayCoverage } from '@cp/shared';
import { HeatLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { heatLevel } from '../../lib/delay.ts';
import { capitalize, formatDateLong, formatInt, formatMonth, formatPct, WEEKDAYS_SHORT } from '../../lib/format.ts';
import { lateShare, type Totals } from '../../lib/stats.ts';

const MONTHS_SHOWN = 6;

/** Month sheets, oldest first. Every day with data links to its page. */
export function Calendar({ days, byDay }: { days: DayCoverage[]; byDay: ReadonlyMap<string, Totals> }) {
	const [all, setAll] = useState(false);
	const months = [...Map.groupBy(days, (d) => d.date.slice(0, 7))];
	const visible = all ? months : months.slice(-MONTHS_SHOWN);
	return (
		<Figure
			title="Dia a dia"
			note="Cada quadrado é um dia. Quanto mais intensa a cor, mais comboios chegaram atrasados."
			legend={<HeatLegend partial={days.some((d) => d.status === 'partial')} missing={days.some((d) => d.status === 'missing')} />}
		>
			<div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
				{visible.map(([month, list]) => (
					<div key={month}>
						<h4 className="mb-2 font-semibold">{capitalize(formatMonth(month))}</h4>
						<div aria-hidden className="mb-1 grid grid-cols-7 gap-0.5 text-center text-xs text-ink-2">
							{WEEKDAYS_SHORT.map((d) => (
								<span key={d}>{d}</span>
							))}
						</div>
						<ul className="grid grid-cols-7 gap-0.5">
							{list.map((d, i) => (
								<Day key={d.date} day={d} totals={byDay.get(d.date)} column={i === 0 ? weekday(d.date) + 1 : undefined} />
							))}
						</ul>
					</div>
				))}
			</div>
			{months.length > MONTHS_SHOWN && (
				<button type="button" className="control mt-6 font-semibold" onClick={() => setAll(!all)}>
					{all ? `Mostrar só os últimos ${MONTHS_SHOWN} meses` : `Mostrar os ${months.length} meses`}
				</button>
			)}
		</Figure>
	);
}

function Day({ day, totals, column }: { day: DayCoverage; totals: Totals | undefined; column: number | undefined }) {
	const late = totals ? lateShare(totals) : null;
	const name = formatDateLong(day.date);
	const n = Number(day.date.slice(8));
	const box = 'tabular relative flex aspect-square items-center justify-center rounded-[2px] text-sm';
	const label =
		late === null
			? `${name}: sem dados`
			: `${name}: ${formatPct(late)} dos comboios com atraso, ${formatInt(totals!.measured)} medidos${day.status === 'partial' ? ', recolha incompleta' : ''}`;
	return (
		<li style={column ? { gridColumnStart: column } : undefined}>
			{day.status === 'missing' ? (
				<span role="img" aria-label={label} title={label} className={`${box} hatch border border-rule text-ink-2`}>
					<span className="rounded-full bg-paper px-1">{n}</span>
				</span>
			) : (
				<Link
					to={`/dias/${day.date}`}
					aria-label={label}
					title={label}
					data-swatch
					className={`${box} hover:ring-2 hover:ring-ink ${late === null ? 'border border-rule' : `heat-${heatLevel(late)}`} ${day.status === 'partial' ? 'partial' : ''}`}
				>
					{n}
				</Link>
			)}
		</li>
	);
}
