import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const listeners = new Set<() => void>();
const read = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
const apply = (t: Theme) => {
	document.documentElement.dataset.theme = t;
	for (const l of listeners) l();
};

function stored(): string | null {
	try {
		return localStorage.getItem('tema');
	} catch {
		return null;
	}
}

// follow the system until the reader chooses (public/theme.js sets the first value)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
	if (!stored()) apply(e.matches ? 'dark' : 'light');
});

export function setTheme(t: Theme): void {
	try {
		localStorage.setItem('tema', t);
	} catch {
		// private mode: the choice lasts until reload
	}
	apply(t);
}

export const useTheme = () =>
	useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		read,
		() => 'light' as const,
	);
