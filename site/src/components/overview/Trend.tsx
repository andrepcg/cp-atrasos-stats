import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { Chart, axisX, axisY, chartBase, tooltip, type ChartTokens } from '../Chart.tsx';
import { DelayLegend } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { classCounts, DELAY_CLASSES } from '../../lib/delay.ts';
import { formatAvg, formatDateLong, formatDateShort, formatInt, formatPct, ratio } from '../../lib/format.ts';
import { avgDelay, lateShare, type Bucket } from '../../lib/stats.ts';

const COVERAGE = { ok: '', partial: 'Recolha incompleta', missing: 'Sem dados: não houve recolha' } as const;
const bucketName = (b: Bucket) =>
	b.from === b.to ? formatDateLong(b.from) : `Semana de ${formatDateShort(b.from)} a ${formatDateShort(b.to)}`;

/** Pattern fill for "no data" in canvas charts. */
export function hatch(color: string): { image: HTMLCanvasElement; repeat: 'repeat' } {
	const c = document.createElement('canvas');
	c.width = c.height = 8;
	const g = c.getContext('2d')!;
	g.strokeStyle = color;
	g.lineWidth = 1.5;
	for (const x of [-8, 0, 8]) {
		g.beginPath();
		g.moveTo(x - 1, 9);
		g.lineTo(x + 9, -1);
		g.stroke();
	}
	return { image: c, repeat: 'repeat' };
}

/** Share of late trains per day (or week), split by how late. */
export function Trend({ buckets, average, weekly }: { buckets: Bucket[]; average: number | null; weekly: boolean }) {
	const navigate = useNavigate();
	const hasPartial = buckets.some((b) => b.status === 'partial');
	const hasMissing = buckets.some((b) => b.status === 'missing');
	const max = useMemo(() => {
		const top = Math.max(0.05, ...buckets.map((b) => lateShare(b.totals) ?? 0));
		const step = top > 0.4 ? 0.2 : top > 0.2 ? 0.1 : 0.05;
		return { top: Math.min(1, Math.ceil((top * 1.02) / step) * step), step };
	}, [buckets]);

	const option = useCallback(
		(t: ChartTokens) => ({
			...chartBase(t),
			xAxis: { type: 'category', data: buckets.map((b) => formatDateShort(b.from)), ...axisX(t) },
			yAxis: {
				type: 'value',
				max: max.top,
				interval: max.step,
				...axisY(t),
				axisLabel: { color: t.ink2, fontSize: 12, formatter: (v: number) => formatPct(v, 0) },
			},
			tooltip: {
				...chartBase(t).tooltip,
				axisPointer: { type: 'shadow', shadowStyle: { color: t.control, opacity: 0.15 } },
				formatter: (items: { dataIndex: number }[]) => {
					const b = buckets[items[0]?.dataIndex ?? -1];
					if (!b) return '';
					if (!b.totals.measured) return tooltip(bucketName(b), [], COVERAGE[b.status] || 'Sem medições');
					const counts = classCounts(b.totals.hist);
					return tooltip(
						bucketName(b),
						[
							{ label: 'Com 5 min ou mais', value: formatPct(lateShare(b.totals)) },
							...DELAY_CLASSES.slice(1).map((c) => ({
								color: t.delay[c.id],
								label: c.label,
								value: formatPct(ratio(counts[c.id], b.totals.measured)),
							})),
							{ label: 'Comboios medidos', value: formatInt(b.totals.measured) },
						],
						COVERAGE[b.status],
					);
				},
			},
			series: [
				...DELAY_CLASSES.slice(1).map((c) => ({
					type: 'bar',
					stack: 'late',
					name: c.label,
					barMaxWidth: 24,
					barCategoryGap: '20%',
					itemStyle: { color: t.delay[c.id], ...(buckets.length <= 62 && { borderColor: t.paper, borderWidth: 0.5 }) },
					emphasis: { disabled: true },
					data: buckets.map((b) => ({
						value: ratio(classCounts(b.totals.hist)[c.id], b.totals.measured) ?? 0,
						itemStyle: b.status === 'partial' ? { opacity: 0.5 } : {},
					})),
					...(c.id === 1 &&
						average !== null && {
							markLine: {
								silent: true,
								symbol: 'none',
								animation: false,
								lineStyle: { color: t.ink2, width: 1.5, type: [6, 4] },
								label: { show: false },
								data: [{ yAxis: average }],
							},
						}),
				})),
				{
					type: 'bar',
					stack: 'late',
					name: 'Sem dados',
					barMaxWidth: 24,
					silent: true,
					itemStyle: { color: hatch(t.control) },
					emphasis: { disabled: true },
					data: buckets.map((b) => (b.status === 'missing' ? max.top : 0)),
				},
			],
		}),
		[buckets, average, max],
	);

	const worst = buckets.reduce<Bucket | null>(
		(w, b) => (b.totals.measured && (!w || lateShare(b.totals)! > lateShare(w.totals)!) ? b : w),
		null,
	);
	return (
		<Figure
			title={weekly ? 'Comboios atrasados por semana' : 'Comboios atrasados por dia'}
			note={`Percentagem de comboios que chegaram ao destino 5 min ou mais depois da hora.${weekly ? '' : ' Escolha um dia para ver todos os comboios.'}`}
			legend={
				<DelayLegend
					from={1}
					extra={
						<>
							{average !== null && (
								<li className="flex items-center gap-2">
									<span aria-hidden className="w-5 border-t-2 border-dashed border-ink-2" />
									média do período: {formatPct(average)}
								</li>
							)}
							{hasPartial && (
								<li className="flex items-center gap-2">
									<span aria-hidden data-swatch className="size-3 rounded-[2px] bg-delay-2 opacity-50" />
									cor esbatida: recolha incompleta
								</li>
							)}
							{hasMissing && (
								<li className="flex items-center gap-2">
									<span aria-hidden className="hatch size-4 border border-rule" />
									sem dados
								</li>
							)}
						</>
					}
				/>
			}
			table={{
				columns: [weekly ? 'Semana' : 'Dia', 'Atrasados', 'Atraso médio', 'Suprimidos', 'Comboios', 'Recolha'],
				rows: buckets.map((b) => [
					b.from === b.to ? formatDateShort(b.from) : `${formatDateShort(b.from)} a ${formatDateShort(b.to)}`,
					formatPct(lateShare(b.totals)),
					formatAvg(avgDelay(b.totals)),
					b.status === 'missing' ? '—' : formatInt(b.totals.cancelled),
					b.status === 'missing' ? '—' : formatInt(b.totals.trips),
					b.status === 'ok' ? 'completa' : b.status === 'partial' ? 'incompleta' : 'sem dados',
				]),
			}}
		>
			<Chart
				option={option}
				height={280}
				onPick={weekly ? undefined : (i) => buckets[i] && buckets[i].status !== 'missing' && navigate(`/dias/${buckets[i].from}`)}
				label={
					worst
						? `Gráfico de barras. Média do período: ${formatPct(average)} de comboios atrasados. Pior valor: ${bucketName(worst)}, com ${formatPct(lateShare(worst.totals))}.`
						: 'Gráfico sem medições neste período.'
				}
			/>
		</Figure>
	);
}
