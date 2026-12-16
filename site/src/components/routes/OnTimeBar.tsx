import { formatPct } from '../../lib/format.ts';

/** On time against late, as one whole. The number has to be written beside it. */
export function OnTimeBar({ share, className = 'h-3' }: { share: number; className?: string }) {
	return (
		<div aria-hidden title={`${formatPct(share)} a horas`} className={`flex gap-0.5 ${className}`}>
			{share > 0 && <div data-swatch className="min-w-0.5 rounded-[2px] bg-delay-0" style={{ flex: `${share} 0 0` }} />}
			{share < 1 && <div data-swatch className="min-w-0.5 rounded-[2px] bg-delay-2" style={{ flex: `${1 - share} 0 0` }} />}
		</div>
	);
}

export const OnTimeLegend = () => (
	<ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
		<li className="flex items-center gap-2">
			<span aria-hidden data-swatch className="size-3 rounded-[2px] bg-delay-0" />A horas
		</li>
		<li className="flex items-center gap-2">
			<span aria-hidden data-swatch className="size-3 rounded-[2px] bg-delay-2" />5 min ou mais de atraso
		</li>
	</ul>
);
