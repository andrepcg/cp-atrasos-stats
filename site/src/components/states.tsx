import type { ReactNode } from 'react';
import { MIN_SAMPLE } from '@cp/shared';
import { formatInt } from '../lib/format.ts';

/** Keeps the height of what is coming, so nothing jumps. */
export const Loading = ({ className = 'h-64' }: { className?: string }) => (
	<div role="status" className={`flex items-center justify-center text-sm text-ink-2 ${className}`}>
		A carregar…
	</div>
);

/** Something the reader should know, said plainly. */
export const Notice = ({ title, children }: { title?: string; children: ReactNode }) => (
	<div className="max-w-2xl border-l-4 border-rule-strong bg-paper-2 px-5 py-4">
		{title && <p className="sign mb-1 text-lg">{title}</p>}
		<div className="text-ink-2">{children}</div>
	</div>
);

export const LoadError = () => (
	<Notice title="Não foi possível carregar os dados">
		Verifique a ligação à internet e{' '}
		<button type="button" className="link text-ink" onClick={() => location.reload()}>
			tente de novo
		</button>
		.
	</Notice>
);

/** Shown instead of a rate when there are fewer than MIN_SAMPLE measurements. */
export const LowSample = ({ measured }: { measured: number }) => (
	<span
		className="inline-block rounded-[2px] border border-control px-1.5 text-xs leading-5 whitespace-nowrap text-ink-2"
		title={`Menos de ${MIN_SAMPLE} medições: não entra nas classificações`}
	>
		{measured === 0 ? 'sem medições' : `só ${formatInt(measured)} ${measured === 1 ? 'medição' : 'medições'}`}
	</span>
);

/** Fades content that belongs to the previous filter while the new one loads. */
export const Stale = ({ when, children }: { when: boolean; children: ReactNode }) => (
	<div aria-busy={when} className={when ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
		{children}
	</div>
);
