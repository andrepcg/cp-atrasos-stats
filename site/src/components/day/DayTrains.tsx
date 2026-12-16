import { useCallback, useDeferredValue, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { ON_TIME_LIMIT_S, parseHm, SERVICE_DAY_START_HOUR, type DayFile, type MetaFile } from '@cp/shared';
import { fold, formatDelay, formatInt, plural } from '../../lib/format.ts';
import { DataTable, type Column } from '../DataTable.tsx';
import { RunResult } from '../delay.tsx';
import { ServiceSelect } from '../FilterBar.tsx';
import { RouteName, TrainLink } from '../links.tsx';
import { runState, type RunState } from '../train/runs.ts';

type Trip = DayFile['trips'][number];

/** Minutes since 04:00, so that trains after midnight close the day. */
const order = (hm: string | null) => {
	const m = parseHm(hm);
	return m === null ? null : (m - SERVICE_DAY_START_HOUR * 60 + 1440) % 1440;
};

const COLUMNS: Column<Trip>[] = [
	{
		key: 'comboio',
		label: 'Comboio',
		title: 'Número do comboio',
		sort: (t) => t.trainNumber,
		cell: (t) => (
			<>
				<TrainLink n={t.trainNumber} />
				<span className="block text-sm text-ink-2 md:hidden">
					{t.serviceName}
					{t.departure && <span className="sm:hidden">, {t.departure}</span>}
					<br />
					<RouteName from={t.originName} to={t.destinationName} />
				</span>
			</>
		),
	},
	{ key: 'servico', label: 'Serviço', from: 'md', sort: (t) => t.serviceName, cell: (t) => t.serviceName },
	{
		key: 'percurso',
		label: 'Percurso',
		from: 'md',
		sort: (t) => `${t.originName} ${t.destinationName}`,
		cell: (t) => <RouteName from={t.originName} to={t.destinationName} />,
	},
	{
		key: 'partida',
		label: 'Partida',
		title: 'Partida',
		order: ['mais cedo primeiro', 'mais tarde primeiro'],
		from: 'sm',
		align: 'right',
		sort: (t) => order(t.departure),
		cell: (t) => t.departure ?? '—',
	},
	{
		key: 'atraso',
		label: 'À chegada',
		title: 'Atraso à chegada',
		first: 'desc',
		sort: (t) => t.delay,
		cell: (t) => <RunResult {...t} />,
	},
	{
		key: 'maximo',
		label: 'Máximo',
		title: 'Maior atraso durante a viagem',
		from: 'lg',
		align: 'right',
		first: 'desc',
		sort: (t) => t.maxDelay,
		cell: (t) => (t.status === 'CANCELLED' ? '' : formatDelay(t.maxDelay)),
		className: 'whitespace-nowrap',
	},
];
const DEFAULT_SORT = 'partida';

const late = (t: Trip) => t.delay !== null && t.delay >= ON_TIME_LIMIT_S;
const is = (state: RunState) => (t: Trip) => runState(t) === state;
const RESULTS: { id: string | null; label: string; test: (t: Trip) => boolean }[] = [
	{ id: null, label: 'Todos', test: () => true },
	{ id: 'atrasados', label: 'Atrasados', test: late },
	{ id: 'suprimidos', label: 'Suprimidos', test: is('cancelled') },
	{ id: 'sem-tempo-real', label: 'Sem tempo real', test: is('untracked') },
];
const key = (t: Trip) => t.trainNumber;

/** Every train of the day. The filters live in the address, so they survive a change of day. */
export function DayTrains({ trips, services }: { trips: Trip[]; services: MetaFile['services'] }) {
	const [params, setParams] = useSearchParams();
	const query = params.get('q') ?? '';
	const service = params.get('servico');
	const result = RESULTS.find((r) => r.id === params.get('estado')) ?? RESULTS[0]!;
	const sort = params.get('ordem') ?? DEFAULT_SORT;
	const set = useCallback(
		(name: string, value: string | null) =>
			setParams(
				(old) => {
					const p = new URLSearchParams(old);
					if (value) p.set(name, value);
					else p.delete(name);
					return p;
				},
				{ replace: true, preventScrollReset: true },
			),
		[setParams],
	);
	const onSort = useCallback((s: string) => set('ordem', s === DEFAULT_SORT ? null : s), [set]);

	const here = useMemo(() => services.filter((s) => trips.some((t) => t.serviceCode === s.code)), [services, trips]);
	const indexed = useMemo(() => trips.map((t) => ({ t, number: String(t.trainNumber), text: fold(`${t.originName} ${t.destinationName}`) })), [trips]);
	const typed = useDeferredValue(query);
	/** search and service; the counts on the buttons follow them */
	const found = useMemo(() => {
		const words = fold(typed).split(/\s+/).filter(Boolean);
		return indexed
			.filter(
				(x) =>
					(!service || x.t.serviceCode === service) && words.every((w) => (/^\d+$/.test(w) ? x.number.startsWith(w) : x.text.includes(w))),
			)
			.map((x) => x.t);
	}, [indexed, typed, service]);
	const rows = useMemo(() => found.filter(result.test), [found, result]);

	return (
		<div>
			<div role="search" className="mb-6 flex flex-wrap items-end gap-4">
				<label className="flex grow flex-col gap-1 text-sm text-ink-2 sm:max-w-xs">
					Número, origem ou destino
					<input
						type="search"
						className="control"
						value={query}
						onChange={(e) => set('q', e.target.value)}
						placeholder="por exemplo, 523 ou Braga"
						autoComplete="off"
						spellCheck={false}
					/>
				</label>
				<ServiceSelect services={here} value={service} onChange={(v) => set('servico', v)} />
				<div role="group" aria-label="Resultado" className="flex w-full rounded-[3px] border border-control sm:w-auto">
					{RESULTS.map((r) => {
						const on = r === result;
						return (
							<button
								key={r.label}
								type="button"
								aria-pressed={on}
								onClick={() => set('estado', r.id)}
								className={`flex min-h-14 grow basis-0 flex-col items-center justify-center border-control px-1.5 py-1 text-sm leading-tight font-medium not-first:border-l first:rounded-l-[2px] last:rounded-r-[2px] focus-visible:relative focus-visible:z-10 sm:grow-0 sm:basis-auto sm:px-4 ${on ? 'bg-ink text-paper' : 'hover:bg-paper-2'}`}
							>
								{r.label}
								<span className={`tabular font-normal ${on ? '' : 'text-ink-2'}`}>{formatInt(found.filter(r.test).length)}</span>
							</button>
						);
					})}
				</div>
				<p role="status" className="sr-only">
					{plural(rows.length, 'comboio', 'comboios')}
				</p>
			</div>
			<DataTable
				caption="Comboios do dia"
				columns={COLUMNS}
				rows={rows}
				rowKey={key}
				sort={sort}
				onSort={onSort}
				empty={
					found.length > 0 && result.id === 'sem-tempo-real'
						? 'A CP deu informação em tempo real de todos estes comboios.'
						: found.length > 0 && result.id === 'suprimidos'
							? 'Nenhum destes comboios foi suprimido.'
							: 'Nenhum comboio corresponde à procura.'
				}
			/>
		</div>
	);
}
