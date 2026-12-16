import { emptyHist, MIN_SAMPLE, type DayCoverage, type StationFile } from '@cp/shared';
import { timeline, type Bucket, type Totals } from '../../lib/stats.ts';

const MAX_DAILY_BARS = 120;

/** Station days in the shape the shared charts take. No histogram: station files do not have one per day. */
export const stationDays = (days: StationFile['days']): Map<string, Totals> =>
	new Map(
		days.map((d) => [
			d.date,
			{
				trips: d.trips,
				cancelled: d.cancelled,
				measured: d.measured,
				onTime: d.onTime,
				sumDelay: (d.avgDelay ?? 0) * d.measured,
				maxDelay: null,
				hist: emptyHist(),
			},
		]),
	);

export type Unit = 'day' | 'week' | 'month';

const middle = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;

function byMonth(daily: readonly Bucket[]): Bucket[] {
	return [...Map.groupBy(daily, (b) => b.from.slice(0, 7)).values()].map((list) => {
		const sum = (k: 'trips' | 'cancelled' | 'measured' | 'onTime' | 'sumDelay') => list.reduce((a, b) => a + b.totals[k], 0);
		return {
			from: list[0]!.from,
			to: list.at(-1)!.to,
			status: list.every((b) => b.status === 'missing') ? 'missing' : list.every((b) => b.status === 'ok') ? 'ok' : 'partial',
			totals: {
				trips: sum('trips'),
				cancelled: sum('cancelled'),
				measured: sum('measured'),
				onTime: sum('onTime'),
				sumDelay: sum('sumDelay'),
				maxDelay: null,
				hist: emptyHist(),
			},
		};
	});
}

/** By day when a usual day has enough trains for a percentage; otherwise by week or by month. */
export function stationHistory(coverage: readonly DayCoverage[], by: ReadonlyMap<string, Totals>): { unit: Unit; buckets: Bucket[] } {
	const enough = (list: Bucket[]) => middle(list.filter((b) => b.totals.trips > 0).map((b) => b.totals.measured)) >= MIN_SAMPLE;
	const daily = timeline(coverage, by, false);
	if (daily.length <= MAX_DAILY_BARS && enough(daily)) return { unit: 'day', buckets: daily };
	const weekly = timeline(coverage, by, true);
	return enough(weekly) ? { unit: 'week', buckets: weekly } : { unit: 'month', buckets: byMonth(daily) };
}

