import type { StationSummary } from '@cp/shared';

export interface Box {
	west: number;
	east: number;
	south: number;
	north: number;
}
export type Located = StationSummary & { lat: number; lon: number };

/** A degree of longitude is this much shorter than one of latitude in the middle of the country. */
const LON_SCALE = Math.cos((39.6 * Math.PI) / 180);

/** width / height */
export const aspect = (b: Box) => ((b.east - b.west) * LON_SCALE) / (b.north - b.south);
export const inBox = (b: Box, lon: number, lat: number) => lon > b.west && lon < b.east && lat > b.south && lat < b.north;

/** Equirectangular, true to shape at this size. */
export function projection(b: Box, width: number): (lon: number, lat: number) => [x: number, y: number] {
	const perDegree = width / ((b.east - b.west) * LON_SCALE);
	return (lon, lat) => [(lon - b.west) * LON_SCALE * perDegree, (b.north - lat) * perDegree];
}

export interface Place {
	name: string;
	lon: number;
	lat: number;
	side: 'left' | 'right' | 'above' | 'below';
}

export interface Dot {
	station: Located;
	x: number;
	y: number;
	r: number;
}

/** Area grows with traffic; `busiest` is the same for every map, so that sizes compare. */
export const radius = (trips: number, busiest: number) => 2 + 5.5 * Math.sqrt(busiest > 0 ? trips / busiest : 0);

export function nearest(dots: readonly Dot[], x: number, y: number, reach = 22): Dot | null {
	let best: Dot | null = null;
	let min = reach;
	for (const d of dots) {
		const far = Math.hypot(d.x - x, d.y - y);
		if (far < min) {
			min = far;
			best = d;
		}
	}
	return best;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The closest station in the direction of an arrow key; straight ahead counts more than sideways. */
export function step(dots: readonly Dot[], from: Dot, key: string): Dot | null {
	const dir = ARROWS[key];
	if (!dir) return null;
	let best: Dot | null = null;
	let min = Infinity;
	for (const d of dots) {
		const dx = d.x - from.x;
		const dy = d.y - from.y;
		const ahead = dx * dir[0] + dy * dir[1];
		const aside = Math.abs(dx * dir[1] + dy * dir[0]);
		if (d === from || ahead <= 0 || aside > ahead * 2) continue;
		const cost = ahead + aside * 2;
		if (cost < min) {
			min = cost;
			best = d;
		}
	}
	return best;
}
export const isArrow = (key: string) => key in ARROWS;
