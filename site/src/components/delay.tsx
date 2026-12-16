/** The delay scale as components. Colour never stands alone: there is always text beside it. */
import { MIN_SAMPLE } from '@cp/shared';
import { classCounts, DELAY_CLASSES, delayClass, HEAT_LABELS, type DelayClass } from '../lib/delay.ts';
import { formatDelay, formatInt, formatPct, formatStatus, ratio } from '../lib/format.ts';

export const DELAY_BG = ['bg-delay-0', 'bg-delay-1', 'bg-delay-2', 'bg-delay-3', 'bg-delay-4'] as const;

export const Swatch = ({ level, className = 'size-3' }: { level: DelayClass; className?: string }) => (
	<span aria-hidden data-swatch className={`inline-block shrink-0 rounded-[2px] ${DELAY_BG[level]} ${className}`} />
);

/** One train's delay: swatch + "+43 min". */
export function DelayValue({ seconds, className = '' }: { seconds: number | null; className?: string }) {
	if (seconds === null) return <span className="text-ink-2">sem registo</span>;
	const c = delayClass(seconds);
	return (
		<span className={`tabular inline-flex items-center gap-2 font-semibold whitespace-nowrap ${className}`}>
			<Swatch level={c} />
			{formatDelay(seconds)}
		</span>
	);
}

/**
 * Final state of a run: the delay, "Suprimido", or why there is none. UNTRACKED trains were scheduled
 * but never had real-time data; any other run without a delay was followed, but its arrival was not.
 */
export function RunResult({ status, delay }: { status: string; delay: number | null }) {
	if (status === 'CANCELLED')
		return (
			<span className="inline-flex items-center gap-2 font-semibold">
				<span aria-hidden data-swatch className="hatch-cancel size-3 shrink-0 rounded-[2px]" />
				{formatStatus(status)}
			</span>
		);
	if (delay !== null) return <DelayValue seconds={delay} />;
	return (
		<span className="inline-flex items-center gap-2 text-ink-2">
			<span aria-hidden className="size-3 shrink-0 rounded-[2px] border border-dashed border-control" />
			{status === 'UNTRACKED' ? formatStatus(status) : 'Chegada não registada'}
		</span>
	);
}

/** One whole split into the five delay classes. Give it text nearby (DelayLegend with counts, or a table row). */
export function DelayBar({ hist, className = 'h-2' }: { hist: readonly number[]; className?: string }) {
	const counts = classCounts(hist);
	const total = counts.reduce((a, b) => a + b, 0);
	if (!total) return <div className={`hatch rounded-[3px] ${className}`} role="img" aria-label="Sem medições" />;
	const label = DELAY_CLASSES.map((c) => `${c.label}: ${formatPct(counts[c.id] / total)}`).join('; ');
	return (
		<div role="img" aria-label={label} className={`flex gap-0.5 ${className}`}>
			{DELAY_CLASSES.map(
				(c) =>
					counts[c.id] > 0 && (
						<div
							key={c.id}
							data-swatch
							title={`${c.label}: ${formatPct(counts[c.id] / total)} (${formatInt(counts[c.id])})`}
							className={`min-w-0.5 rounded-[2px] ${DELAY_BG[c.id]}`}
							style={{ flex: `${counts[c.id]} 0 0` }}
						/>
					),
			)}
		</div>
	);
}

/** With `hist`, each class carries its share; without, it is a plain key. `from` skips the first classes. */
export function DelayLegend({ hist, from = 0, extra }: { hist?: readonly number[]; from?: DelayClass; extra?: React.ReactNode }) {
	const counts = hist && classCounts(hist);
	const total = counts?.reduce((a, b) => a + b, 0) ?? 0;
	const items = DELAY_CLASSES.slice(from);
	if (counts)
		return (
			<ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
				{items.map((c) => (
					<li key={c.id} className="flex items-baseline gap-2">
						<Swatch level={c.id} className="size-3 translate-y-px" />
						<span className="text-ink-2">{c.label}</span>
						<strong className="tabular font-semibold">{formatPct(ratio(counts[c.id], total))}</strong>
					</li>
				))}
			</ul>
		);
	return (
		<ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
			{items.map((c) => (
				<li key={c.id} className="flex items-center gap-2">
					<Swatch level={c.id} />
					{c.label}
				</li>
			))}
			{extra}
		</ul>
	);
}

/** Key for heatmaps of the share of trains ≥5 min late. */
export function HeatLegend({ partial = false, missing = true, few = false }: { partial?: boolean; missing?: boolean; few?: boolean }) {
	return (
		<div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
			<span>Comboios com 5 min ou mais de atraso</span>
			<ul className="flex gap-0.5">
				{HEAT_LABELS.map((l, i) => (
					<li key={l} data-swatch className={`heat-${i} tabular min-w-11 rounded-[2px] px-1 py-0.5 text-center text-xs`}>
						{l}
					</li>
				))}
			</ul>
			{missing && (
				<span className="flex items-center gap-2">
					<span aria-hidden className="hatch size-4 border border-rule" />
					sem dados
				</span>
			)}
			{few && (
				<span className="flex items-center gap-2">
					<span aria-hidden className="flex size-4 items-center justify-center border border-dashed border-control">
						·
					</span>
					menos de {MIN_SAMPLE} comboios
				</span>
			)}
			{partial && (
				<span className="flex items-center gap-2">
					<span aria-hidden className="partial relative size-4 border border-rule" />
					recolha incompleta
				</span>
			)}
		</div>
	);
}
