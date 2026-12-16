import { useState } from 'react';
import type { MetaFile } from '@cp/shared';
import { PERIODS, type Filters } from '../lib/filters.ts';

export function ServiceSelect({
	services,
	value,
	onChange,
}: {
	services: MetaFile['services'];
	value: string | null;
	onChange: (code: string | null) => void;
}) {
	return (
		<label className="flex grow flex-col gap-1 text-sm text-ink-2 sm:grow-0">
			Serviço
			<select className="control min-w-52" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
				<option value="">Todos os serviços</option>
				{services.map((s) => (
					<option key={s.code} value={s.code}>
						{s.name}
					</option>
				))}
			</select>
		</label>
	);
}

/** Period and service. Everything rendered below it must follow the filters, or say that it does not. */
export function FilterBar({ meta, filters }: { meta: MetaFile; filters: Filters }) {
	const { slice, period } = filters;
	const [open, setOpen] = useState(period === 'datas');
	const [from, setFrom] = useState(slice.from);
	const [to, setTo] = useState(slice.to);
	const valid = from !== '' && to !== '' && from <= to;
	const btn = (on: boolean) =>
		`min-h-11 grow px-3 font-medium whitespace-nowrap not-first:border-l border-control first:rounded-l-[2px] last:rounded-r-[2px] focus-visible:relative focus-visible:z-10 sm:px-4 ${on ? 'bg-ink text-paper' : 'hover:bg-paper-2'}`;
	return (
		<div role="group" aria-label="Filtros" className="flex flex-wrap items-end gap-x-6 gap-y-4">
			<div className="flex w-full flex-col gap-1 sm:w-auto">
				<span className="text-sm text-ink-2" id="periodo">
					Período
				</span>
				<div role="group" aria-labelledby="periodo" className="flex rounded-[3px] border border-control text-[0.95rem]">
					{PERIODS.map((p) => (
						<button
							key={p.id}
							type="button"
							aria-pressed={period === p.id}
							className={btn(period === p.id)}
							onClick={() => {
								setOpen(false);
								filters.setPeriod(p.id);
							}}
						>
							{p.label}
						</button>
					))}
					<button
						type="button"
						aria-pressed={period === 'datas'}
						aria-expanded={open}
						className={btn(period === 'datas')}
						onClick={() => {
							setFrom(slice.from);
							setTo(slice.to);
							setOpen(!open);
						}}
					>
						Datas
					</button>
				</div>
			</div>
			<ServiceSelect services={meta.services} value={slice.service} onChange={filters.setService} />
			{open && (
				<form
					className="flex w-full flex-wrap items-end gap-3"
					onSubmit={(e) => {
						e.preventDefault();
						if (valid) filters.setRange(from, to);
					}}
				>
					{(
						[
							['De', from, setFrom],
							['Até', to, setTo],
						] as const
					).map(([label, value, set]) => (
						<label key={label} className="flex grow flex-col gap-1 text-sm text-ink-2 sm:grow-0">
							{label}
							<input
								type="date"
								className="control tabular"
								required
								min={meta.firstDate!}
								max={meta.lastDate!}
								value={value}
								onChange={(e) => set(e.target.value)}
							/>
						</label>
					))}
					<button type="submit" disabled={!valid} className="control bg-ink! px-5 font-semibold text-paper! disabled:opacity-50">
						Aplicar
					</button>
					{!valid && from && to && <p className="w-full text-sm text-bad">A data final tem de ser igual ou posterior à inicial.</p>}
				</form>
			)}
		</div>
	);
}
