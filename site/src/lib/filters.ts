import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { addDays, isDate, type DayCoverage, type MetaFile } from '@cp/shared';
import { formatDate, formatDayMonth } from './format.ts';
import type { Slice } from './stats.ts';

export const PERIODS = [
	{ id: '7', label: '7 dias' },
	{ id: '30', label: '30 dias' },
	{ id: '90', label: '90 dias' },
	{ id: 'tudo', label: 'Tudo' },
] as const;
export type PeriodId = (typeof PERIODS)[number]['id'] | 'datas';

export interface Filters {
	period: PeriodId;
	slice: Slice;
	/** coverage of every day in the slice, ascending */
	days: DayCoverage[];
	/** completes a sentence: "nos últimos 30 dias", "entre 1 e 20 de novembro de 2026" */
	when: string;
	serviceName: string | null;
	setPeriod: (p: (typeof PERIODS)[number]['id']) => void;
	setRange: (from: string, to: string) => void;
	setService: (code: string | null) => void;
}

/** The archive-dependent part, separated so that it can be tested. */
export function resolveFilters(params: URLSearchParams, meta: Pick<MetaFile, 'firstDate' | 'lastDate' | 'days' | 'services'>) {
	const first = meta.firstDate!;
	const last = meta.lastDate!;
	const de = params.get('de');
	const ate = params.get('ate');
	const service = meta.services.find((s) => s.code === params.get('servico')) ?? null;
	let period: PeriodId;
	let from: string;
	let to = last;
	let when: string;
	if (isDate(de) && isDate(ate) && de <= ate && de <= last && ate >= first) {
		period = 'datas';
		from = de < first ? first : de;
		to = ate > last ? last : ate;
		const sameMonth = from.slice(0, 7) === to.slice(0, 7);
		const sameYear = from.slice(0, 4) === to.slice(0, 4);
		when =
			from === to
				? `a ${formatDate(from)}`
				: `entre ${sameMonth ? Number(from.slice(8)) : sameYear ? formatDayMonth(from) : formatDate(from)} e ${formatDate(to)}`;
	} else {
		const p = params.get('periodo');
		period = PERIODS.some((x) => x.id === p) ? (p as PeriodId) : '30';
		from = period === 'tudo' ? first : addDays(last, 1 - Number(period));
		when = `nos últimos ${period} dias`;
		if (period === 'tudo' || from < first) {
			from = first;
			when = `desde ${formatDate(first)}`;
		}
	}
	const days = meta.days.filter((d) => d.date >= from && d.date <= to);
	return { period, slice: { from, to, service: service?.code ?? null }, days, when, serviceName: service?.name ?? null };
}

/** Period and service, kept in the URL: ?periodo=7|30|90|tudo or ?de=…&ate=…, and &servico=<code>. */
export function useFilters(meta: MetaFile): Filters {
	const [params, setParams] = useSearchParams();
	const resolved = useMemo(() => resolveFilters(params, meta), [params, meta]);
	const change = useCallback(
		(f: (p: URLSearchParams) => void) =>
			setParams(
				(old) => {
					const p = new URLSearchParams(old);
					f(p);
					return p;
				},
				{ replace: true, preventScrollReset: true },
			),
		[setParams],
	);
	return {
		...resolved,
		setPeriod: (id) =>
			change((p) => {
				p.delete('de');
				p.delete('ate');
				if (id === '30') p.delete('periodo');
				else p.set('periodo', id);
			}),
		setRange: (from, to) =>
			change((p) => {
				p.delete('periodo');
				p.set('de', from);
				p.set('ate', to);
			}),
		setService: (code) =>
			change((p) => {
				if (code === null) p.delete('servico');
				else p.set('servico', code);
			}),
	};
}
