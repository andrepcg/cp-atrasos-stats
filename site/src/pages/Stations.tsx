import { useCallback, useDeferredValue, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { MIN_SAMPLE, type StationSummary } from '@cp/shared';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { StationLink } from '../components/links.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RankList, type RankItem } from '../components/RankList.tsx';
import { Loading, LoadError, LowSample, Notice } from '../components/states.tsx';
import { StationMap } from '../components/stations/StationMap.tsx';
import { useMeta, useStations } from '../lib/data.ts';
import { fold, formatAvg, formatDate, formatDelay, formatInt, formatPct, plural } from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { cancelledShare, lateShare, punctuality } from '../lib/stats.ts';

const few = (s: StationSummary) => s.measured < MIN_SAMPLE;
const measured = (s: StationSummary) => s.measured;
const key = (s: StationSummary) => s.code;

const COLUMNS: Column<StationSummary>[] = [
	{
		key: 'estacao',
		label: 'Estação',
		sort: (s) => s.name,
		cell: (s) => (
			<>
				<StationLink code={s.code} name={s.name} />
				<span className="block text-sm text-ink-2 md:hidden">{plural(s.trips, 'paragem', 'paragens')}</span>
			</>
		),
	},
	{
		key: 'pontualidade',
		label: 'A horas',
		title: 'Pontualidade',
		align: 'right',
		ranked: true,
		sort: punctuality,
		cell: (s) =>
			few(s) ? (
				<LowSample measured={s.measured} />
			) : (
				<>
					<strong className="font-semibold">{formatPct(punctuality(s))}</strong>
					<span className="block text-sm whitespace-nowrap text-ink-2 sm:hidden">média {formatAvg(s.avgDelay)}</span>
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
		sort: (s) => s.avgDelay,
		cell: (s) => (few(s) ? '' : formatAvg(s.avgDelay)),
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
		sort: (s) => s.medianDelay,
		cell: (s) => (few(s) ? '' : formatAvg(s.medianDelay)),
		className: 'whitespace-nowrap',
	},
	{
		key: 'maximo',
		label: 'Máximo',
		title: 'Maior atraso registado',
		from: 'lg',
		align: 'right',
		first: 'desc',
		sort: (s) => s.maxDelay,
		cell: (s) => formatDelay(s.maxDelay),
		className: 'whitespace-nowrap',
	},
	{
		key: 'suprimidos',
		label: 'Suprimidos',
		from: 'md',
		align: 'right',
		first: 'desc',
		ranked: true,
		sort: cancelledShare,
		cell: (s) => (few(s) ? formatInt(s.cancelled) : formatPct(cancelledShare(s))),
	},
	{
		key: 'paragens',
		label: 'Paragens',
		title: 'Paragens previstas',
		from: 'md',
		align: 'right',
		first: 'desc',
		sort: (s) => s.trips,
		cell: (s) => formatInt(s.trips),
	},
];
const DEFAULT_SORT = '-atraso';
const TOP = 5;

const item = (s: StationSummary): RankItem => ({
	key: s.code,
	title: <StationLink code={s.code} name={s.name} />,
	detail: plural(s.measured, 'paragem medida', 'paragens medidas'),
	delay: s.avgDelay ?? 0,
	value: formatAvg(s.avgDelay),
	valueDetail: `${formatPct(lateShare(s))} atrasadas`,
});

export function Component() {
	usePageTitle('Estações');
	const meta = useMeta();
	const stations = useStations();
	const [params, setParams] = useSearchParams();
	const query = params.get('q') ?? '';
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

	const all = useMemo(() => stations.data?.stations ?? [], [stations.data]);
	const indexed = useMemo(() => all.map((s) => ({ s, text: fold(s.name) })), [all]);
	const typed = useDeferredValue(query);
	const searching = typed.trim() !== '';
	const rows = useMemo(() => {
		const words = fold(typed).split(/\s+/).filter(Boolean);
		return indexed.filter((x) => words.every((w) => x.text.includes(w))).map((x) => x.s);
	}, [indexed, typed]);
	const match = useMemo(() => (searching ? new Set(rows.map(key)) : null), [rows, searching]);
	const ranked = useMemo(() => all.filter((s) => !few(s)).sort((a, b) => b.avgDelay! - a.avgDelay!), [all]);

	const empty = meta.status === 'missing' || meta.data?.firstDate === null;
	const worst = ranked[0];
	const best = ranked.at(-1);
	const map = meta.data && (
		<StationMap key="mapa" stations={all} days={meta.data.days.filter((d) => d.status !== 'missing').length} match={match}>
			<RankList
				title="Estações com maior atraso médio"
				note="Entre todas as estações, desde o início do arquivo."
				items={ranked.slice(0, TOP).map(item)}
				empty="Ainda não há estações com medições suficientes."
			/>
		</StationMap>
	);
	const table = (
		<section key="lista" aria-labelledby="lista-t">
			<h2 id="lista-t" className="sign mb-4 text-3xl">
				{searching ? 'Resultado da procura' : 'Todas as estações'}
			</h2>
			<DataTable
				caption="Estações e respetiva pontualidade"
				columns={COLUMNS}
				rows={rows}
				rowKey={key}
				sort={sort}
				onSort={onSort}
				measured={measured}
				empty="Nenhuma estação corresponde à procura."
			/>
			<p className="mt-6 max-w-2xl text-sm text-ink-2">
				Conta-se cada paragem pelo atraso à chegada à estação ou, na origem, à partida. Estações com menos de {MIN_SAMPLE} medições ficam no
				fim da lista, sem percentagem.
			</p>
		</section>
	);
	return (
		<div className="page">
			<PageHeader title="Estações">
				{worst && best && worst !== best ? (
					<p>
						{worst.name} é a estação com maior atraso médio: <strong className="font-semibold text-ink">{formatPct(lateShare(worst))}</strong>{' '}
						das paragens são feitas com 5 minutos ou mais de atraso. {best.name} tem o menor:{' '}
						<strong className="font-semibold text-ink">{formatPct(lateShare(best))}</strong>.
						{meta.data?.firstDate && ` Dados desde ${formatDate(meta.data.firstDate)}.`}
					</p>
				) : (
					<p>Os atrasos dos comboios em cada estação onde param.</p>
				)}
			</PageHeader>
			{empty ? (
				<Notice title="A recolha começou">As primeiras estações aparecem aqui quando terminar o primeiro dia completo.</Notice>
			) : stations.status === 'error' || stations.status === 'missing' || meta.status === 'error' ? (
				<LoadError />
			) : !stations.data || !meta.data ? (
				<Loading className="h-[70vh]" />
			) : (
				<>
					<div role="search" className="mb-10 flex flex-wrap items-end gap-4">
						<label className="flex grow flex-col gap-1 text-sm text-ink-2 sm:max-w-sm">
							Procurar estação
							<input
								type="search"
								className="control"
								value={query}
								onChange={(e) => set('q', e.target.value)}
								placeholder="por exemplo, Entroncamento"
								autoComplete="off"
								spellCheck={false}
							/>
						</label>
						<p role="status" className="tabular py-3 text-sm text-ink-2 sm:ml-auto">
							{plural(rows.length, 'estação', 'estações')}
						</p>
					</div>
					{/* a search is answered first by the list; the map then shows where */}
					<div className="space-y-16">{searching ? [table, map] : [map, table]}</div>
				</>
			)}
		</div>
	);
}
