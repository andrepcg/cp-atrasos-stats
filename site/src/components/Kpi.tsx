import type { ReactNode } from 'react';

export interface Delta {
	/** already formatted, with sign: "+1,3 p.p." */
	text: string;
	/** null when a change is neither good nor bad, or too small to matter */
	better: boolean | null;
}

/** One timetable-style row of figures. Children are <Kpi>. */
export const KpiRow = ({ children }: { children: ReactNode }) => (
	<dl className="grid grid-cols-2 border-t-4 border-rule-strong sm:grid-cols-3 lg:grid-cols-5">{children}</dl>
);

export function Kpi({ label, value, hint, delta, className = '' }: { label: string; value: string; hint?: ReactNode; delta?: Delta | null; className?: string }) {
	return (
		<div className={`flex flex-col border-b border-rule py-4 pr-4 ${className}`}>
			<dt className="text-sm text-ink-2">{label}</dt>
			<dd className="figure mt-1 text-[2rem]">{value}</dd>
			{delta && (
				<dd className="mt-2 text-sm font-medium">
					<span className={delta.better === null ? 'text-ink-2' : delta.better ? 'text-good' : 'text-bad'}>{delta.text}</span>
					{delta.better !== null && <span className="text-ink-2"> ({delta.better ? 'melhor' : 'pior'})</span>}
				</dd>
			)}
			{hint && <dd className="mt-1 text-xs text-ink-2">{hint}</dd>}
		</div>
	);
}
