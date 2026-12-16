import { useMemo, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { MIN_SAMPLE, SERVICE_DAY_START_HOUR, type MetaFile, type StationFile } from '@cp/shared';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { Kpi, KpiRow } from '../components/Kpi.tsx';
import { DayLink, RouteName, TrainLink } from '../components/links.tsx';
import { Chances } from '../components/overview/Chances.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Line, Section } from '../components/Section.tsx';
import { Loading, LoadError, Notice, Stale } from '../components/states.tsx';
import { stationDays, stationHistory, type Unit } from '../components/stations/history.ts';
import { ShareChart, type Share } from '../components/stations/ShareChart.tsx';
import { perDay } from '../components/stations/traffic.ts';
import { Weekdays } from '../components/stations/Weekdays.tsx';
import { Answer } from '../components/train/Answer.tsx';
import { useMeta, useStation, useStations } from '../lib/data.ts';
import {
	capitalize,
	formatAvg,
	formatDate,
	formatDateLong,
	formatDateShort,
	formatDelay,
	formatHour,
	formatInt,
	formatMonth,
	formatPct,
	ON_WEEKDAY,
	plural,
} from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { avgDelay, bestBy, cancelledShare, lateShare, punctuality, worstBy, worstHour, type Bucket } from '../lib/stats.ts';

/** Enough stops in one hour of the day to call it the worst. */
const MIN_HOUR_SAMPLE = 30;
/** Same rule as the file names written by the pipeline. */
const isCode = (c: string) => /^[A-Za-z0-9-]{1,32}$/.test(c) && c.toLowerCase() !== 'index';
const between = (h: number) => `entre as ${h}h e as ${(h + 1) % 24}h`;

export function Component() {
	const { code = '' } = useParams();
	const valid = isCode(code);
	const meta = useMeta();
	const station = useStation(valid ? code : null);
	const s = station.data;
	usePageTitle(s && !station.stale ? `Estação ${s.info.name}` : 'Estação');
	const empty = meta.status === 'missing' || meta.data?.firstDate === null;

	const page = (title: ReactNode, children: ReactNode) => (
		<div className="page">
			<PageHeader
				title={title}
				eyebrow={
					<Link to="/estacoes" className="link">
						Todas as estações
					</Link>
				}
			/>
			{children}
		</div>
	);
	if (empty) return page('Estação', <Notice title="A recolha começou">Os primeiros números aparecem aqui quando terminar o primeiro dia completo.</Notice>);
	if (!valid || station.status === 'missing')
		return page(
			'Estação desconhecida',
			<Notice title="Esta estação não está no arquivo">
				{valid && (
					<>
						Não há registo de comboios numa estação com o código «{code}»
						{meta.data?.firstDate && ` desde ${formatDate(meta.data.firstDate)}`}.{' '}
					</>
				)}
				<Link to="/estacoes" className="link text-ink">
					Procure a estação pelo nome
				</Link>
				.
			</Notice>,
		);
	if (station.status === 'error' || meta.status === 'error') return page('Estação', <LoadError />);
	if (!s || !meta.data) return page('Estação', <Loading className="h-[80vh]" />);
	return page(
		s.info.name,
		<Stale when={station.stale}>
			<Profile key={s.info.code} station={s} meta={meta.data} />
		</Stale>,
	);
}

function Profile({ station, meta }: { station: StationFile; meta: MetaFile }) {
	const { info, hist, hours, weekdays, trains } = station;
	const enough = info.measured >= MIN_SAMPLE;
	const average = enough ? lateShare(info) : null;
	const observed = meta.days.filter((d) => d.status !== 'missing').length;
	const by = useMemo(() => stationDays(station.days), [station]);
	const history = useMemo(() => stationHistory(meta.days, by), [meta, by]);
	const worst = useMemo(
		() => worstHour(hours.map((h, hour) => ({ ...h, hour, weekday: 0, sumDelay: 0 })), MIN_HOUR_SAMPLE),
		[hours],
	);
	const unmeasured = info.trips - info.cancelled - info.measured;

	return (
		<>
			{enough ? (
				<Answer
					share={punctuality(info)!}
					hist={hist}
					sentence={`dos comboios param aqui a horas, desde ${formatDate(meta.firstDate!)}.`}
				>
					{worst && lateShare(worst)! > 0 && (
						<p>
							A pior hora: {between(worst.hour)}.{' '}
							<strong className="font-semibold">{formatPct(lateShare(worst), 0)} param com 5 minutos ou mais de atraso.</strong>
						</p>
					)}
					<Rank code={info.code} />
				</Answer>
			) : (
				<div className="my-10 max-w-3xl">
					<p className="sign text-3xl sm:text-4xl">
						{info.measured === 0
							? 'Ainda não há nenhuma paragem medida nesta estação.'
							: `Ainda só há ${plural(info.measured, 'paragem medida', 'paragens medidas')} nesta estação.`}
					</p>
					<p className="mt-4 text-lg text-ink-2">
						É pouco para tirar conclusões. A pontualidade aparece a partir de {MIN_SAMPLE} medições.
						{info.maxDelay !== null && ` O maior atraso registado até agora: ${formatDelay(info.maxDelay)}.`}
					</p>
				</div>
			)}
			{enough && (
				<KpiRow>
					<Kpi label="Atraso médio" value={formatAvg(info.avgDelay)} hint="à chegada a esta estação" />
					<Kpi label="Atraso mediano" value={formatAvg(info.medianDelay)} hint="metade chega com menos" />
					<Kpi label="Maior atraso" value={formatDelay(info.maxDelay)} hint={`1 em cada 10 passa de ${formatAvg(info.p90Delay)}`} />
					<Kpi label="Suprimidos" value={formatPct(cancelledShare(info))} hint={plural(info.cancelled, 'comboio', 'comboios')} />
					<Kpi label="Paragens previstas" value={formatInt(info.trips)} hint={perDay(info.trips, observed)} className="col-span-2 sm:col-span-1" />
				</KpiRow>
			)}
			<p className="mt-3 max-w-3xl text-sm text-ink-2">
				{enough ? '' : `${plural(info.trips, 'paragem prevista', 'paragens previstas')}, ${formatInt(info.cancelled)} de comboios suprimidos. `}
				Cada comboio conta pelo atraso à chegada a esta estação ou, se parte daqui, pelo atraso à partida.
				{unmeasured > 0 && (
					<>
						{' '}
						Ficam de fora das percentagens {plural(unmeasured, 'paragem', 'paragens')} de comboios sem tempo real ou que a CP não deu como terminados.{' '}
						<Link to="/dados" className="link">
							Como se mede
						</Link>
					</>
				)}
			</p>
			{info.measured > 0 && (
				<Line>
					{enough && (
						<Section id="quando" title="Quando" finding={<When station={station} />}>
							<Hours hours={hours} average={average} />
							<Weekdays weekdays={weekdays} />
						</Section>
					)}
					{enough ? (
						<Section id="historico" title={HISTORY[history.unit].title} finding={<HistoryFinding {...history} />}>
							<History {...history} average={average} />
						</Section>
					) : (
						<Section id="historico" title="O que há até agora" finding={<p>Os dias em que houve comboios previstos nesta estação.</p>}>
							<DataTable caption="Dias com comboios nesta estação" columns={DAY_COLUMNS} rows={station.days} rowKey={(d) => d.date} sort="-dia" page={30} />
						</Section>
					)}
					{enough && (
						<Section
							id="comboios"
							title="Que comboios"
							finding={
								trains[0] ? (
									<p>
										O comboio que mais se atrasa aqui é o <strong className="text-ink">{trains[0].trainNumber}</strong>
										{trains[0].time && `, das ${trains[0].time}`}: em média, <strong className="text-ink">{formatAvg(trains[0].avgDelay)}</strong>.
									</p>
								) : (
									<p>Nenhum comboio tem ainda {MIN_SAMPLE} medições nesta estação.</p>
								)
							}
						>
							{trains.length > 0 && <Trains trains={trains} />}
						</Section>
					)}
					{enough && (
						<Section
							id="quanto"
							title="Quanto tempo"
							finding={
								info.maxDelay !== null && info.maxDelay >= 300 ? (
									<p>
										O maior atraso registado aqui foi de <strong className="text-ink">{formatDelay(info.maxDelay).slice(1)}</strong>.
									</p>
								) : undefined
							}
						>
							<Chances
								hist={hist}
								measured={info.measured}
								title="Quantos param aqui atrasados pelo menos…"
								note={`Contado à chegada a esta estação, em ${plural(info.measured, 'paragem medida', 'paragens medidas')}.`}
							/>
						</Section>
					)}
				</Line>
			)}
		</>
	);
}

/** Place among all stations, from whichever end is closer. */
function Rank({ code }: { code: string }) {
	const all = useStations().data?.stations;
	const list = useMemo(() => (all ?? []).filter((s) => s.measured >= MIN_SAMPLE).sort((a, b) => b.avgDelay! - a.avgDelay!), [all]);
	const i = list.findIndex((s) => s.code === code);
	// keeps the line while the list is on its way, so that nothing below it moves
	if (i < 0) return <p className="text-base text-ink-2">{all ? '' : ' '}</p>;
	const bad = i < list.length / 2;
	const n = bad ? i + 1 : list.length - i;
	return (
		<p className="text-base text-ink-2">
			Entre {plural(list.length, 'estação', 'estações')}, {n === 1 ? 'é a' : `é a ${n}.ª`} com {bad ? 'maior' : 'menor'} atraso médio.
		</p>
	);
}

function When({ station }: { station: StationFile }) {
	const days = station.weekdays.map((d, i) => ({ ...d, i }));
	const worst = worstBy(days);
	const best = bestBy(days);
	if (!worst || !best || lateShare(worst) === lateShare(best)) return null;
	return (
		<p>
			O pior dia da semana: {ON_WEEKDAY[worst.i]} atrasam-se <strong className="text-ink">{formatPct(lateShare(worst))}</strong> dos comboios que
			param aqui. O melhor: {ON_WEEKDAY[best.i]}, com <strong className="text-ink">{formatPct(lateShare(best))}</strong>.
		</p>
	);
}

/** What the table shows instead of a rate that few measurements cannot support. */
const rate = (m: { measured: number; onTime: number }) =>
	m.measured >= MIN_SAMPLE ? formatPct(lateShare(m)) : m.measured ? 'poucas medições' : '—';

function Hours({ hours, average }: { hours: StationFile['hours']; average: number | null }) {
	const { shares, rows } = useMemo(() => {
		const order = hours.map((_, i) => (i + SERVICE_DAY_START_HOUR) % 24);
		// the quiet hours before the first and after the last train are left out, those in between are not
		const busy = order.map((h) => hours[h]!.trips > 0);
		const shown = order.slice(busy.indexOf(true), busy.lastIndexOf(true) + 1);
		return {
			shares: shown.map((h): Share => ({ label: formatHour(h), name: capitalize(between(h)), ...hours[h]! })),
			rows: shown.map((h) => {
				const x = hours[h]!;
				return [formatHour(h), rate(x), x.measured >= MIN_SAMPLE ? formatAvg(x.avgDelay) : '—', formatInt(x.cancelled), formatInt(x.measured)];
			}),
		};
	}, [hours]);
	return (
		<ShareChart
			title="Por hora do dia"
			note="Percentagem de paragens com 5 min ou mais de atraso, pela hora prevista no horário."
			shares={shares}
			average={average}
			table={{ columns: ['Hora', 'Atrasadas', 'Atraso médio', 'Suprimidas', 'Paragens medidas'], rows }}
		/>
	);
}

const HISTORY: Record<Unit, { title: string; chart: string; column: string; hint: string }> = {
	day: { title: 'Dia a dia', chart: 'Por dia', column: 'Dia', hint: ' Escolha um dia para ver todos os comboios.' },
	week: { title: 'Semana a semana', chart: 'Por semana', column: 'Semana', hint: '' },
	month: { title: 'Mês a mês', chart: 'Por mês', column: 'Mês', hint: ' Param aqui poucos comboios para mostrar percentagens por semana.' },
};
const bucketName = (b: Bucket, unit: Unit) =>
	unit === 'month'
		? capitalize(formatMonth(b.from.slice(0, 7)))
		: b.from === b.to
			? capitalize(formatDateLong(b.from))
			: `Semana de ${formatDateShort(b.from)} a ${formatDateShort(b.to)}`;

function HistoryFinding({ unit, buckets }: { unit: Unit; buckets: Bucket[] }) {
	const worst = worstBy(buckets.map((b) => ({ b, measured: b.totals.measured, onTime: b.totals.onTime })));
	if (!worst || buckets.length < 2 || !lateShare(worst)) return null;
	const when =
		unit === 'day' ? (
			<>
				O pior dia foi <DayLink date={worst.b.from}>{formatDateShort(worst.b.from)}</DayLink>
			</>
		) : unit === 'week' ? (
			`A pior semana foi a de ${formatDateShort(worst.b.from)} a ${formatDateShort(worst.b.to)}`
		) : (
			`O pior mês foi ${formatMonth(worst.b.from.slice(0, 7))}`
		);
	return (
		<p>
			{when}: atrasaram-se <strong className="text-ink">{formatPct(lateShare(worst))}</strong> dos comboios.
		</p>
	);
}

function History({ unit, buckets, average }: { unit: Unit; buckets: Bucket[]; average: number | null }) {
	const navigate = useNavigate();
	const shares = useMemo(
		() =>
			buckets.map(
				(b): Share => ({
					label: unit === 'month' ? capitalize(formatMonth(b.from.slice(0, 7)).slice(0, 3)) : formatDateShort(b.from),
					name: bucketName(b, unit),
					measured: b.totals.measured,
					onTime: b.totals.onTime,
					avgDelay: avgDelay(b.totals),
					state: b.status,
				}),
			),
		[buckets, unit],
	);
	const text = HISTORY[unit];
	return (
		<ShareChart
			title={text.chart}
			note={`Percentagem de paragens com 5 min ou mais de atraso.${text.hint}`}
			shares={shares}
			average={average}
			onPick={unit === 'day' ? (i) => buckets[i] && buckets[i].status !== 'missing' && navigate(`/dias/${buckets[i].from}`) : undefined}
			table={{
				columns: [text.column, 'Atrasadas', 'Atraso médio', 'Suprimidas', 'Paragens medidas', 'Recolha'],
				rows: buckets.map((b) => {
					const gone = b.status === 'missing';
					return [
						unit === 'month' ? bucketName(b, unit) : b.from === b.to ? formatDateShort(b.from) : `${formatDateShort(b.from)} a ${formatDateShort(b.to)}`,
						rate(b.totals),
						b.totals.measured >= MIN_SAMPLE ? formatAvg(avgDelay(b.totals)) : '—',
						gone ? '—' : formatInt(b.totals.cancelled),
						gone ? '—' : formatInt(b.totals.measured),
						b.status === 'ok' ? 'completa' : gone ? 'sem dados' : 'incompleta',
					];
				}),
			}}
		/>
	);
}

/** For stations with too few measurements: counts, no percentages. */
const DAY_COLUMNS: Column<StationFile['days'][number]>[] = [
	{ key: 'dia', label: 'Dia', first: 'desc', order: ['mais antigo primeiro', 'mais recente primeiro'], sort: (d) => Date.parse(d.date), cell: (d) => <DayLink date={d.date} /> },
	{ key: 'previstas', label: 'Previstas', title: 'Paragens previstas', align: 'right', cell: (d) => formatInt(d.trips) },
	{ key: 'medidas', label: 'Medidas', title: 'Paragens medidas', align: 'right', cell: (d) => formatInt(d.measured) },
	{ key: 'horas', label: 'A horas', align: 'right', cell: (d) => (d.measured ? formatInt(d.onTime) : '—') },
	{ key: 'suprimidas', label: 'Suprimidas', from: 'sm', align: 'right', cell: (d) => formatInt(d.cancelled) },
];

type StationTrain = StationFile['trains'][number];
const TRAIN_COLUMNS: Column<StationTrain>[] = [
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
	{ key: 'hora', label: 'Hora', title: 'Hora prevista nesta estação', align: 'right', order: ['mais cedo primeiro', 'mais tarde primeiro'], sort: (t) => t.time, cell: (t) => t.time ?? '—' },
	{ key: 'servico', label: 'Serviço', from: 'lg', sort: (t) => t.serviceName, cell: (t) => t.serviceName },
	{
		key: 'percurso',
		label: 'Percurso',
		from: 'md',
		sort: (t) => `${t.originName} ${t.destinationName}`,
		cell: (t) => <RouteName from={t.originName} to={t.destinationName} />,
	},
	{
		key: 'atraso',
		label: 'Atraso médio',
		align: 'right',
		first: 'desc',
		sort: (t) => t.avgDelay,
		cell: (t) => (
			<>
				<strong className="font-semibold">{formatAvg(t.avgDelay)}</strong>
				<span className="block text-sm text-ink-2 sm:hidden">{formatPct(punctuality(t), 0)} a horas</span>
			</>
		),
		className: 'whitespace-nowrap',
	},
	{
		key: 'pontualidade',
		label: 'A horas',
		title: 'Pontualidade nesta estação',
		from: 'sm',
		align: 'right',
		sort: punctuality,
		cell: (t) => formatPct(punctuality(t)),
	},
	{ key: 'medicoes', label: 'Medições', from: 'xl', align: 'right', first: 'desc', sort: (t) => t.measured, cell: (t) => formatInt(t.measured) },
];

function Trains({ trains }: { trains: StationTrain[] }) {
	return (
		<div>
			<h3 className="sign mb-1 text-xl">Comboios que mais se atrasam aqui</h3>
			<p className="mb-4 text-sm text-ink-2">
				{trains.length === 1 ? 'O comboio' : `Os ${trains.length} comboios`} com maior atraso médio nesta estação, entre os que têm pelo menos{' '}
				{MIN_SAMPLE} medições.
			</p>
			<DataTable
				caption="Comboios com maior atraso médio nesta estação"
				columns={TRAIN_COLUMNS}
				rows={trains}
				rowKey={(t) => t.trainNumber}
				sort="-atraso"
				page={15}
			/>
		</div>
	);
}
