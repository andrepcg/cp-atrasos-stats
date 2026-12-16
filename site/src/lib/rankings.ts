/**
 * The archive has rankings for the last 30 days and for all time only, so other filters rebuild
 * them from day files (up to a month) or fall back to a wider window. `scope` always says which
 * window the list really covers; show it.
 */
import { useMemo } from 'react';
import { addDays, MIN_SAMPLE, type MetaFile, type OverviewFile, type RunRef, type StationSummary } from '@cp/shared';
import { useDays, useStations, useTrains } from './data.ts';
import type { Filters } from './filters.ts';
import { formatDate } from './format.ts';
import { rankTrains, type RankedTrain } from './stats.ts';

export interface Ranking<T> {
	items: T[];
	scope: string;
	/** true when the list does not follow the chosen period or service */
	wider: boolean;
	status: 'loading' | 'ready' | 'error';
}

const LIMIT = 10;
/** Day files are ~12–40 kB gzipped each. */
const MAX_DAY_FILES = 31;

export function useWorstTrains(f: Filters, meta: MetaFile, overview: OverviewFile, enabled: boolean): Ranking<RankedTrain> {
	const last = meta.lastDate!;
	const { from, to, service } = f.slice;
	const usable = f.days.filter((d) => d.status !== 'missing').length;
	const last30 = addDays(last, -29) > meta.firstDate! ? addDays(last, -29) : meta.firstDate!;
	const short = usable < MIN_SAMPLE;
	const range = short ? { from: last30, to: last } : { from, to };
	const isLast30 = range.from === last30 && range.to === last;
	const isAll = range.from === meta.firstDate && range.to === last;
	const source = isLast30 && !service ? 'overview' : isAll || usable > MAX_DAY_FILES ? 'index' : 'days';

	const dates = useMemo(
		() =>
			source === 'days' && enabled
				? meta.days.filter((d) => d.status !== 'missing' && d.date >= range.from && d.date <= range.to).map((d) => d.date)
				: null,
		[source, enabled, meta, range.from, range.to],
	);
	const days = useDays(dates);
	const index = useTrains(enabled && source === 'index');

	const items = useMemo((): RankedTrain[] => {
		if (source === 'overview') return overview.worstTrains.map((t) => ({ ...t, avgDelay: t.avgDelay ?? 0 }));
		if (source === 'days') return rankTrains((days.data ?? []).filter((d) => d !== null), service, LIMIT);
		return (index.data?.trains ?? [])
			.filter((t) => t.measured >= MIN_SAMPLE && t.avgDelay !== null && (service === null || t.serviceCode === service))
			.map((t) => ({ ...t, avgDelay: t.avgDelay! }))
			.sort((a, b) => b.avgDelay - a.avgDelay)
			.slice(0, LIMIT);
	}, [source, overview, days.data, index.data, service]);

	const wider = short ? !isLast30 || from !== last30 || to !== last : source === 'index' && !isAll;
	const scope = !wider
		? f.when
		: short
			? `nos últimos 30 dias, porque no período escolhido nenhum comboio chega às ${MIN_SAMPLE} medições`
			: `desde ${formatDate(meta.firstDate!)}, porque não há classificação para este período`;
	const res = source === 'days' ? days : index;
	const status = source === 'overview' || res.status === 'ready' ? 'ready' : res.status === 'error' || res.status === 'missing' ? 'error' : 'loading';
	return { items, scope, wider, status };
}

export function useWorstRuns(f: Filters, overview: OverviewFile, enabled: boolean): Ranking<RunRef> {
	const { from, to, service } = f.slice;
	// the top 50 of all time, filtered, is also the exact top of the slice, as far as it goes
	const known = useMemo(
		() => overview.worstRuns.filter((r) => r.date >= from && r.date <= to && (service === null || r.serviceCode === service)),
		[overview, from, to, service],
	);
	const usable = f.days.filter((d) => d.status !== 'missing');
	const needDays = known.length < LIMIT && usable.length <= MAX_DAY_FILES;
	const dates = useMemo(
		() => (needDays && enabled ? f.days.filter((d) => d.status !== 'missing').map((d) => d.date) : null),
		[needDays, enabled, f.days],
	);
	const days = useDays(dates);
	const items = useMemo(() => {
		if (!needDays) return known.slice(0, LIMIT);
		const runs: RunRef[] = [];
		for (const d of days.data ?? [])
			for (const t of d?.trips ?? [])
				if (t.delay !== null && t.delay > 0 && (service === null || t.serviceCode === service)) runs.push({ ...t, date: d!.date, delay: t.delay });
		return runs.sort((a, b) => b.delay - a.delay).slice(0, LIMIT);
	}, [needDays, known, days.data, service]);
	const status = !needDays || days.status === 'ready' ? 'ready' : days.status === 'error' ? 'error' : 'loading';
	return { items, scope: f.when, wider: false, status };
}

/** Stations have no per-service or per-period files: last 30 days, or all time. */
export function useWorstStations(f: Filters, meta: MetaFile, overview: OverviewFile, enabled: boolean): Ranking<StationSummary> {
	const { from, to, service } = f.slice;
	const isAll = from === meta.firstDate && to === meta.lastDate;
	const isLast30 = from === addDays(meta.lastDate!, -29) && to === meta.lastDate;
	const useIndex = isAll && !isLast30;
	const index = useStations(enabled && useIndex);
	const items = useMemo(
		() =>
			useIndex
				? (index.data?.stations ?? [])
						.filter((s) => s.measured >= MIN_SAMPLE && s.avgDelay !== null)
						.sort((a, b) => b.avgDelay! - a.avgDelay!)
						.slice(0, LIMIT)
				: overview.worstStations,
		[useIndex, index.data, overview],
	);
	const wider = (!isAll && !isLast30) || service !== null;
	const window = isAll || isLast30 ? f.when : 'nos últimos 30 dias';
	return {
		items,
		scope: service !== null ? `${window}, em todos os serviços` : window,
		wider,
		status: !useIndex || index.status === 'ready' ? 'ready' : index.status === 'loading' || index.status === 'idle' ? 'loading' : 'error',
	};
}
