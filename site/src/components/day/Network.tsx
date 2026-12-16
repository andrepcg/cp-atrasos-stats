import { useCallback, useMemo } from 'react';
import type { DayFile } from '@cp/shared';
import { formatAvg, formatClock, formatHour, formatInt } from '../../lib/format.ts';
import { axisX, axisY, Chart, chartBase, tooltip, type ChartTokens } from '../Chart.tsx';
import { Swatch } from '../delay.tsx';
import { Figure } from '../Figure.tsx';
import { hatch } from '../overview/Trend.tsx';
import type { Sample } from './coverage.ts';

type Slots = { at: number; sample: Sample | null }[];
const clock = (at: number) => formatClock(new Date(at).toISOString());

/** Trains running at the same time, the late ones at the bottom. */
export function Network({ slots, all }: { slots: Slots; all: DayFile['all'] }) {
	const scale = useMemo(() => {
		const top = Math.max(4, ...slots.map((s) => s.sample?.running ?? 0));
		const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => top / s <= 5) ?? 500;
		return { step, top: Math.ceil((top * 1.02) / step) * step };
	}, [slots]);
	const holes = slots.some((s) => !s.sample);

	const option = useCallback(
		(t: ChartTokens) => {
			const area = (name: string, color: string, value: (s: Sample) => number) => ({
				name,
				type: 'line',
				stack: 'trains',
				symbol: 'none',
				lineStyle: { width: 0 },
				areaStyle: { color, opacity: 1 },
				emphasis: { disabled: true },
				data: slots.map((s) => (s.sample ? value(s.sample) : null)),
			});
			return {
				...chartBase(t),
				xAxis: {
					type: 'category',
					boundaryGap: false,
					data: slots.map((s) => clock(s.at)),
					...axisX(t),
					axisLabel: {
						...axisX(t).axisLabel,
						interval: (i: number) => /^(06|09|12|15|18|21|00|03):00$/.test(clock(slots[i]!.at)),
						formatter: (v: string) => formatHour(Number(v.slice(0, 2))),
					},
				},
				yAxis: { type: 'value', max: scale.top, interval: scale.step, ...axisY(t) },
				tooltip: {
					...chartBase(t).tooltip,
					axisPointer: { type: 'line', lineStyle: { color: t.ink, width: 1 } },
					formatter: (items: { dataIndex: number }[]) => {
						const s = slots[items[0]?.dataIndex ?? -1];
						if (!s) return '';
						if (!s.sample) return tooltip(clock(s.at), [], 'Sem dados: a recolha falhou');
						return tooltip(clock(s.at), [
							{ label: 'Comboios em circulação', value: formatInt(s.sample.running) },
							{ color: t.delay[2], label: 'com 5 min ou mais', value: formatInt(s.sample.delayed5) },
							{ color: t.delay[0], label: 'com menos de 5 min', value: formatInt(s.sample.running - s.sample.delayed5) },
							{ label: 'Atraso mediano', value: formatAvg(s.sample.medianDelay) },
						]);
					},
				},
				series: [
					area('Com 5 min ou mais', t.delay[2], (s) => s.delayed5),
					area('Com menos de 5 min', t.delay[0], (s) => s.running - s.delayed5),
					{
						name: 'Sem dados',
						type: 'line',
						symbol: 'none',
						silent: true,
						lineStyle: { width: 0 },
						areaStyle: { color: hatch(t.control), opacity: 1 },
						emphasis: { disabled: true },
						data: slots.map((s, i) => (!s.sample || slots[i - 1]?.sample === null || slots[i + 1]?.sample === null ? scale.top : null)),
					},
				],
			};
		},
		[slots, scale],
	);

	const key = (mark: React.ReactNode, text: string) => (
		<li className="flex items-center gap-2">
			{mark}
			{text}
		</li>
	);
	const peak = slots.reduce<Sample | null>((p, s) => (s.sample && (!p || s.sample.running > p.running) ? s.sample : p), null);
	return (
		<Figure
			title="Comboios em circulação"
			note="Quantos comboios circulavam ao mesmo tempo e quantos desses iam atrasados. Cada ponto é um momento, de 5 em 5 minutos."
			legend={
				<ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
					{key(<Swatch level={2} />, 'com 5 min ou mais de atraso')}
					{key(<Swatch level={0} />, 'com menos de 5 min')}
					{holes && key(<span aria-hidden className="hatch size-4 border border-rule" />, 'sem dados')}
				</ul>
			}
			table={{
				columns: ['Hora', 'Em circulação', 'Com 5 min ou mais', 'Atraso mediano'],
				rows: slots
					.filter((s) => s.at % 1_800_000 === 0)
					.map((s, i, list) => {
						// in October one hour of the night happens twice
						const time = clock(s.at) === (list[i - 2] && clock(list[i - 2]!.at)) ? `${clock(s.at)} (hora de inverno)` : clock(s.at);
						return s.sample
							? [time, formatInt(s.sample.running), formatInt(s.sample.delayed5), formatAvg(s.sample.medianDelay)]
							: [time, 'sem dados', '', ''];
					}),
			}}
		>
			<Chart
				option={option}
				height={280}
				label={
					peak
						? `Gráfico de áreas com os comboios em circulação ao longo do dia. Máximo: ${peak.running}, às ${formatClock(peak.ts)}. Ao todo, ${formatInt(all.trips)} comboios.`
						: 'Gráfico sem dados neste dia.'
				}
			/>
		</Figure>
	);
}
