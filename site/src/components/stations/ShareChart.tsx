import { useCallback, useMemo, type ReactNode } from 'react';
import { MIN_SAMPLE } from '@cp/shared';
import { Chart, axisX, axisY, chartBase, tooltip, type ChartTokens } from '../Chart.tsx';
import { Figure, type FigureTable } from '../Figure.tsx';
import { hatch } from '../overview/Trend.tsx';
import { HEAT_LABELS, heatLevel } from '../../lib/delay.ts';
import { formatAvg, formatInt, formatPct } from '../../lib/format.ts';
import { lateShare } from '../../lib/stats.ts';

export interface Share {
	/** axis text */
	label: string;
	/** tooltip title and spoken name */
	name: string;
	measured: number;
	onTime: number;
	avgDelay: number | null;
	state?: 'ok' | 'partial' | 'missing';
}

const MIN_TOP = 0.05;

function scale(shares: readonly Share[], average: number | null) {
	const top = Math.max(MIN_TOP, average ?? 0, ...shares.map((s) => (s.measured >= MIN_SAMPLE ? lateShare(s)! : 0)));
	const step = top > 0.4 ? 0.2 : top > 0.2 ? 0.1 : 0.05;
	return { top: Math.min(1, Math.ceil((top * 1.02) / step) * step), step };
}

/** Share of late stops per category. Bars under MIN_SAMPLE are left out and marked on the axis. */
export function ShareChart({
	title,
	note,
	shares,
	average,
	table,
	height = 260,
	onPick,
}: {
	title: string;
	note: ReactNode;
	shares: Share[];
	average: number | null;
	table: FigureTable;
	height?: number;
	onPick?: (index: number) => void;
}) {
	const { top, step } = useMemo(() => scale(shares, average), [shares, average]);
	const has = (s: Share['state']) => shares.some((x) => x.state === s);
	const few = shares.some((s) => s.measured > 0 && s.measured < MIN_SAMPLE);

	const option = useCallback(
		(t: ChartTokens) => ({
			...chartBase(t),
			xAxis: { type: 'category', data: shares.map((s) => s.label), ...axisX(t) },
			yAxis: {
				type: 'value',
				max: top,
				interval: step,
				...axisY(t),
				axisLabel: { color: t.ink2, fontSize: 12, formatter: (v: number) => formatPct(v, 0) },
			},
			tooltip: {
				...chartBase(t).tooltip,
				axisPointer: { type: 'shadow', shadowStyle: { color: t.control, opacity: 0.15 } },
				formatter: (items: { dataIndex: number }[]) => {
					const s = shares[items[0]?.dataIndex ?? -1];
					if (!s) return '';
					if (s.state === 'missing') return tooltip(s.name, [], 'Sem dados: não houve recolha');
					const partial = s.state === 'partial' ? 'Recolha incompleta' : undefined;
					if (s.measured < MIN_SAMPLE)
						return tooltip(s.name, [{ label: 'Paragens medidas', value: formatInt(s.measured) }], partial ?? 'Poucas para uma percentagem');
					return tooltip(
						s.name,
						[
							{ color: t.heat[heatLevel(lateShare(s)!)], label: 'Com 5 min ou mais', value: formatPct(lateShare(s)) },
							{ label: 'Atraso médio', value: formatAvg(s.avgDelay) },
							{ label: 'Paragens medidas', value: formatInt(s.measured) },
						],
						partial,
					);
				},
			},
			series: [
				{
					type: 'bar',
					barMaxWidth: 28,
					barCategoryGap: '20%',
					emphasis: { disabled: true },
					data: shares.map((s) => {
						const late = s.measured >= MIN_SAMPLE ? lateShare(s)! : 0;
						return {
							value: late,
							itemStyle: {
								color: t.heat[heatLevel(late)],
								borderColor: t.control,
								borderWidth: 0.5,
								borderRadius: [2, 2, 0, 0],
								opacity: s.state === 'partial' ? 0.5 : 1,
							},
						};
					}),
					...(average !== null && {
						markLine: {
							silent: true,
							symbol: 'none',
							animation: false,
							lineStyle: { color: t.ink2, width: 1.5, type: [6, 4] },
							label: { show: false },
							data: [{ yAxis: average }],
						},
					}),
				},
				{
					type: 'scatter',
					silent: true,
					symbolSize: 6,
					itemStyle: { color: t.paper, borderColor: t.ink2, borderWidth: 1.5 },
					data: shares.map((s) => (s.measured > 0 && s.measured < MIN_SAMPLE ? top * 0.025 : null)),
				},
				{
					type: 'bar',
					barGap: '-100%',
					barMaxWidth: 28,
					silent: true,
					itemStyle: { color: hatch(t.control) },
					data: shares.map((s) => (s.state === 'missing' ? top : null)),
				},
			],
		}),
		[shares, average, top, step],
	);

	const worst = shares.reduce<Share | null>(
		(w, s) => (s.measured >= MIN_SAMPLE && (!w || lateShare(s)! > lateShare(w)!) ? s : w),
		null,
	);
	return (
		<Figure
			title={title}
			note={note}
			table={table}
			legend={
				<ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
					<li className="flex gap-0.5">
						{HEAT_LABELS.map((l, i) => (
							<span key={l} data-swatch className={`heat-${i} tabular min-w-11 rounded-[2px] px-1 py-0.5 text-center text-xs`}>
								{l}
							</span>
						))}
					</li>
					{average !== null && (
						<li className="flex items-center gap-2">
							<span aria-hidden className="w-5 border-t-2 border-dashed border-ink-2" />
							média da estação: {formatPct(average)}
						</li>
					)}
					{few && (
						<li className="flex items-center gap-2">
							<span aria-hidden className="size-2 rounded-full border-[1.5px] border-ink-2" />
							menos de {MIN_SAMPLE} medições
						</li>
					)}
					{has('partial') && (
						<li className="flex items-center gap-2">
							<span aria-hidden data-swatch className="heat-3 size-3 rounded-[2px] opacity-50" />
							cor esbatida: recolha incompleta
						</li>
					)}
					{has('missing') && (
						<li className="flex items-center gap-2">
							<span aria-hidden className="hatch size-4 border border-rule" />
							sem dados
						</li>
					)}
				</ul>
			}
		>
			<Chart
				option={option}
				height={height}
				onPick={onPick}
				label={
					worst
						? `Gráfico de barras. Pior valor: ${worst.name}, com ${formatPct(lateShare(worst))} das paragens atrasadas. Média: ${formatPct(average)}.`
						: 'Gráfico sem medições suficientes para uma percentagem.'
				}
			/>
		</Figure>
	);
}
