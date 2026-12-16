import type { ReactNode } from 'react';
import { DELAY_BG } from './delay.tsx';
import { Figure } from './Figure.tsx';
import { delayClass } from '../lib/delay.ts';

export interface RankItem {
	key: string | number;
	title: ReactNode;
	detail: ReactNode;
	/** seconds; sets the length of the bar */
	delay: number;
	value: ReactNode;
	valueDetail?: ReactNode;
}

/** Ranked list, worst first. Each bar is measured against the first row. */
export function RankList({
	title,
	note,
	items,
	empty,
	single = false,
}: {
	title: string;
	note: ReactNode;
	items: RankItem[];
	empty: ReactNode;
	/** true when each row is one run: only then does the delay scale apply. Averages get a neutral bar. */
	single?: boolean;
}) {
	const max = items[0]?.delay ?? 0;
	return (
		<Figure title={title} note={note}>
			{items.length === 0 ? (
				<p className="border-y border-rule py-6 text-ink-2">{empty}</p>
			) : (
				<ol className="border-t border-rule-strong">
					{items.map((x, i) => (
						<li key={x.key} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-2 border-b border-rule py-2.5">
							<span aria-hidden className="tabular text-ink-2">
								{i + 1}
							</span>
							<div className="min-w-0">
								<div>{x.title}</div>
								<div className="text-sm text-ink-2">{x.detail}</div>
							</div>
							<div className="text-right">
								<div className="tabular font-semibold whitespace-nowrap">{x.value}</div>
								{x.valueDetail && <div className="tabular text-sm whitespace-nowrap text-ink-2">{x.valueDetail}</div>}
							</div>
							<div aria-hidden className="col-span-2 col-start-2 mt-1.5">
								<div
									data-swatch
									className={`h-1.5 rounded-r-[3px] ${single ? DELAY_BG[delayClass(x.delay)] : 'bg-ink-2'}`}
									style={{ width: `${max > 0 ? Math.max(1, (x.delay / max) * 100) : 0}%` }}
								/>
							</div>
						</li>
					))}
				</ol>
			)}
		</Figure>
	);
}
