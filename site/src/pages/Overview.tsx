import { useMemo } from 'react';
import { Link } from 'react-router';
import { weekday, type DailyFile, type MetaFile, type OverviewFile } from '@cp/shared';
import { DelayBar, DelayLegend } from '../components/delay.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { Kpi, KpiRow, type Delta } from '../components/Kpi.tsx';
import { DayLink, RouteName, StationLink, TrainLink } from '../components/links.tsx';
import { Calendar } from '../components/overview/Calendar.tsx';
import { Chances } from '../components/overview/Chances.tsx';
import { HourGrid } from '../components/overview/HourGrid.tsx';
import { LiveStrip } from '../components/overview/LiveStrip.tsx';
import { rankServices, Services } from '../components/overview/Services.tsx';
import { Trend } from '../components/overview/Trend.tsx';
import { RankList } from '../components/RankList.tsx';
import { Line, Section } from '../components/Section.tsx';
import { Loading, LoadError, Notice, Stale } from '../components/states.tsx';
import { useDaily, useHourly, useMeta, useOverview, useToday } from '../lib/data.ts';
import { useFilters, type Filters } from '../lib/filters.ts';
import { formatAvg, formatDateLong, formatDayMonth, formatDecimal, formatDelay, formatInt, formatPct, ON_WEEKDAY, plural } from '../lib/format.ts';
import { usePageTitle, useSeen } from '../lib/hooks.ts';
import { useWorstRuns, useWorstStations, useWorstTrains } from '../lib/rankings.ts';
import {
	avgDelay,
	bestBy,
	cancelledShare,
	daysBetween,
	groupDaily,
	hourCells,
	inSlice,
	lateShare,
	medianDelay,
	monthsIn,
	previousSlice,
	punctuality,
	sumDaily,
	timeline,
	worstBy,
	worstHour,
	type HourCell,
	type Totals,
} from '../lib/stats.ts';

/** Enough trains in one hour of one weekday to call it the worst. */
const MIN_HOUR_SAMPLE = 30;
const NBSP = '\u00a0';
/** Longer ranges are drawn by week. */
const MAX_DAILY_BARS = 120;

export function Component() {
	usePageTitle('');
	const meta = useMeta();
	const daily = useDaily();
	const overview = useOverview();
	const today = useToday();
	const empty = meta.status === 'missing' || (meta.data !== null && meta.data.firstDate === null);
	const ready = meta.data && daily.data && overview.data;
	const failed = [meta, daily, overview].some((r) => r.status === 'error' || (r.status === 'missing' && !empty));

	return (
		<>
			<LiveStrip key={empty ? 'empty' : 'full'} today={today} startOpen={empty} />
			<div className="page">
				{empty ? (
					<EmptyArchive live={today !== null} />
				) : failed ? (
					<div className="py-16">
						<LoadError />
					</div>
				) : !ready ? (
					<Loading className="h-[80vh]" />
				) : (
					<Archive meta={meta.data!} daily={daily.data!} overview={overview.data!} />
				)}
			</div>
		</>
	);
}

function EmptyArchive({ live }: { live: boolean }) {
	return (
		<div className="max-w-3xl py-16 md:py-24">
			<h1 className="sign text-4xl md:text-6xl">A recolha começou. Os primeiros números chegam com o fim do primeiro dia completo.</h1>
			<p className="mt-6 max-w-2xl text-lg text-ink-2">
				Este site regista, ao longo do dia, o atraso de todos os comboios da CP em circulação. Todas as madrugadas, o dia anterior junta-se ao
				arquivo, e é então que se começa a ver quando, onde e em que comboios há mais atrasos.
				{live && ' Enquanto isso, a faixa acima mostra o que se passa agora.'}
			</p>
			<p className="mt-4">
				<Link to="/dados" className="link font-semibold">
					Como os atrasos são medidos
				</Link>
			</p>
		</div>
	);
}

function Archive({ meta, daily, overview }: { meta: MetaFile; daily: DailyFile; overview: OverviewFile }) {
	const filters = useFilters(meta);
	const { slice, days, when, serviceName } = filters;
	const { from, to, service } = slice;

	const rows = useMemo(() => daily.rows.filter((r) => inSlice(r, { from, to, service })), [daily, from, to, service]);
	const totals = useMemo(() => sumDaily(rows), [rows]);
	const previous = useMemo(() => {
		const p = previousSlice({ from, to, service }, meta.days);
		return p && sumDaily(daily.rows.filter((r) => inSlice(r, p)));
	}, [daily, meta, from, to, service]);
	const byDay = useMemo(() => groupDaily(rows, (r) => r.date), [rows]);

	const hourly = useHourly(useMemo(() => monthsIn(from, to), [from, to]));
	const cells = useMemo(
		() => hourCells((hourly.data ?? []).flatMap((f) => f?.rows ?? []), { from, to, service }),
		[hourly.data, from, to, service],
	);

	return (
		<>
			<div className="pt-6">
				<FilterBar meta={meta} filters={filters} />
			</div>
			<Headline totals={totals} when={when} serviceName={serviceName} worst={worstHour(cells, MIN_HOUR_SAMPLE)} days={days.length} />
			<Coverage filters={filters} />
			<Kpis totals={totals} previous={previous} length={daysBetween(from, to)} />
			{totals.trips > 0 && (
				<Line>
					<When filters={filters} byDay={byDay} totals={totals} cells={cells} stale={hourly.stale} />
					<Where meta={meta} overview={overview} filters={filters} />
					<Which meta={meta} overview={overview} filters={filters} daily={daily} />
					<HowLong totals={totals} />
				</Line>
			)}
		</>
	);
}

function Headline({
	totals,
	when,
	serviceName,
	worst,
	days,
}: {
	totals: Totals;
	when: string;
	serviceName: string | null;
	worst: HourCell | null;
	days: number;
}) {
	const share = punctuality(totals);
	if (share === null)
		return <h1 className="sign mt-12 mb-8 max-w-3xl text-4xl md:text-6xl">Sem chegadas medidas {when}.</h1>;
	return (
		<div className="mt-10 mb-10 md:mt-12">
			<h1 className="items-end gap-x-6 lg:flex">
				<span className="figure block text-[6.5rem] sm:text-[9rem] lg:text-[11rem] lg:leading-[0.78]">{formatPct(share, 0)}</span>{' '}
				<span className="sign mt-2 block max-w-xl text-3xl sm:text-4xl lg:mt-0 lg:text-[2.75rem]">
					dos comboios{serviceName && ` do serviço ${serviceName}`} chegaram a{NBSP}horas {when}.
				</span>
			</h1>
			<p className="mt-6 max-w-3xl text-lg sm:text-xl">
				{worst && lateShare(worst)! > 0 ? (
					<>
						A pior altura: partidas {ON_WEEKDAY[worst.weekday]} entre as {worst.hour}h e as {(worst.hour + 1) % 24}h.{' '}
						<strong className="font-semibold">{formatPct(lateShare(worst), 0)} chegaram com 5 minutos ou mais de atraso.</strong>
					</>
				) : (
					<>«A horas» é chegar ao destino com menos de 5 minutos de atraso.</>
				)}
			</p>
			<div className="mt-8">
				<DelayBar hist={totals.hist} className="h-6" />
				<div className="mt-3">
					<DelayLegend hist={totals.hist} />
				</div>
			</div>
			{days < 7 && <p className="mt-4 text-sm text-ink-2">Um período tão curto pode ser pouco representativo.</p>}
		</div>
	);
}

/** Says plainly when the period has holes. */
function Coverage({ filters }: { filters: Filters }) {
	const missing = filters.days.filter((d) => d.status === 'missing').length;
	const partial = filters.days.filter((d) => d.status === 'partial').length;
	if (!missing && !partial) return null;
	const parts = [
		missing && `${plural(missing, 'dia', 'dias')} sem dados`,
		partial && `${plural(partial, 'dia', 'dias')} com recolha incompleta`,
	].filter(Boolean);
	return (
		<p className="mb-6 text-sm text-ink-2">
			Neste período há {parts.join(' e ')}. Os dias sem dados não entram nas contas.
		</p>
	);
}

const signed = (n: number, text: string) => (n > 0 ? '+' : '−') + text;

function Kpis({ totals, previous, length }: { totals: Totals; previous: Totals | null; length: number }) {
	const prev = previous && previous.measured > 0 ? previous : null;
	const points = (now: number | null, old: number | null, upIsGood: boolean): Delta | null => {
		if (now === null || old === null) return null;
		const d = Math.round((now - old) * 1000) / 10;
		return d === 0 ? { text: 'sem alteração', better: null } : { text: `${signed(d, formatDecimal(Math.abs(d)))} p.p.`, better: d > 0 === upIsGood };
	};
	const minutes = (now: number | null, old: number | null): Delta | null => {
		if (now === null || old === null) return null;
		const d = Math.round((now - old) / 6) / 10;
		return d === 0 ? { text: 'sem alteração', better: null } : { text: `${signed(d, formatDecimal(Math.abs(d)))} min`, better: d < 0 };
	};
	const trips = prev && Math.round((totals.trips / prev.trips - 1) * 1000) / 10;
	return (
		<>
			<KpiRow>
				<Kpi
					label="Pontualidade"
					value={formatPct(punctuality(totals))}
					delta={prev && points(punctuality(totals), punctuality(prev), true)}
					hint="menos de 5 min de atraso"
				/>
				<Kpi label="Atraso médio" value={formatAvg(avgDelay(totals))} delta={prev && minutes(avgDelay(totals), avgDelay(prev))} hint="à chegada ao destino" />
				<Kpi
					label="Atraso mediano"
					value={formatAvg(medianDelay(totals))}
					delta={prev && minutes(medianDelay(totals), medianDelay(prev))}
					hint="metade chega com menos"
				/>
				<Kpi
					label="Suprimidos"
					value={formatPct(cancelledShare(totals))}
					delta={prev && points(cancelledShare(totals), cancelledShare(prev), false)}
					hint={plural(totals.cancelled, 'comboio', 'comboios')}
				/>
				<Kpi
					label="Comboios observados"
					value={formatInt(totals.trips)}
					delta={trips === null ? null : { text: trips === 0 ? 'sem alteração' : signed(trips, `${formatDecimal(Math.abs(trips))}%`), better: null }}
					hint={`${formatInt(totals.measured)} com atraso medido`}
					className="col-span-2 sm:col-span-1"
				/>
			</KpiRow>
			<p className="mt-3 text-sm text-ink-2">
				{prev
					? `Variação face ${length === 1 ? 'ao dia anterior' : `aos ${length} dias anteriores`}.`
					: 'Sem comparação: o arquivo não cobre por completo o período anterior.'}
			</p>
		</>
	);
}

function When({
	filters,
	byDay,
	totals,
	cells,
	stale,
}: {
	filters: Filters;
	byDay: ReadonlyMap<string, Totals>;
	totals: Totals;
	cells: HourCell[];
	stale: boolean;
}) {
	const { days } = filters;
	const weekly = days.length > MAX_DAILY_BARS;
	const buckets = useMemo(() => timeline(days, byDay, weekly), [days, byDay, weekly]);
	const weekdays = useMemo(() => {
		const out = Array.from({ length: 7 }, (_, i) => ({ i, measured: 0, onTime: 0 }));
		for (const [date, t] of byDay) {
			const w = out[weekday(date)]!;
			w.measured += t.measured;
			w.onTime += t.onTime;
		}
		return out;
	}, [byDay]);
	const worst = worstBy(weekdays);
	const best = bestBy(weekdays);
	const worstDay = worstBy([...byDay].map(([date, t]) => ({ date, measured: t.measured, onTime: t.onTime })));
	return (
		<Section
			id="quando"
			title="Quando"
			finding={
				// one Friday says nothing about Fridays
				days.length < 14 ? (
					worstDay && days.length > 1 && (
						<p>
							O pior dia foi {formatDateLong(worstDay.date)}: atrasaram-se{' '}
							<strong className="text-ink">{formatPct(lateShare(worstDay))}</strong> dos comboios.
						</p>
					)
				) : worst && best && worst !== best ? (
					<p>
						O pior dia da semana: {ON_WEEKDAY[worst.i]} atrasam-se <strong className="text-ink">{formatPct(lateShare(worst))}</strong> dos comboios. O
						melhor: {ON_WEEKDAY[best.i]}, com <strong className="text-ink">{formatPct(lateShare(best))}</strong>.
					</p>
				) : null
			}
		>
			<Trend buckets={buckets} average={lateShare(totals)} weekly={weekly} />
			<Stale when={stale}>
				<HourGrid cells={cells} />
			</Stale>
			<Calendar days={days} byDay={byDay} />
		</Section>
	);
}

const Wider = ({ wider, scope }: { wider: boolean; scope: string }) =>
	wider ? <strong className="font-semibold text-ink">Contado {scope}.</strong> : <>Contado {scope}.</>;

const FAILED = 'Não foi possível carregar esta lista.';

function Where({ meta, overview, filters }: { meta: MetaFile; overview: OverviewFile; filters: Filters }) {
	const [ref, seen] = useSeen<HTMLDivElement>();
	const r = useWorstStations(filters, meta, overview, seen);
	const first = r.items[0];
	return (
		<Section
			id="onde"
			title="Onde"
			finding={
				<>
					{first && (
						<p>
							A estação com maior atraso médio é <strong className="text-ink">{first.name}</strong>: {formatPct(lateShare(first))} das paragens
							são feitas com 5 min ou mais de atraso.
						</p>
					)}
					<p className="mt-3">
						<Link to="/estacoes" className="link font-semibold text-ink">
							Todas as estações
						</Link>
					</p>
				</>
			}
		>
			<div ref={ref}>
				<RankList
					title="Estações com maior atraso médio"
					note={<Wider {...r} />}
					items={r.items.map((s) => ({
						key: s.code,
						title: <StationLink code={s.code} name={s.name} />,
						detail: plural(s.measured, 'paragem medida', 'paragens medidas'),
						delay: s.avgDelay ?? 0,
						value: formatAvg(s.avgDelay),
						valueDetail: `${formatPct(lateShare(s))} atrasadas`,
					}))}
					empty={r.status === 'error' ? FAILED : r.status === 'loading' ? 'A carregar…' : 'Ainda não há estações com medições suficientes.'}
				/>
			</div>
		</Section>
	);
}

function Which({ meta, overview, filters, daily }: { meta: MetaFile; overview: OverviewFile; filters: Filters; daily: DailyFile }) {
	const [ref, seen] = useSeen<HTMLDivElement>();
	const trains = useWorstTrains(filters, meta, overview, seen);
	const runs = useWorstRuns(filters, overview, seen);
	const { from, to } = filters.slice;
	// always every service, so that the chosen one can be compared
	const services = useMemo(
		() => rankServices(meta.services, groupDaily(daily.rows.filter((r) => inSlice(r, { from, to, service: null })), (r) => r.service)),
		[meta, daily, from, to],
	);
	const worst = services[0];
	return (
		<Section
			id="comboios"
			title="Que comboios"
			finding={
				<>
					{worst && services.length > 1 && (
						<p>
							O serviço menos pontual é <strong className="text-ink">{worst.name}</strong>: só {formatPct(punctuality(worst.totals))} chegam a
							horas.
						</p>
					)}
					<p className="mt-3">
						<Link to="/comboios" className="link font-semibold text-ink">
							Procurar um comboio
						</Link>
					</p>
				</>
			}
		>
			<Services list={services} selected={filters.slice.service} />
			<div ref={ref} className="grid gap-x-10 gap-y-12 xl:grid-cols-2">
				<Stale when={trains.status === 'loading' && trains.items.length > 0}>
					<RankList
						title="Comboios com maior atraso médio"
						note={<Wider {...trains} />}
						items={trains.items.map((t) => ({
							key: t.trainNumber,
							title: (
								<>
									<TrainLink n={t.trainNumber} /> <span className="text-ink-2">{t.serviceName}</span>
								</>
							),
							detail: <RouteName from={t.originName} to={t.destinationName} />,
							delay: t.avgDelay,
							value: formatAvg(t.avgDelay),
							valueDetail: `${formatPct(punctuality(t), 0)} a horas`,
						}))}
						empty={
							trains.status === 'error' ? FAILED : trains.status === 'loading' ? 'A carregar…' : 'Nenhum comboio tem ainda medições suficientes.'
						}
					/>
				</Stale>
				<Stale when={runs.status === 'loading' && runs.items.length > 0}>
					<RankList
						single
						title="Maiores atrasos numa só viagem"
						note={<Wider {...runs} />}
						items={runs.items.map((t) => ({
							key: `${t.date}-${t.trainNumber}`,
							title: (
								<>
									<TrainLink n={t.trainNumber} /> <span className="text-ink-2">{t.serviceName}</span>
								</>
							),
							detail: <RouteName from={t.originName} to={t.destinationName} />,
							delay: t.delay,
							value: formatDelay(t.delay),
							valueDetail: <DayLink date={t.date}>{formatDayMonth(t.date)}</DayLink>,
						}))}
						empty={runs.status === 'error' ? FAILED : runs.status === 'loading' ? 'A carregar…' : 'Nenhuma viagem atrasada para mostrar.'}
					/>
				</Stale>
			</div>
		</Section>
	);
}

function HowLong({ totals }: { totals: Totals }) {
	return (
		<Section
			id="quanto"
			title="Quanto tempo"
			finding={
				totals.maxDelay !== null && totals.maxDelay >= 60 ? (
					<p>
						O maior atraso do período foi de <strong className="text-ink">{formatDelay(totals.maxDelay).slice(1)}</strong>.
					</p>
				) : undefined
			}
		>
			{totals.measured > 0 ? <Chances hist={totals.hist} measured={totals.measured} /> : <Notice>Sem chegadas medidas neste período.</Notice>}
		</Section>
	);
}
