import type { ReactNode } from 'react';

/** Top of every page except "/". `eyebrow` is for a real parent link or category, not decoration. */
export const PageHeader = ({ title, eyebrow, children }: { title: ReactNode; eyebrow?: ReactNode; children?: ReactNode }) => (
	<header className="mt-8 mb-8 md:mt-12">
		{eyebrow && <div className="mb-2 text-sm text-ink-2">{eyebrow}</div>}
		<h1 className="sign text-4xl md:text-6xl">{title}</h1>
		{children && <div className="mt-4 max-w-2xl text-lg text-ink-2">{children}</div>}
	</header>
);
