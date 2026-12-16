/** Delay definitions. Every number on the site derives from these. All delays are SECONDS. */

/** A measured trip is on time ("pontual") when it reaches its destination less than this late. */
export const ON_TIME_LIMIT_S = 300;

/** "At least N minutes late" thresholds; a delay of exactly N minutes counts. */
export const LATE_THRESHOLDS_MIN = [5, 15, 30, 60] as const;

/**
 * Lower edges (minutes) of the histogram bins. Bin i is [edge[i], edge[i+1]), the first bin
 * also takes everything below it and the last bin is open-ended.
 * Histograms are additive, so the client can rebuild distribution, on-time share, approximate
 * median and p90 for any date/service filter. 5, 15, 30 and 60 must stay edges.
 */
export const HIST_EDGES_MIN = [-5, 0, 1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 45, 60, 90, 120, 180] as const;

/** Trains/stations/routes with fewer measurements are left out of "worst" rankings. */
export const MIN_SAMPLE = 10;

export function histBin(delayS: number): number {
	const min = delayS / 60;
	let bin = 0;
	for (let i = 1; i < HIST_EDGES_MIN.length; i++) if (min >= HIST_EDGES_MIN[i]!) bin = i;
	return bin;
}

export function emptyHist(): number[] {
	return HIST_EDGES_MIN.map(() => 0);
}

/** Count of measurements at or above `minutes`, which must be one of HIST_EDGES_MIN. */
export function histAtLeast(hist: readonly number[], minutes: (typeof HIST_EDGES_MIN)[number]): number {
	const from = HIST_EDGES_MIN.indexOf(minutes);
	return hist.slice(from).reduce((a, b) => a + b, 0);
}

/** Approximate quantile in SECONDS, linear inside the bin. Null when the histogram is empty. */
export function histQuantile(hist: readonly number[], q: number): number | null {
	const total = hist.reduce((a, b) => a + b, 0);
	if (!total) return null;
	const target = q * total;
	let seen = 0;
	for (let i = 0; i < hist.length; i++) {
		const n = hist[i]!;
		if (n && seen + n >= target) {
			const lo = HIST_EDGES_MIN[i]!;
			const hi = HIST_EDGES_MIN[i + 1] ?? lo;
			return (lo + (hi - lo) * ((target - seen) / n)) * 60;
		}
		seen += n;
	}
	return null;
}
