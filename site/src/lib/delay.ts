import { histAtLeast, LATE_THRESHOLDS_MIN } from '@cp/shared';

/** The delay scale of the whole site. Index = --delay-N token. */
export const DELAY_CLASSES = [
	{ id: 0, label: 'A horas', detail: 'menos de 5 min de atraso', range: '<5 min' },
	{ id: 1, label: '5 a 14 min', detail: 'de 5 a 14 min de atraso', range: '5–14 min' },
	{ id: 2, label: '15 a 29 min', detail: 'de 15 a 29 min de atraso', range: '15–29 min' },
	{ id: 3, label: '30 a 59 min', detail: 'de 30 a 59 min de atraso', range: '30–59 min' },
	{ id: 4, label: '1 hora ou mais', detail: '1 hora ou mais de atraso', range: '≥60 min' },
] as const;
export type DelayClass = 0 | 1 | 2 | 3 | 4;

export function delayClass(s: number): DelayClass {
	let c = 0;
	for (const t of LATE_THRESHOLDS_MIN) if (s >= t * 60) c++;
	return c as DelayClass;
}

/** Histogram → counts per delay class; adds up to `measured`. */
export function classCounts(hist: readonly number[]): [number, number, number, number, number] {
	const total = hist.reduce((a, b) => a + b, 0);
	const [a, b, c, d] = LATE_THRESHOLDS_MIN.map((m) => histAtLeast(hist, m)) as [number, number, number, number];
	return [total - a, a - b, b - c, c - d, d];
}

/** Scale for SHARE of trains ≥5 min late (heatmaps). Same hue as the delay scale. Index = --heat-N. */
export const HEAT_BREAKS = [0.05, 0.1, 0.2, 0.3, 0.5] as const;
export const HEAT_LABELS = ['<5%', '5–10%', '10–20%', '20–30%', '30–50%', '≥50%'] as const;
export function heatLevel(lateShare: number): 0 | 1 | 2 | 3 | 4 | 5 {
	let i = 0;
	while (i < HEAT_BREAKS.length && lateShare >= HEAT_BREAKS[i]!) i++;
	return i as 0 | 1 | 2 | 3 | 4 | 5;
}
