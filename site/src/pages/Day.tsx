import { useMemo, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { emptyHist, histBin, isDate, MIN_SAMPLE, ON_TIME_LIMIT_S, weekday, type DayFile, type MetaFile } from '@cp/shared';
import { DayNav } from '../components/day/DayNav.tsx';
import { DayTrains } from '../components/day/DayTrains.tsx';
import { gaps, networkSlots, type Sample } from '../components/day/coverage.ts';
import { Network } from '../components/day/Network.tsx';
import { Kpi, KpiRow } from '../components/Kpi.tsx';
import { RouteName, TrainLink } from '../components/links.tsx';
import { rankServices, Services } from '../components/overview/Services.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RankList } from '../components/RankList.tsx';
import { Line, Section } from '../components/Section.tsx';
import { Loading, LoadError, Notice, Stale } from '../components/states.tsx';
import { Answer, Breakdown } from '../components/train/Answer.tsx';
import { mostMeasured, tally } from '../components/train/runs.ts';
import { useDaily, useDay, useMeta } from '../lib/data.ts';
import {
	capitalize,
	formatAvg,
	formatClock,
	formatDate,
	formatDateLong,
	formatDelay,
	formatDuration,
	formatInt,
	formatPct,
	plural,
} from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { cancelledShare, punctuality, sumDaily, type Totals } from '../lib/stats.ts';

const WORST = 10;
/** Above this share of suppressed trains, punctuality alone would hide what happened. */
const MANY_CANCELLED = 0.05;
const OTHER_WEEKDAYS = [
	'nas outras segundas-feiras',
	'nas outras terças-feiras',
	'nas outras quartas-feiras',
	'nas outras quintas-feiras',
	'nas outras sextas-feiras',
	'nos outros sábados',
	'nos outros domingos',
];
/** "às 18:25", "à 01:05" */
const atClock = (ts: string) => {
	const c = formatClock(ts);
	return `${c.startsWith('01') ? 'à' : 'às'} ${c}`;
};
const iso = (ms: number) => new Date(ms).toISOString();

export function Component() {
	const { data: param = '' } = useParams();
	const date = isDate(param) ? param : null;
	const meta = useMeta();
	const known = date !== null && meta.data ? meta.data.days.some((d) => d.date === date) : false;
	const day = useDay(known ? date : null);
	usePageTitle(date ? formatDate(date) : 'Data inválida');
	const empty = meta.status === 'missing' || meta.data?.firstDate === null;

	const page = (children: ReactNode) => (
		<div className="page">
			<PageHeader title={date ? capitalize(formatDateLong(date)) : 'Data inválida'} />
			{meta.data?.firstDate && <DayNav date={date} meta={meta.data} />}
			{children}
		</div>
	);
	if (empty) return page(<Notice title="A recolha começou">Os primeiros números aparecem aqui quando terminar o primeiro dia completo.</Notice>);
	if (meta.status === 'error') return page(<LoadError />);
	if (!meta.data) return page(<Loading className="h-[80vh]" />);
	const range = `O arquivo vai de ${formatDate(meta.data.firstDate!)} a ${formatDate(meta.data.lastDate!)}.`;
	if (!date) return page(<Notice>O endereço não tem uma data que exista. {range}</Notice>);
	if (!known)
		return page(
			<Notice title={date > meta.data.lastDate! ? 'Este dia ainda não está no arquivo' : 'Este dia é anterior ao arquivo'}>
				{range}
				{date > meta.data.lastDate! && ' Cada dia é acrescentado na madrugada seguinte.'}
			</Notice>,
		);
	if (day.status === 'error' || day.status === 'missing') return page(<LoadError />);
	if (!day.data) return page(<Loading className="h-[80vh]" />);
	return page(
		<Stale when={day.stale}>
			<Profile day={day.data} meta={meta.data} />
		</Stale>,
	);
}

function Profile({ day, meta }: { day: DayFile; meta: MetaFile }) {
	const { all, trips, coverage, date } = day;
	const slots = useMemo(() => networkSlots(date, day.network), [date, day.network]);
	const counts = useMemo(() => tally(trips), [trips]);
	const services = useMemo(() => {
		const by = new Map<string, Totals>();
		for (const t of trips) {
			let s = by.get(t.serviceCode);
			if (!s) by.set(t.serviceCode, (s = { ...sumDaily([]), hist: emptyHist() }));
			s.trips++;
			if (t.status === 'CANCELLED') s.cancelled++;
			if (t.delay === null) continue;
			s.measured++;
			if (t.delay < ON_TIME_LIMIT_S) s.onTime++;
			s.sumDelay += t.delay;
			s.hist[histBin(t.delay)]!++;
		}
		return rankServices(meta.services, by);
	}, [trips, meta]);
	const worst = useMemo(
		() =>
			trips
				.filter((t) => t.delay !== null && t.delay >= ON_TIME_LIMIT_S)
				.sort((a, b) => b.delay! - a.delay!)
				.slice(0, WORST),
		[trips],
	);
	/** with less, the worst moment may well be one nobody saw */
	const seen = slots.filter((s) => s.sample).length >= slots.length / 2;
	const peak = slots.reduce<Sample | null>((p, s) => (s.sample && s.sample.delayed5 > (p?.delayed5 ?? 0) ? s.sample : p), null);

	if (coverage.status === 'missing' && trips.length === 0)
		return (
			<Notice title="Não há dados deste dia">
				A recolha não funcionou. Isto não quer dizer que os comboios tenham circulado a horas: não se sabe. Este dia não entra em nenhuma conta do
				site.
			</Notice>
		);
	const share = punctuality(all);
	const cancelled = cancelledShare(all) ?? 0;
	const first = worst[0];
	const least = services[0];
	return (
		<>
			{coverage.status !== 'ok' && <Coverage slots={slots} minutes={coverage.minutes} />}
			{share !== null && all.measured >= MIN_SAMPLE ? (
				<Answer share={share} hist={all.hist} sentence={mostMeasured(all) ? 'dos comboios chegaram ao destino a\u00a0horas.' : 'das chegadas medidas foram a\u00a0horas.'}>
					{cancelled >= MANY_CANCELLED && (
						<p>
							<strong className="font-semibold">Foram suprimidos {formatPct(cancelled, 0)} dos comboios do dia</strong>: {formatInt(all.cancelled)} em{' '}
							{formatInt(all.trips)}.
						</p>
					)}
					<Comparison date={date} share={share} disrupted={cancelled >= MANY_CANCELLED} />
				</Answer>
			) : (
				<p className="sign my-10 max-w-3xl text-3xl sm:text-4xl">
					{all.measured === 0
						? 'Nenhum comboio teve a chegada medida neste dia.'
						: `Só ${plural(all.measured, 'comboio teve', 'comboios tiveram')} a chegada medida neste dia: é pouco para uma percentagem.`}
				</p>
			)}
			<KpiRow>
				<Kpi label="Atraso mediano" value={formatAvg(all.medianDelay)} hint="metade chega com menos" />
				<Kpi label="Atraso médio" value={formatAvg(all.avgDelay)} hint="à chegada ao destino" />
				<Kpi
					label="Maior atraso"
					value={formatDelay(all.maxDelay)}
					hint={
						first && (
							<>
								<TrainLink n={first.trainNumber} /> {first.serviceName}
							</>
						)
					}
				/>
				<Kpi label="Suprimidos" value={formatPct(cancelledShare(all))} hint={plural(all.cancelled, 'comboio', 'comboios')} />
				<Kpi
					label="Comboios"
					value={formatInt(all.trips)}
					hint={`${formatInt(all.measured)} com atraso medido`}
					className="col-span-2 sm:col-span-1"
				/>
			</KpiRow>
			<Breakdown counts={counts} one="comboio" many="comboios" />

			<Line>
				{day.network.length > 0 && (
					<Section
						id="hora"
						title="Ao longo do dia"
						finding={
							!seen ? (
								<p>Faltaram os dados em direto durante a maior parte do dia, por isso não sabemos qual foi o pior momento.</p>
							) : peak ? (
								<p>
									O pior momento foi {atClock(peak.ts)}: <strong className="text-ink">{formatInt(peak.delayed5)}</strong>{' '}
									{peak.delayed5 === 1 ? 'comboio atrasado' : 'comboios atrasados'} ao mesmo tempo, em {formatInt(peak.running)} em circulação.
								</p>
							) : (
								<p>Em nenhum momento houve comboios em circulação com 5 minutos ou mais de atraso.</p>
							)
						}
					>
						<Network slots={slots} all={all} />
					</Section>
				)}
				<Section
					id="piores"
					title="Os piores"
					finding={
						<>
							{first && (
								<p>
									O maior atraso foi do comboio <TrainLink n={first.trainNumber} />: chegou a {first.destinationName}{' '}
									<strong className="text-ink">{formatDelay(first.delay).slice(1)}</strong> depois da hora.
								</p>
							)}
							{least && services.length > 1 && least.totals.measured >= MIN_SAMPLE && (
								<p className="mt-3">
									O serviço menos pontual: <strong className="text-ink">{least.name}</strong>, com {formatPct(punctuality(least.totals))} a horas.
								</p>
							)}
						</>
					}
				>
					<RankList
						single
						title="Comboios mais atrasados"
						note="Atraso à chegada ao destino."
						items={worst.map((t) => ({
							key: t.trainNumber,
							title: (
								<>
									<TrainLink n={t.trainNumber} /> <span className="text-ink-2">{t.serviceName}</span>
								</>
							),
							detail: <RouteName from={t.originName} to={t.destinationName} />,
							delay: t.delay!,
							value: formatDelay(t.delay),
							valueDetail: t.departure && `partida ${t.departure}`,
						}))}
						empty="Nenhum comboio chegou com 5 minutos ou mais de atraso."
					/>
					<Services list={services} selected={null} />
				</Section>
				<Section
					id="comboios"
					title="Todos os comboios"
					finding={<p>Pela hora de partida prevista, das 4h às 4h do dia seguinte. O número abre a página do comboio.</p>}
				>
					<DayTrains trips={trips} services={meta.services} />
				</Section>
			</Line>
		</>
	);
}

/** How this day compares with the same weekday in the rest of the archive. Absent until daily.json arrives. */
function Comparison({ date, share, disrupted }: { date: string; share: number; disrupted: boolean }) {
	const daily = useDaily();
	const other = useMemo(() => {
		const rows = (daily.data?.rows ?? []).filter((r) => r.date !== date && weekday(r.date) === weekday(date));
		return new Set(rows.map((r) => r.date)).size >= 3 ? punctuality(sumDaily(rows)) : null;
	}, [daily.data, date]);
	if (other === null) return <p className="text-ink-2">«A horas» é chegar com menos de 5 minutos de atraso.</p>;
	const d = share - other;
	// with many trains suppressed, good punctuality does not make a good day
	if (disrupted)
		return (
			<p>
				Dos que circularam e foram medidos, {formatPct(share, 0)} chegaram a horas; {OTHER_WEEKDAYS[weekday(date)]}, {formatPct(other, 0)}.
			</p>
		);
	return (
		<p>
			{Math.abs(d) < 0.01 ? 'Um dia igual ao habitual' : d > 0 ? 'Um dia melhor do que o habitual' : 'Um dia pior do que o habitual'}:{' '}
			{OTHER_WEEKDAYS[weekday(date)]}, chegaram a horas {formatPct(other, Math.abs(d) < 0.02 ? 1 : 0)}.
		</p>
	);
}

/** Names the hours without data. */
function Coverage({ slots, minutes }: { slots: ReturnType<typeof networkSlots>; minutes: number }) {
	const holes = gaps(slots);
	const shown = [...holes].sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 3).sort((a, b) => a.from - b.from);
	const text = shown.map((g) => `das ${formatClock(iso(g.from))} às ${formatClock(iso(g.to))}`);
	return (
		<Notice title="Recolha incompleta">
			{minutes === 0 || !shown.length ? (
				<>Neste dia faltam registos. </>
			) : (
				<>
					Não há registos {text.length > 1 ? `${text.slice(0, -1).join(', ')} e ${text.at(-1)}` : text[0]}
					{holes.length > shown.length && ', além de outras falhas mais curtas'}. Ao todo, a recolha funcionou durante {formatDuration(minutes * 60)}.{' '}
				</>
			)}
			Os comboios desse período podem faltar ou ter o atraso incompleto.
		</Notice>
	);
}
