/** Pure logic of the day page: neighbouring days, and the holes in what was collected. */
import { addDays, lisbonTime, SERVICE_DAY_START_HOUR, type DayCoverage, type DayFile } from '@cp/shared';

const SLOT_MS = 300_000;

/** UTC milliseconds of 04:00 in Lisbon, when the service day of `date` starts. Lisbon is UTC+0 or UTC+1. */
export function serviceStart(date: string): number {
	const t = Date.parse(`${date}T0${SERVICE_DAY_START_HOUR}:00:00Z`);
	return lisbonTime(new Date(t)).hour === SERVICE_DAY_START_HOUR ? t : t - 3_600_000;
}

export type Sample = DayFile['network'][number];
/** The whole service day in steps of 5 min; null where nothing was collected. */
export function networkSlots(date: string, network: readonly Sample[]): { at: number; sample: Sample | null }[] {
	const from = serviceStart(date);
	const n = Math.round((serviceStart(addDays(date, 1)) - from) / SLOT_MS);
	const out = Array.from({ length: n }, (_, i): { at: number; sample: Sample | null } => ({ at: from + i * SLOT_MS, sample: null }));
	for (const s of network) {
		const slot = out[Math.floor((Date.parse(s.ts) - from) / SLOT_MS)];
		if (slot) slot.sample = s;
	}
	return out;
}

/** Holes of 15 min or more between 05:00 and 01:00, the hours that count for coverage. */
export function gaps(slots: readonly { at: number; sample: Sample | null }[]): { from: number; to: number }[] {
	const start = slots[0]!.at + 3_600_000;
	const end = slots.at(-1)!.at + SLOT_MS - 3 * 3_600_000;
	const out: { from: number; to: number }[] = [];
	for (const s of slots) {
		if (s.sample || s.at < start || s.at >= end) continue;
		const last = out.at(-1);
		if (last?.to === s.at) last.to += SLOT_MS;
		else out.push({ from: s.at, to: s.at + SLOT_MS });
	}
	return out.filter((g) => g.to - g.from >= 3 * SLOT_MS);
}

export interface Neighbour {
	date: string;
	/** days without data in between */
	skipped: number;
}
/** Nearest days with data on each side. `date` may be missing from the archive, or outside of it. */
export function neighbours(days: readonly DayCoverage[], date: string): { prev: Neighbour | null; next: Neighbour | null } {
	const open = days.filter((d) => d.status !== 'missing');
	const pick = (d: DayCoverage | undefined): Neighbour | null =>
		d ? { date: d.date, skipped: days.filter((x) => x.status === 'missing' && (d.date < date ? x.date > d.date && x.date < date : x.date < d.date && x.date > date)).length } : null;
	return { prev: pick(open.findLast((d) => d.date < date)), next: pick(open.find((d) => d.date > date)) };
}
