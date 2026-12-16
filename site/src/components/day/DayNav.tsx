import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { addDays, weekday, type MetaFile } from '@cp/shared';
import { formatDateLong, formatDateShort, plural, WEEKDAYS_SHORT } from '../../lib/format.ts';
import { neighbours, type Neighbour } from './coverage.ts';

/** Previous and next day with data, and any other date. The filters of the table are kept. */
export function DayNav({ date, meta }: { /** null when the address has no valid date */ date: string | null; meta: MetaFile }) {
	const { prev, next } = date ? neighbours(meta.days, date) : neighbours(meta.days, addDays(meta.lastDate!, 1));
	const { search } = useLocation();
	const navigate = useNavigate();
	const inside = date !== null && date >= meta.firstDate! && date <= meta.lastDate!;
	const [typed, setTyped] = useState({ date, value: inside ? date : '' });
	const value = typed.date === date ? typed.value : inside ? date : '';
	return (
		<nav aria-label="Escolher o dia" className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
			<div className="flex w-full gap-2 sm:w-auto">
				{(inside || prev) && <Step to={prev} search={search} back label={inside ? undefined : 'Último dia com dados'} />}
				{(inside || next) && <Step to={next} search={search} label={inside ? undefined : 'Primeiro dia com dados'} />}
			</div>
			<form
				className="flex w-full items-end gap-2 sm:w-auto"
				onSubmit={(e) => {
					e.preventDefault();
					if (value && value !== date) navigate(`/dias/${value}${search}`);
				}}
			>
				<label className="flex grow flex-col gap-1 text-sm text-ink-2">
					Outro dia
					<input
						type="date"
						required
						className="control tabular"
						min={meta.firstDate!}
						max={meta.lastDate!}
						value={value}
						onChange={(e) => setTyped({ date, value: e.target.value })}
					/>
				</label>
				<button type="submit" className="control font-semibold">
					Ver dia
				</button>
			</form>
		</nav>
	);
}

function Step({ to, search, back = false, label }: { to: Neighbour | null; search: string; back?: boolean; /** for dates outside the archive */ label?: string }) {
	const box = `flex min-h-14 grow basis-0 flex-col justify-center px-4 py-1.5 sm:min-w-44 sm:grow-0 sm:basis-auto ${back ? '' : 'items-end text-right'}`;
	if (!to)
		return (
			<span className={`${box} rounded-[3px] border border-dashed border-control text-sm text-ink-2`}>
				{back ? 'Início do arquivo' : 'Dia mais recente'}
			</span>
		);
	const arrow = <span aria-hidden>{back ? '←' : '→'}</span>;
	return (
		<Link
			to={`/dias/${to.date}${search}`}
			title={`${formatDateLong(to.date)}${to.skipped ? ` (${plural(to.skipped, 'dia', 'dias')} sem dados pelo meio)` : ''}`}
			className={`${box} control hover:bg-paper-2`}
		>
			<span className="text-xs text-ink-2">
				{label ?? `${back ? 'Dia anterior' : 'Dia seguinte'}${to.skipped > 0 ? ' com dados' : ''}`}
			</span>
			<span className="tabular flex gap-2 font-semibold whitespace-nowrap">
				{back && arrow}
				{WEEKDAYS_SHORT[weekday(to.date)]}, {formatDateShort(to.date)}
				{!back && arrow}
			</span>
		</Link>
	);
}
