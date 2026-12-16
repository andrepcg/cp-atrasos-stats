import { useEffect, useState } from 'react';
import type {
	DailyFile,
	DayFile,
	HourlyFile,
	MetaFile,
	OverviewFile,
	RoutesFile,
	StationFile,
	StationsFile,
	TodayResponse,
	TrainFile,
	TrainsFile,
} from '@cp/shared';

/**
 * missing = the file does not exist (unknown train, day without data, fresh deploy);
 * error = network or server failure. `data` survives a path change until the next file
 * arrives (`stale` is then true), so a filter change dims the old view instead of blanking it.
 */
export interface Resource<T> {
	status: 'idle' | 'loading' | 'ready' | 'missing' | 'error';
	data: T | null;
	stale: boolean;
}

type Entry = { state: 'ready'; data: unknown } | { state: 'missing' };
const done = new Map<string, Entry>();
const pending = new Map<string, Promise<Entry>>();

function load(url: string): Promise<Entry> {
	const known = done.get(url);
	if (known) return Promise.resolve(known);
	let p = pending.get(url);
	if (!p) {
		p = fetch(url)
			.then(async (r): Promise<Entry> => {
				// the SPA fallback answers unknown paths with index.html and status 200
				const json = r.headers.get('content-type')?.includes('json');
				if (r.status === 404 || (r.ok && !json)) return { state: 'missing' };
				if (!r.ok) throw new Error(`${url}: ${r.status}`);
				return { state: 'ready', data: await r.json() };
			})
			.then((e) => {
				done.set(url, e);
				return e;
			})
			.finally(() => pending.delete(url));
		pending.set(url, p);
	}
	return p;
}

/** Loads several files of one kind together; missing ones come back as null, in order. */
export function useFiles<T>(urls: readonly string[] | null): Resource<(T | null)[]> {
	const key = urls?.join('\n') ?? null;
	const ready = (k: string | null): (T | null)[] | null => {
		if (k === null) return null;
		const entries = k === '' ? [] : k.split('\n').map((u) => done.get(u));
		if (entries.some((e) => !e)) return null;
		return entries.map((e) => (e!.state === 'ready' ? (e!.data as T) : null));
	};
	const [state, setState] = useState<{ key: string | null; data: (T | null)[] | null; failed: boolean }>(() => ({
		key,
		data: ready(key),
		failed: false,
	}));
	useEffect(() => {
		if (key === null) return;
		let live = true;
		Promise.all(key === '' ? [] : key.split('\n').map(load)).then(
			() => live && setState({ key, data: ready(key), failed: false }),
			() => live && setState((s) => ({ key, data: s.data, failed: true })),
		);
		return () => {
			live = false;
		};
	}, [key]);

	if (key === null) return { status: 'idle', data: null, stale: false };
	const now = state.key === key && state.data && !state.failed ? state.data : ready(key);
	if (now) return { status: 'ready', data: now, stale: false };
	if (state.key === key && state.failed) return { status: 'error', data: state.data, stale: true };
	return { status: 'loading', data: state.data, stale: state.data !== null };
}

export function useFile<T>(url: string | null): Resource<T> {
	const r = useFiles<T>(url === null ? null : [url]);
	if (r.status === 'ready' && r.data![0] === null) return { status: 'missing', data: null, stale: false };
	return { status: r.status, data: r.data?.[0] ?? null, stale: r.stale };
}

const agg = (path: string) => `/agg/${path}.json`;
export const useMeta = () => useFile<MetaFile>(agg('meta'));
export const useOverview = () => useFile<OverviewFile>(agg('overview'));
export const useDaily = () => useFile<DailyFile>(agg('daily'));
export const useHourly = (months: readonly string[] | null) => useFiles<HourlyFile>(months?.map((m) => agg(`hourly/${m}`)) ?? null);
export const useTrains = (enabled = true) => useFile<TrainsFile>(enabled ? agg('trains/index') : null);
export const useStations = (enabled = true) => useFile<StationsFile>(enabled ? agg('stations/index') : null);
export const useRoutes = () => useFile<RoutesFile>(agg('routes'));
/** Pass null for an invalid parameter. */
export const useTrain = (n: number | null) => useFile<TrainFile>(n === null ? null : agg(`trains/${n}`));
export const useStation = (code: string | null) =>
	useFile<StationFile>(code === null ? null : agg(`stations/${encodeURIComponent(code)}`));
export const useDay = (date: string | null) => useFile<DayFile>(date === null ? null : agg(`days/${date}`));
export const useDays = (dates: readonly string[] | null) => useFiles<DayFile>(dates?.map((d) => agg(`days/${d}`)) ?? null);

/** Live summary, refreshed every minute while the tab is visible. Null while unknown or unavailable. */
export function useToday(): TodayResponse | null {
	const [today, setToday] = useState<TodayResponse | null>(null);
	useEffect(() => {
		const ctl = new AbortController();
		const tick = async () => {
			if (document.hidden) return;
			try {
				const r = await fetch('/api/today', { signal: ctl.signal });
				if (r.ok && r.headers.get('content-type')?.includes('json')) setToday((await r.json()) as TodayResponse);
			} catch {
				// keep the last answer; the strip shows its time
			}
		};
		void tick();
		const id = setInterval(tick, 5 * 60_000);
		document.addEventListener('visibilitychange', tick);
		return () => {
			ctl.abort();
			clearInterval(id);
			document.removeEventListener('visibilitychange', tick);
		};
	}, []);
	return today;
}
