import { useCallback, useDeferredValue, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MIN_SAMPLE, type RouteSummary } from '@cp/shared';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { ServiceSelect } from '../components/FilterBar.tsx';
import { RouteName } from '../components/links.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { OnTimeBar, OnTimeLegend } from '../components/routes/OnTimeBar.tsx';
import { RouteList, routeKey } from '../components/routes/RouteList.tsx';
import { Loading, LoadError, LowSample, Notice } from '../components/states.tsx';
import { useMeta, useRoutes } from '../lib/data.ts';
import { fold, formatAvg, formatDate, formatDelay, formatInt, formatPct, plural } from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { cancelledShare, punctuality } from '../lib/stats.ts';

const few = (r: RouteSummary) => r.measured < MIN_SAMPLE;
const measured = (r: RouteSummary) => r.measured;

/** The list of trains between both ends, in either direction. */
const trainsOf = (r: RouteSummary) =>
	`/comboios?${new URLSearchParams({ q: `${r.originName} ${r.destinationName}`, servico: r.serviceCode })}`;

const COLUMNS: Column<RouteSummary>[] = [
	{
		key: 'percurso',
		label: 'Percurso',
		sort: (r) => `${r.originName} ${r.destinationName}`,
		cell: (r) => (
			<>
				<Link to={trainsOf(r)} className="link font-semibold" title="Ver os comboios entre estas estações">
					<RouteName from={r.originName} to={r.destinationName} />
				</Link>
				<span className="block text-sm text-ink-2 md:hidden">
					{r.serviceName}, {plural(r.trains, 'comboio', 'comboios')}
				</span>
				{!few(r) && (
					<span className="mt-2 block sm:hidden">
						<OnTimeBar share={punctuality(r)!} className="h-2" />
					</span>
				)}
			</>
		),
	},
	{ key: 'servico', label: 'Serviço', from: 'md', sort: (r) => r.serviceName, cell: (r) => r.serviceName },
	{
		key: 'barra',
		label: '',
		from: 'sm',
		className: 'w-[14%] align-middle!',
		cell: (r) => !few(r) && <OnTimeBar share={punctuality(r)!} />,
	},
	{
		key: 'pontualidade',
		label: 'A horas',
		title: 'Pontualidade',
		align: 'right',
		ranked: true,
		sort: punctuality,
		cell: (r) =>
			few(r) ? (
				<LowSample measured={r.measured} />
			) : (
				<>
					<strong className="font-semibold">{formatPct(punctuality(r))}</strong>
					<span className="block text-sm whitespace-nowrap text-ink-2 sm:hidden">média {formatAvg(r.avgDelay)}</span>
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
		sort: (r) => r.avgDelay,
		cell: (r) => (few(r) ? '' : formatAvg(r.avgDelay)),
		className: 'whitespace-nowrap',
	},
	{
		key: 'maximo',
		label: 'Máximo',
		title: 'Maior atraso registado',
		from: 'lg',
		align: 'right',
		first: 'desc',
		sort: (r) => r.maxDelay,
		cell: (r) => formatDelay(r.maxDelay),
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
		cell: (r) => (few(r) ? formatInt(r.cancelled) : formatPct(cancelledShare(r))),
	},
	{
		key: 'comboios',
		label: 'Comboios',
		title: 'Números de comboio diferentes',
		from: 'xl',
		align: 'right',
		first: 'desc',
		sort: (r) => r.trains,
		cell: (r) => formatInt(r.trains),
	},
	{
		key: 'viagens',
		label: 'Viagens',
		title: 'Viagens observadas',
		from: 'lg',
		align: 'right',
		first: 'desc',
		sort: (r) => r.trips,
		cell: (r) => formatInt(r.trips),
	},
];
const DEFAULT_SORT = 'pontualidade';
const TOP = 5;

export function Component() {
	usePageTitle('Rotas');
	const meta = useMeta();
	const routes = useRoutes();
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

	const all = useMemo(() => routes.data?.routes ?? [], [routes.data]);
	const indexed = useMemo(() => all.map((r) => ({ r, text: fold(`${r.originName} ${r.destinationName}`) })), [all]);
	const typed = useDeferredValue(query);
	const rows = useMemo(() => {
		const words = fold(typed).split(/\s+/).filter(Boolean);
		return indexed.filter((x) => (!service || x.r.serviceCode === service) && words.every((w) => x.text.includes(w))).map((x) => x.r);
	}, [indexed, typed, service]);
	const ranked = useMemo(() => all.filter((r) => !few(r)).sort((a, b) => punctuality(a)! - punctuality(b)! || b.measured - a.measured), [all]);
	// never the same route on both lists
	const top = Math.min(TOP, Math.floor(ranked.length / 2));
	const worst = ranked[0];

	const empty = meta.status === 'missing' || meta.data?.firstDate === null;
	return (
		<div className="page">
			<PageHeader title="Rotas">
				{worst && top > 0 ? (
					<p>
						De {worst.originName} para {worst.destinationName}, no serviço {worst.serviceName}, só{' '}
						<strong className="font-semibold text-ink">{formatPct(punctuality(worst))}</strong> dos comboios chegam a horas. É a rota menos pontual
						{meta.data?.firstDate && ` desde ${formatDate(meta.data.firstDate)}`}.
					</p>
				) : (
					<p>A pontualidade de cada ligação, da primeira à última estação do comboio.</p>
				)}
			</PageHeader>
			{empty ? (
				<Notice title="A recolha começou">As primeiras rotas aparecem aqui quando terminar o primeiro dia completo.</Notice>
			) : routes.status === 'error' || routes.status === 'missing' || meta.status === 'error' ? (
				<LoadError />
			) : !routes.data || !meta.data ? (
				<Loading className="h-[70vh]" />
			) : (
				<>
					{top > 0 && (
						<div className="mb-16">
							<div className="mb-8 flex flex-wrap gap-x-8 gap-y-2 text-sm text-ink-2">
								<p>Percentagem de comboios que chegam ao destino a horas.</p>
								<OnTimeLegend />
							</div>
							<div className="grid gap-x-12 gap-y-12 lg:grid-cols-2">
								<RouteList title="As menos pontuais" routes={ranked.slice(0, top)} />
								<RouteList title="As mais pontuais" routes={ranked.slice(-top).reverse()} />
							</div>
						</div>
					)}
					<section aria-labelledby="lista-t">
						<h2 id="lista-t" className="sign mb-4 text-3xl">
							Todas as rotas
						</h2>
						<div role="search" className="mb-6 flex flex-wrap items-end gap-4">
							<label className="flex grow flex-col gap-1 text-sm text-ink-2 sm:max-w-sm">
								Origem ou destino
								<input
									type="search"
									className="control"
									value={query}
									onChange={(e) => set('q', e.target.value)}
									placeholder="por exemplo, Braga"
									autoComplete="off"
									spellCheck={false}
								/>
							</label>
							<ServiceSelect services={meta.data.services} value={service} onChange={(v) => set('servico', v)} />
							<p role="status" className="tabular py-3 text-sm text-ink-2 sm:ml-auto">
								{plural(rows.length, 'rota', 'rotas')}
							</p>
						</div>
						<DataTable
							caption="Rotas e respetiva pontualidade"
							columns={COLUMNS}
							rows={rows}
							rowKey={routeKey}
							sort={sort}
							onSort={onSort}
							measured={measured}
							empty="Nenhuma rota corresponde à procura. Só contam a primeira e a última estação de cada comboio."
						/>
						<p className="mt-6 max-w-2xl text-sm text-ink-2">
							Uma rota junta os comboios do mesmo serviço com a mesma origem e o mesmo destino. O atraso é o da chegada ao destino. Rotas com menos
							de {MIN_SAMPLE} chegadas medidas ficam no fim da lista, sem percentagem.
						</p>
					</section>
				</>
			)}
		</div>
	);
}
