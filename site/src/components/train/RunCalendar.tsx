import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { weekday, type DayCoverage, type TrainFile } from '@cp/shared';
import { delayClass } from '../../lib/delay.ts';
import { capitalize, formatDateLong, formatMonth, WEEKDAYS_SHORT } from '../../lib/format.ts';
import { DelayLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { runState, runText } from './runs.ts';

type Run = TrainFile['runs'][number];
const RECENT = 6;
/** Background and text of a run: the late steps are the same colours as the heat scale, which knows its text colour. */
const FILL = ['bg-delay-0 text-white dark:text-plate', 'heat-2', 'heat-3', 'heat-4', 'heat-5'] as const;
const UNKNOWN = 'border border-dashed border-control bg-paper-2';

/** One square per day, coloured by that day's delay. Long histories are shown one year at a time. */
export function RunCalendar({ days, runs }: { days: DayCoverage[]; runs: Run[] }) {
	const byDate = useMemo(() => new Map(runs.map((r) => [r.date, r])), [runs]);
	const months = [...Map.groupBy(days, (d) => d.date.slice(0, 7))];
	const years = months.length > RECENT ? [...new Set(months.map(([m]) => m.slice(0, 4)))].reverse() : [];
	const [year, setYear] = useState<string | null>(null);
	const visible = year ? months.filter(([m]) => m.startsWith(year)) : months.slice(-RECENT);
	const list = visible.flatMap(([, d]) => d);
	const states = new Set(list.flatMap((d) => byDate.get(d.date) ?? []).map(runState));
	const unknown = [states.has('untracked') && 'sem tempo real', states.has('lost') && 'chegada não registada'].filter(Boolean);
	const key = (box: string, text: string, inner?: string) => (
		<li className="flex items-center gap-2">
			<span aria-hidden data-swatch className={`relative flex size-4 items-center justify-center rounded-[2px] text-[0.6rem] ${box}`}>
				{inner}
			</span>
			{text}
		</li>
	);
	return (
		<Figure
			title="Dia a dia"
			note="Cada quadrado é um dia, com a cor do atraso à chegada. Escolha um dia para ver todos os comboios."
			legend={
				<DelayLegend
					extra={
						<>
							{states.has('cancelled') && key('hatch-cancel', 'suprimido')}
							{unknown.length > 0 && key(UNKNOWN, unknown.join(' ou '))}
							{list.some((d) => d.status === 'missing') && key('hatch border border-rule', 'sem dados')}
							{list.some((d) => d.status !== 'missing' && !byDate.has(d.date)) && key('', 'só o número: sem viagem registada', '1')}
							{list.some((d) => d.status === 'partial') && key('partial border border-rule', 'recolha incompleta')}
						</>
					}
				/>
			}
		>
			{years.length > 0 && (
				<div role="group" aria-label="Período do calendário" className="mb-5 flex flex-wrap gap-2">
					{[null, ...years].map((y) => (
						<button
							key={y}
							type="button"
							aria-pressed={year === y}
							onClick={() => setYear(y)}
							className={`control tabular font-medium ${year === y ? 'bg-ink! text-paper!' : 'hover:bg-paper-2'}`}
						>
							{y ?? `Últimos ${RECENT} meses`}
						</button>
					))}
				</div>
			)}
			<div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
				{visible.map(([month, dates]) => (
					<div key={month}>
						<h4 className="mb-2 font-semibold">{capitalize(formatMonth(month))}</h4>
						<div aria-hidden className="mb-1 grid grid-cols-7 gap-0.5 text-center text-xs text-ink-2">
							{WEEKDAYS_SHORT.map((d) => (
								<span key={d}>{d}</span>
							))}
						</div>
						<ul className="grid grid-cols-7 gap-0.5">
							{dates.map((d, i) => (
								<li key={d.date} style={i === 0 ? { gridColumnStart: weekday(d.date) + 1 } : undefined}>
									<Day day={d} run={byDate.get(d.date)} />
								</li>
							))}
						</ul>
					</div>
				))}
			</div>
		</Figure>
	);
}

function Day({ day, run }: { day: DayCoverage; run: Run | undefined }) {
	const n = Number(day.date.slice(8));
	const box = 'tabular relative flex aspect-square items-center justify-center rounded-[2px] text-sm';
	const what = day.status === 'missing' ? 'sem dados' : run ? runText(run) : 'sem viagem registada';
	const label = `${formatDateLong(day.date)}: ${what}${day.status === 'partial' ? ', recolha incompleta' : ''}`;
	const pill = <span className="rounded-full bg-paper px-1 text-ink">{n}</span>;
	if (!run || day.status === 'missing')
		return (
			<span
				role="img"
				aria-label={label}
				title={label}
				className={`${box} text-ink-2 ${day.status === 'missing' ? 'hatch border border-rule' : ''} ${day.status === 'partial' ? 'partial' : ''}`}
			>
				{day.status === 'missing' ? pill : n}
			</span>
		);
	const state = runState(run);
	const look = state === 'measured' ? FILL[delayClass(run.delay!)] : state === 'cancelled' ? 'hatch-cancel' : `${UNKNOWN} text-ink-2`;
	return (
		<Link
			to={`/dias/${day.date}`}
			aria-label={label}
			title={label}
			data-swatch
			className={`${box} hover:ring-2 hover:ring-ink ${look} ${day.status === 'partial' ? 'partial' : ''}`}
		>
			{state === 'cancelled' ? pill : n}
		</Link>
	);
}
