import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

export function useMedia(query: string): boolean {
	return useSyncExternalStore(
		useCallback(
			(l) => {
				const m = matchMedia(query);
				m.addEventListener('change', l);
				return () => m.removeEventListener('change', l);
			},
			[query],
		),
		() => matchMedia(query).matches,
	);
}
/** Below Tailwind's md breakpoint. */
export const useIsNarrow = () => useMedia('(max-width: 47.99rem)');

/** Sets "<title> · Atrasos". */
export function usePageTitle(title: string): void {
	useEffect(() => {
		document.title = title ? `${title} · Atrasos` : 'Atrasos: quando, onde e que comboios da CP se atrasam';
	}, [title]);
}

/** True once the element has come near the viewport; use it to postpone heavy downloads. */
export function useSeen<E extends Element>(): [(el: E | null) => void, boolean] {
	const [el, setEl] = useState<E | null>(null);
	const [seen, setSeen] = useState(false);
	useEffect(() => {
		if (!el || seen) return;
		const io = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: '400px' });
		io.observe(el);
		return () => io.disconnect();
	}, [el, seen]);
	return [setEl, seen];
}
