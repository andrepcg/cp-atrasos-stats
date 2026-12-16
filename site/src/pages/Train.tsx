import { useMemo, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { addDays, MIN_SAMPLE, type MetaFile, type TrainFile } from '@cp/shared';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { RunResult } from '../components/delay.tsx';
import { Kpi, KpiRow } from '../components/Kpi.tsx';
import { DayLink } from '../components/links.tsx';
import { Chances } from '../components/overview/Chances.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Line, Section } from '../components/Section.tsx';
import { Loading, LoadError, Notice, Stale } from '../components/states.tsx';
import { Answer, Breakdown } from '../components/train/Answer.tsx';
import { Board } from '../components/train/Board.tsx';
import { RouteDelay } from '../components/train/RouteDelay.tsx';
import { RunCalendar } from '../components/train/RunCalendar.tsx';
import { byWeekday, mostMeasured, tally, worstLeg } from '../components/train/runs.ts';
import { Weekdays } from '../components/train/Weekdays.tsx';
import { useMeta, useTrain } from '../lib/data.ts';
import { formatAvg, formatDate, formatDateLong, formatDelay, formatPct, ON_WEEKDAY, plural } from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { bestBy, cancelledShare, lateShare, punctuality, worstBy } from '../lib/stats.ts';

type Run = TrainFile['runs'][number];
/** A train unseen for longer than this is pointed out. */
const GONE_DAYS = 14;
/** Above this share, suppressed trains belong in the answer. */
const MANY_CANCELLED = 0.05;

export function Component() {
	const { n = '' } = useParams();
	const number = /^[1-9]\d{0,6}$/.test(n) ? Number(n) : null;
	const meta = useMeta();
	const train = useTrain(number);
	const t = train.data;
	usePageTitle(`Comboio ${n}${t && !train.stale ? `, de ${t.info.originName} para ${t.info.destinationName}` : ''}`);
	const empty = meta.status === 'missing' || meta.data?.firstDate === null;

	const page = (title: ReactNode, children: ReactNode) => (
		<div className="page">
			<PageHeader
				title={title}
				eyebrow={
					<Link to="/comboios" className="link">
						Todos os comboios
					</Link>
				}
			/>
			{children}
		</div>
	);
	if (number === null)
		return page(
			'Número de comboio inválido',
			<Notice>O número de um comboio só tem algarismos, por exemplo 523. Vem no bilhete e nos painéis das estações.</Notice>,
		);
	const title = `Comboio ${n}`;
	if (empty) return page(title, <Notice title="A recolha começou">Os primeiros números aparecem aqui quando terminar o primeiro dia completo.</Notice>);
	if (train.status === 'missing')
		return page(
			title,
			<Notice title="Este comboio não está no arquivo">
				{meta.data?.firstDate && <>Desde {formatDate(meta.data.firstDate)}, não houve nenhuma viagem registada com este número. </>}
				Confirme o número ou{' '}
				<Link to="/comboios" className="link text-ink">
					procure pela origem ou pelo destino
				</Link>
				.
			</Notice>,
		);
	if (train.status === 'error' || meta.status === 'error') return page(title, <LoadError />);
	if (!t || !meta.data) return page(title, <Loading className="h-[80vh]" />);
	return page(
		<>
			Comboio {n} {!train.stale && <span className="block text-2xl text-ink-2 md:inline md:text-4xl">{t.info.serviceName}</span>}
		</>,
		<Stale when={train.stale}>
			<Profile key={t.info.trainNumber} train={t} meta={meta.data} />
		</Stale>,
	);
}

function Profile({ train, meta }: { train: TrainFile; meta: MetaFile }) {
	const { info, runs, hist, stops } = train;
	const enough = info.measured >= MIN_SAMPLE;
	const first = runs.at(-1)!.date;
	const counts = useMemo(() => tally(runs), [runs]);
	const weekdays = useMemo(() => byWeekday(runs), [runs]);
	const days = useMemo(() => meta.days.filter((d) => d.date >= first), [meta, first]);
	const worst = useMemo(() => runs.reduce<Run | null>((w, r) => (r.delay !== null && (!w || r.delay > w.delay!) ? r : w), null), [runs]);
	const leg = useMemo(() => worstLeg(stops), [stops]);
	const gone = meta.lastDate !== null && info.lastDate < addDays(meta.lastDate, -GONE_DAYS);

	return (
		<>
			<Board info={info} />
			{gone && (
				<p className="mt-3 text-sm font-medium">
					Este comboio não aparece nos registos desde {formatDate(info.lastDate)}. O horário é o dessa altura.
				</p>
			)}
			{enough ? (
				<Answer share={punctuality(info)!} hist={hist} sentence={mostMeasured(info) ? 'das viagens chegaram ao destino a\u00a0horas.' : 'das chegadas medidas foram a\u00a0horas.'}>
					<p>
						{info.medianDelay! < 60 ? 'Metade das vezes chega à tabela ou quase' : `Metade das vezes chega com mais de ${formatAvg(info.medianDelay)} de atraso`}
						; num dia mau, 1 em cada 10, com <strong className="font-semibold">mais de {formatAvg(Math.max(0, info.p90Delay!))}</strong>.
					</p>
					{cancelledShare(info)! >= MANY_CANCELLED && (
						<p>
							<strong className="font-semibold">Foi suprimido {plural(info.cancelled, 'vez', 'vezes')}</strong> em {plural(info.trips, 'viagem', 'viagens')}.
						</p>
					)}
					<p className="text-base text-ink-2">
						Contado em {plural(info.measured, 'viagem medida', 'viagens medidas')}, desde {formatDate(first)}. «A horas» é chegar com menos de 5
						minutos de atraso.
					</p>
				</Answer>
			) : (
				<FewRuns train={train} first={first} />
			)}
			{enough && (
				<KpiRow>
					<Kpi label="Atraso mediano" value={formatAvg(info.medianDelay)} hint="metade das vezes chega com menos" />
					<Kpi label="Atraso médio" value={formatAvg(info.avgDelay)} hint="à chegada ao destino" />
					<Kpi label="Num dia mau" value={formatAvg(info.p90Delay)} hint="1 em cada 10 viagens chega com mais" />
					<Kpi label="Maior atraso" value={formatDelay(info.maxDelay)} hint={worst && <DayLink date={worst.date} />} />
					<Kpi
						label="Suprimido"
						value={formatPct(cancelledShare(info))}
						hint={`${plural(info.cancelled, 'viagem', 'viagens')} em ${info.trips}`}
						className="col-span-2 sm:col-span-1"
					/>
				</KpiRow>
			)}
			<Breakdown counts={counts} one="viagem" many="viagens" feminine />

			<Line>
				{stops.length > 1 && (
					<Section
						id="onde"
						title="Onde"
						finding={
							!enough ? undefined : leg ? (
								<p>
									Onde perde mais tempo: entre {leg.from.name} e <strong className="text-ink">{leg.to.name}</strong>. O atraso habitual sobe de{' '}
									{formatAvg(leg.from.medianDelay)} para <strong className="text-ink">{formatAvg(leg.to.medianDelay)}</strong>.
								</p>
							) : (
								<Gradual stops={stops} />
							)
						}
					>
						<RouteDelay stops={stops} leg={leg} />
					</Section>
				)}
				<Section id="quando" title="Quando" finding={<When runs={runs} weekdays={weekdays} worst={worst} />}>
					<RunCalendar days={days} runs={runs} />
					{enough && <Weekdays list={weekdays} medians={train.weekdays} />}
				</Section>
				{enough && (
					<Section id="quanto" title="Quanto tempo" finding={<HowLong train={train} />}>
						<Chances hist={hist} measured={info.measured} title="Quantas viagens se atrasam pelo menos…" />
					</Section>
				)}
				<Section
					id="viagens"
					title="Todas as viagens"
					finding={<p>Uma linha por dia, da mais recente para a mais antiga. A data abre a página desse dia, com todos os comboios.</p>}
				>
					<DataTable caption={`Todas as viagens do comboio ${info.trainNumber}`} columns={COLUMNS} rows={runs} rowKey={(r) => r.date} sort="-dia" page={30} />
				</Section>
			</Line>
		</>
	);
}

/** No single stretch stands out: compares both ends of the route. */
function Gradual({ stops }: { stops: TrainFile['stops'] }) {
	const known = stops.filter((s) => s.measured >= MIN_SAMPLE && s.medianDelay !== null);
	const a = known[0]?.medianDelay ?? null;
	const b = known.at(-1)?.medianDelay ?? null;
	if (a === null || b === null) return null;
	if (b - a >= 60)
		return (
			<p>
				Perde tempo aos poucos, sem um troço que se destaque: o atraso habitual é de {formatAvg(a)} à partida e de{' '}
				<strong className="text-ink">{formatAvg(b)}</strong> à chegada.
			</p>
		);
	if (a - b >= 60)
		return (
			<p>
				Recupera tempo pelo caminho: o atraso habitual é de {formatAvg(a)} à partida e de <strong className="text-ink">{formatAvg(b)}</strong> à chegada.
			</p>
		);
	return <p>O atraso habitual quase não muda ao longo do percurso.</p>;
}

/** Too few arrivals for a share: says the counts and nothing more. */
function FewRuns({ train, first }: { train: TrainFile; first: string }) {
	const { measured, onTime } = train.info;
	return (
		<div className="my-10 max-w-3xl">
			<p className="sign text-3xl sm:text-4xl">
				{measured === 0
					? 'Ainda não há nenhuma chegada medida deste comboio.'
					: measured === 1
						? `A única chegada medida foi ${onTime ? 'a horas' : 'com atraso'}.`
						: `${onTime === 0 ? 'Nenhuma' : onTime} das ${measured} chegadas medidas ${onTime > 1 ? 'foram' : 'foi'} a horas.`}
			</p>
			<p className="mt-4 text-lg text-ink-2">
				É pouco para tirar conclusões. A pontualidade e os atrasos habituais aparecem a partir de {MIN_SAMPLE} chegadas medidas. Há registos deste comboio
				desde {formatDate(first)}.
			</p>
		</div>
	);
}

function When({ runs, weekdays, worst }: { runs: Run[]; weekdays: ReturnType<typeof byWeekday>; worst: Run | null }) {
	const recent = runs.filter((r) => r.delay !== null).slice(0, MIN_SAMPLE);
	const good = recent.filter((r) => r.delay! < 300).length;
	const bad = worstBy(weekdays);
	const best = bestBy(weekdays);
	return (
		<div className="space-y-3">
			{bad && best && lateShare(bad)! > lateShare(best)! && (
				<p>
					O pior dia da semana: {ON_WEEKDAY[bad.day]} atrasa-se em <strong className="text-ink">{formatPct(lateShare(bad), 0)}</strong> das viagens. O
					melhor: {ON_WEEKDAY[best.day]}, com <strong className="text-ink">{formatPct(lateShare(best), 0)}</strong>.
				</p>
			)}
			{recent.length === MIN_SAMPLE && (
				<p>
					Nas últimas {MIN_SAMPLE} viagens medidas, chegou{' '}
					<strong className="text-ink">
						{good === 0 ? 'sempre atrasado' : good === MIN_SAMPLE ? 'sempre a horas' : `a horas ${plural(good, 'vez', 'vezes')}`}
					</strong>
					.
				</p>
			)}
			{worst && worst.delay! >= 300 && (
				<p>
					O pior dia foi <DayLink date={worst.date}>{formatDateLong(worst.date).replace(/ de \d{4}$/, '')}</DayLink>:{' '}
					<strong className="text-ink">{formatDelay(worst.delay)}</strong>.
				</p>
			)}
		</div>
	);
}

function HowLong({ train }: { train: TrainFile }) {
	const late = train.info.measured - train.info.onTime;
	const hour = train.hist.length ? train.runs.filter((r) => r.delay !== null && r.delay >= 3600).length : 0;
	if (!late) return <p>Nunca chegou com 5 minutos ou mais de atraso.</p>;
	return (
		<p>
			Chegou {plural(late, 'vez', 'vezes')} com 5 minutos ou mais de atraso
			{hour > 0 && (
				<>
					{' '}
					e, dessas, <strong className="text-ink">{plural(hour, 'vez', 'vezes')}</strong> com 1 hora ou mais
				</>
			)}
			.
		</p>
	);
}

const weekdayName = (d: string) => formatDateLong(d).split(',')[0]!;
const COLUMNS: Column<Run>[] = [
	{
		key: 'dia',
		label: 'Dia',
		first: 'desc',
		order: ['mais antigo primeiro', 'mais recente primeiro'],
		sort: (r) => Date.parse(r.date),
		cell: (r) => (
			<>
				<DayLink date={r.date} />
				<span className="block text-sm text-ink-2 sm:hidden">{weekdayName(r.date)}</span>
			</>
		),
	},
	{ key: 'semana', label: 'Dia da semana', from: 'sm', cell: (r) => weekdayName(r.date) },
	{
		key: 'atraso',
		label: 'Atraso à chegada',
		first: 'desc',
		sort: (r) => r.delay,
		cell: (r) => <RunResult {...r} />,
	},
	{
		key: 'maximo',
		label: 'Máximo na viagem',
		title: 'Maior atraso durante a viagem',
		from: 'sm',
		align: 'right',
		first: 'desc',
		sort: (r) => r.maxDelay,
		cell: (r) => (r.status === 'CANCELLED' ? '' : formatDelay(r.maxDelay)),
		className: 'whitespace-nowrap',
	},
];
