import type { ReactNode } from 'react';
import { DelayBar, DelayLegend } from '../delay.tsx';
import { formatInt, formatPct, plural } from '../../lib/format.ts';
import type { Tally } from './runs.ts';

const NBSP = ' ';

/** The page's answer: one large share, the sentence it completes and how the arrivals split. */
export function Answer({ share, sentence, hist, children }: { share: number; sentence: ReactNode; hist: readonly number[]; children?: ReactNode }) {
	return (
		<div className="my-10">
			<p className="items-end gap-x-5 sm:flex">
				<span className="figure block text-[5.5rem] sm:text-[7rem] sm:leading-[0.78] lg:text-[8.5rem]">{formatPct(share, 0)}</span>{' '}
				<span className="sign mt-1 block max-w-md text-2xl sm:mt-0 sm:text-3xl lg:text-4xl">{sentence}</span>
			</p>
			{children && <div className="mt-6 max-w-3xl space-y-2 text-lg">{children}</div>}
			<div className="mt-7">
				<DelayBar hist={hist} className="h-6" />
				<div className="mt-3">
					<DelayLegend hist={hist} />
				</div>
			</div>
		</div>
	);
}

/** Says what became of every scheduled run, so that "sem tempo real" is never taken for on time. */
export function Breakdown({ counts, one, many, feminine = false }: { counts: Tally; one: string; many: string; feminine?: boolean }) {
	const g = feminine ? 'a' : 'o';
	const total = counts.measured + counts.cancelled + counts.untracked + counts.lost;
	const parts = [
		`${formatInt(counts.measured)}${NBSP}com chegada medida`,
		counts.cancelled === 0 ? `nenhum${feminine ? 'a' : ''}${NBSP}suprimid${g}` : plural(counts.cancelled, `suprimid${g}`, `suprimid${g}s`),
		counts.untracked > 0 && `${formatInt(counts.untracked)}${NBSP}sem tempo real`,
		counts.lost > 0 && `${formatInt(counts.lost)}${NBSP}sem chegada registada`,
	].filter((p) => p !== false);
	return (
		<p className="mt-3 max-w-3xl text-sm text-ink-2">
			{plural(total, one, many)} {`previst${g}${total === 1 ? '' : 's'}`}: {parts.slice(0, -1).join(', ')} e {parts.at(-1)}.
			{counts.untracked > 0 && (
				<>
					{' '}
					<strong className="font-semibold text-ink">Sem tempo real</strong>: estava{counts.untracked === 1 ? '' : 'm'} no horário, mas a CP nunca deu
					informação em tempo real. Não se sabe se houve atraso, por isso não conta{counts.untracked === 1 ? '' : 'm'} para a pontualidade.
				</>
			)}
		</p>
	);
}
