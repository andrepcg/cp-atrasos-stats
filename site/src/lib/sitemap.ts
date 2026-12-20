import type { MetaFile, StationsFile, TrainsFile } from '@cp/shared';

/** Where the site is published. The build can point it elsewhere with SITE_URL. */
export const SITE_URL = 'https://atrasos.andrepcg.ovh';

/** Pages that exist whatever the data. */
const STATIC_PAGES = ['/', '/comboios', '/estacoes', '/rotas', '/dados'];

interface Entry {
	path: string;
	lastmod?: string | null | undefined;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * sitemap.xml for every page the archive has: the fixed pages, each day with data, each train and
 * each station. Without data (a fresh checkout, the first day of collection) it lists the fixed
 * pages only. A sitemap holds at most 50 000 addresses; this one grows by one a day.
 */
export function buildSitemap(
	base: string,
	meta: MetaFile | null,
	trains: TrainsFile | null,
	stations: StationsFile | null,
): string {
	const root = base.replace(/\/+$/, '');
	const updated = meta?.lastDate ?? null;
	const entries: Entry[] = [
		...STATIC_PAGES.map((path) => ({ path, lastmod: updated })),
		...(meta?.days ?? []).filter((d) => d.status !== 'missing').map((d) => ({ path: `/dias/${d.date}`, lastmod: d.date })),
		...(trains?.trains ?? []).map((t) => ({ path: `/comboios/${t.trainNumber}`, lastmod: t.lastDate })),
		...(stations?.stations ?? []).map((s) => ({ path: `/estacoes/${encodeURIComponent(s.code)}`, lastmod: updated })),
	];
	const urls = entries.map(({ path, lastmod }) => {
		const loc = `<loc>${escape(root + path)}</loc>`;
		return lastmod ? `<url>${loc}<lastmod>${lastmod}</lastmod></url>` : `<url>${loc}</url>`;
	});
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...urls,
		'</urlset>',
		'',
	].join('\n');
}
