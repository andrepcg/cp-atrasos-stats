import type { MetaFile, StationsFile, TrainsFile } from '@cp/shared';
import { describe, expect, it } from 'vitest';
import { buildSitemap } from '../src/lib/sitemap.ts';

const meta = {
	firstDate: '2026-12-16',
	lastDate: '2026-12-18',
	days: [
		{ date: '2026-12-16', status: 'partial', trips: 1369, minutes: 706 },
		{ date: '2026-12-17', status: 'missing', trips: 0, minutes: 0 },
		{ date: '2026-12-18', status: 'ok', trips: 1400, minutes: 1200 },
	],
} as MetaFile;
const trains = { trains: [{ trainNumber: 523, lastDate: '2026-12-18' }] } as TrainsFile;
const stations = { stations: [{ code: '94-31039' }, { code: 'A&B' }] } as StationsFile;

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);

describe('buildSitemap', () => {
	it('lists the fixed pages, days with data, trains and stations', () => {
		const xml = buildSitemap('https://example.test/', meta, trains, stations);
		expect(locs(xml)).toEqual([
			'https://example.test/',
			'https://example.test/comboios',
			'https://example.test/estacoes',
			'https://example.test/rotas',
			'https://example.test/dados',
			'https://example.test/dias/2026-12-16',
			'https://example.test/dias/2026-12-18',
			'https://example.test/comboios/523',
			'https://example.test/estacoes/94-31039',
			'https://example.test/estacoes/A%26B',
		]);
		expect(xml).toContain('<url><loc>https://example.test/comboios/523</loc><lastmod>2026-12-18</lastmod></url>');
		expect(xml).toContain('<url><loc>https://example.test/dias/2026-12-16</loc><lastmod>2026-12-16</lastmod></url>');
		expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
	});

	it('lists only the fixed pages, without dates, when there is no data yet', () => {
		const xml = buildSitemap('https://example.test', null, null, null);
		expect(locs(xml)).toHaveLength(5);
		expect(xml).not.toContain('<lastmod>');
	});

	it('escapes XML special characters in addresses', () => {
		const xml = buildSitemap('https://example.test/a&b', null, null, null);
		expect(xml).toContain('<loc>https://example.test/a&amp;b/</loc>');
	});
});
