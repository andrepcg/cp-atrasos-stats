import { useCallback, useDeferredValue, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { MIN_SAMPLE, type TrainSummary } from '@cp/shared';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { ServiceSelect } from '../components/FilterBar.tsx';
import { RouteName, TrainLink } from '../components/links.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Loading, LoadError, LowSample, Notice } from '../components/states.tsx';
import { useMeta, useTrains } from '../lib/data.ts';
import { fold, formatAvg, formatDate, formatDelay, formatInt, formatPct, plural } from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { cancelledShare, punctuality } from '../lib/stats.ts';

const few = (t: TrainSummary) => t.measured < MIN_SAMPLE;
const measured = (t: TrainSummary) => t.measured;
const key = (t: TrainSummary) => t.trainNumber;

const COLUMNS: Column<TrainSummary>[] = [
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
		title: 'Hora de partida',
		from: 'lg',
		align: 'right',
		sort: (t) => t.departure,
		cell: (t) => t.departure ?? '—',
	},
	{
		key: 'pontualidade',
		label: 'A horas',
		title: 'Pontualidade',
		align: 'right',
		ranked: true,
		sort: punctuality,
		cell: (t) =>
			few(t) ? (
				<LowSample measured={t.measured} />
			) : (
				<>
					<strong className="font-semibold">{formatPct(punctuality(t))}</strong>
					<span className="block text-sm whitespace-nowrap text-ink-2 sm:hidden">média {formatAvg(t.avgDelay)}</span>
				</>
			),
	},
	{
		key: 'atraso',
		label: 'Atraso médio',
		from: 'sm',
		align: 'right',
		first: 'desc',
		ranked: true,
		sort: (t) => t.avgDelay,
		cell: (t) => (few(t) ? '' : formatAvg(t.avgDelay)),
		className: 'whitespace-nowrap',
	},
	{
		key: 'mediana',
		label: 'Mediano',
		title: 'Atraso mediano',
		from: 'lg',
		align: 'right',
		first: 'desc',
		ranked: true,
		sort: (t) => t.medianDelay,
		cell: (t) => (few(t) ? '' : formatAvg(t.medianDelay)),
		className: 'whitespace-nowrap',
	},
	{
		key: 'maximo',
		label: 'Máximo',
		title: 'Maior atraso registado',
		from: 'lg',
		align: 'right',
		first: 'desc',
		sort: (t) => t.maxDelay,
		cell: (t) => formatDelay(t.maxDelay),
		className: 'whitespace-nowrap',
	},
	{
		key: 'suprimidos',
		label: 'Suprimidos',
		from: 'lg',
		align: 'right',
		first: 'desc',
		ranked: true,
		sort: cancelledShare,
		cell: (t) => (few(t) ? formatInt(t.cancelled) : formatPct(cancelledShare(t))),
	},
	{
		key: 'viagens',
		label: 'Viagens',
		title: 'Viagens observadas',
		from: 'xl',
		align: 'right',
		first: 'desc',
		sort: (t) => t.trips,
		cell: (t) => formatInt(t.trips),
	},
];
const DEFAULT_SORT = '-atraso';

export function Component() {
	usePageTitle('Comboios');
	const meta = useMeta();
	const trains = useTrains();
	const [params, setParams] = useSearchParams();
	const query = params.get('q') ?? '';
	const service = params.get('servico');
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

	const indexed = useMemo(
		() => (trains.data?.trains ?? []).map((t) => ({ t, number: String(t.trainNumber), text: fold(`${t.originName} ${t.destinationName}`) })),
		[trains.data],
	);
	const typed = useDeferredValue(query);
	const rows = useMemo(() => {
		const words = fold(typed).split(/\s+/).filter(Boolean);
		return indexed
			.filter(
				(x) =>
					(!service || x.t.serviceCode === service) && words.every((w) => (/^\d+$/.test(w) ? x.number.startsWith(w) : x.text.includes(w))),
			)
			.map((x) => x.t);
	}, [indexed, typed, service]);

	const empty = meta.status === 'missing' || meta.data?.firstDate === null;
	return (
		<div className="page">
			<PageHeader title="Comboios">
				<p>
					Cada número de comboio com a sua pontualidade à chegada ao destino
					{meta.data?.firstDate && `, desde ${formatDate(meta.data.firstDate)}`}.
				</p>
			</PageHeader>
			{empty ? (
				<Notice title="A recolha começou">Os primeiros comboios aparecem aqui quando terminar o primeiro dia completo.</Notice>
			) : trains.status === 'error' || trains.status === 'missing' ? (
				<LoadError />
			) : !trains.data || !meta.data ? (
				<Loading className="h-[70vh]" />
			) : (
				<>
					<div role="search" className="mb-6 flex flex-wrap items-end gap-4">
						<label className="flex grow flex-col gap-1 text-sm text-ink-2 sm:max-w-sm">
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
						<ServiceSelect services={meta.data.services} value={service} onChange={(v) => set('servico', v)} />
						<p role="status" className="tabular py-3 text-sm text-ink-2 sm:ml-auto">
							{plural(rows.length, 'comboio', 'comboios')}
						</p>
					</div>
					<DataTable
						caption="Comboios e respetiva pontualidade"
						columns={COLUMNS}
						rows={rows}
						rowKey={key}
						sort={sort}
						onSort={onSort}
						measured={measured}
						empty="Nenhum comboio corresponde à procura. Experimente só o número ou só uma estação."
					/>
					<p className="mt-6 max-w-2xl text-sm text-ink-2">
						Comboios com menos de {MIN_SAMPLE} chegadas medidas ficam no fim da lista, sem percentagem, porque poucos dias não chegam para tirar
						conclusões.
					</p>
				</>
			)}
		</div>
	);
}
