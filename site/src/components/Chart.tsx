import { useEffect, useRef, useState } from 'react';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';
import { useTheme } from '../lib/theme.ts';

/** Colours for canvas charts, read from the CSS tokens of the current theme. */
export interface ChartTokens {
	paper: string;
	ink: string;
	ink2: string;
	rule: string;
	control: string;
	hatch: string;
	cancel: string;
	/** delay scale, index = delay class */
	delay: [string, string, string, string, string];
	/** share-late scale, index = heatLevel() */
	heat: [string, string, string, string, string, string];
	font: string;
}

function readTokens(): ChartTokens {
	const css = getComputedStyle(document.documentElement);
	const v = (n: string) => css.getPropertyValue(`--${n}`).trim();
	return {
		paper: v('paper'),
		ink: v('ink'),
		ink2: v('ink-2'),
		rule: v('rule'),
		control: v('control'),
		hatch: v('hatch'),
		cancel: v('cancel'),
		delay: [0, 1, 2, 3, 4].map((i) => v(`delay-${i}`)) as ChartTokens['delay'],
		heat: [0, 1, 2, 3, 4, 5].map((i) => v(`heat-${i}`)) as ChartTokens['heat'],
		font: css.fontFamily,
	};
}

/**
 * ECharts on canvas, loaded on demand. `option` must be stable (useCallback): a new identity
 * redraws the chart. Put it inside <Figure table={…}>; `label` is the spoken summary.
 * `onPick` gets the category index when the reader clicks anywhere in that column.
 */
export function Chart({
	option,
	label,
	height = 300,
	onPick,
}: {
	option: (t: ChartTokens) => EChartsCoreOption;
	label: string;
	height?: number;
	onPick?: (index: number) => void;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [chart, setChart] = useState<EChartsType | null>(null);
	const [failed, setFailed] = useState(false);
	const theme = useTheme();
	const pick = useRef(onPick);
	pick.current = onPick;

	useEffect(() => {
		let live: EChartsType | null = null;
		let gone = false;
		const ro = new ResizeObserver(() => live?.resize());
		import('../lib/echarts.ts').then(
			({ init }) => {
				if (gone || !box.current) return;
				live = init(box.current);
				const zr = live.getZr();
				const at = (x: number, y: number) =>
					live!.containPixel({ gridIndex: 0 }, [x, y]) ? (live!.convertFromPixel({ xAxisIndex: 0 }, x) as number) : null;
				zr.on('click', (e) => {
					const i = at(e.offsetX, e.offsetY);
					if (i !== null) pick.current?.(i);
				});
				zr.on('mousemove', (e) => zr.setCursorStyle(pick.current && at(e.offsetX, e.offsetY) !== null ? 'pointer' : 'default'));
				ro.observe(box.current);
				setChart(live);
			},
			() => setFailed(true),
		);
		return () => {
			gone = true;
			ro.disconnect();
			live?.dispose();
			setChart(null);
		};
	}, []);

	useEffect(() => {
		if (!chart) return;
		const t = readTokens();
		chart.setOption(
			{
				animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
				animationDuration: 300,
				textStyle: { fontFamily: t.font, color: t.ink2 },
				...option(t),
			},
			{ notMerge: true },
		);
	}, [chart, option, theme]);

	if (failed)
		return (
			<p className="flex items-center justify-center text-sm text-ink-2" style={{ height }}>
				O gráfico não carregou. Os números estão na tabela.
			</p>
		);
	return <div ref={box} role="img" aria-label={label} style={{ height }} />;
}

export interface TipRow {
	color?: string;
	label: string;
	value: string;
}

/** Tooltip content as DOM nodes: the CSP forbids the HTML strings ECharts would build, and names are untrusted text. */
export function tooltip(title: string, rows: readonly TipRow[], note?: string): HTMLElement {
	const el = (tag: string, cls: string, text?: string) => {
		const n = document.createElement(tag);
		n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	};
	const root = el('div', 'min-w-44 text-sm text-ink');
	root.append(el('div', 'mb-1 font-semibold', title));
	for (const r of rows) {
		const row = el('div', 'flex items-center gap-2');
		const key = el('span', 'h-[3px] w-3 shrink-0 rounded-full');
		if (r.color) key.style.background = r.color;
		row.append(key, el('span', 'text-ink-2', r.label), el('strong', 'tabular ml-auto pl-4 font-semibold', r.value));
		root.append(row);
	}
	if (note) root.append(el('div', 'mt-1 text-ink-2', note));
	return root;
}

/** Shared look of axes, grid and tooltip. Spread into the option. */
export const chartBase = (t: ChartTokens) => ({
	grid: { left: 4, right: 4, top: 24, bottom: 4, outerBoundsMode: 'same' as const, outerBoundsContain: 'axisLabel' as const },
	tooltip: {
		trigger: 'axis' as const,
		confine: true,
		backgroundColor: t.paper,
		borderColor: t.control,
		borderWidth: 1,
		borderRadius: 3,
		padding: [8, 12],
		transitionDuration: 0,
		extraCssText: 'box-shadow: 0 6px 20px rgb(5 8 15 / 0.18)',
	},
});
export const axisX = (t: ChartTokens) => ({
	axisLine: { lineStyle: { color: t.control } },
	axisTick: { show: false },
	axisLabel: { color: t.ink2, fontSize: 12, hideOverlap: true },
	splitLine: { show: false },
});
export const axisY = (t: ChartTokens) => ({
	axisLine: { show: false },
	axisTick: { show: false },
	axisLabel: { color: t.ink2, fontSize: 12 },
	splitLine: { lineStyle: { color: t.rule, width: 1 } },
	splitNumber: 4,
});
