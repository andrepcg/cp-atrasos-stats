import type { ReactNode } from 'react';

/**
 * A stop on the page's line. Wrap consecutive sections in <Line>. `title` is the question the
 * section answers, `finding` the answer in a sentence, `children` the evidence.
 */
export function Section({ id, title, finding, children }: { id: string; title: string; finding?: ReactNode; children: ReactNode }) {
	return (
		<section
			id={id}
			aria-labelledby={`${id}-t`}
			className="group/stop relative pb-16 last:pb-4 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-x-10"
		>
			<div aria-hidden className="absolute inset-y-0 left-[9px] hidden w-1 bg-rule-strong group-first/stop:top-3 lg:block" />
			<div className="relative mb-6 lg:mb-0 lg:pl-10">
				<div className="lg:sticky lg:top-6">
					<h2 id={`${id}-t`} className="sign flex items-center gap-3 text-3xl lg:block lg:text-[2rem]">
						<span
							aria-hidden
							className="size-[22px] shrink-0 rounded-full border-4 border-rule-strong bg-paper lg:absolute lg:top-1.5 lg:-left-10"
						/>
						{title}
						<span aria-hidden className="h-1 grow bg-rule-strong lg:hidden" />
					</h2>
					{finding && <div className="mt-3 max-w-prose text-ink-2 lg:text-[0.95rem]">{finding}</div>}
				</div>
			</div>
			<div className="min-w-0 space-y-12">{children}</div>
		</section>
	);
}

export const Line = ({ children }: { children: ReactNode }) => <div className="mt-16">{children}</div>;
