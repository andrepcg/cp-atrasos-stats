export const TIME_ZONE = 'Europe/Lisbon';

/** Trains that start before midnight keep the previous run date, so the service day turns at 04:00. */
export const SERVICE_DAY_START_HOUR = 4;

const fmt = new Intl.DateTimeFormat('en-GB', {
	timeZone: TIME_ZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23',
});

export interface LisbonTime {
	/** YYYY-MM-DD */
	date: string;
	hour: number;
	minute: number;
}

export function lisbonTime(at: Date): LisbonTime {
	const p: Record<string, string> = {};
	for (const { type, value } of fmt.formatToParts(at)) p[type] = value;
	return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

/** Pure calendar arithmetic on YYYY-MM-DD, independent of time zones and DST. */
export function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** The run date that is "today" for the network at instant `at`. */
export function serviceDay(at: Date): string {
	const t = lisbonTime(at);
	return t.hour < SERVICE_DAY_START_HOUR ? addDays(t.date, -1) : t.date;
}

/** Strict calendar date: right shape and a day that exists. */
export function isDate(s: unknown): s is string {
	if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const t = Date.parse(`${s}T00:00:00Z`);
	return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** Weekday index: 0 = Monday … 6 = Sunday. */
export function weekday(date: string): number {
	return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** "HH:MM" or "HH:MM:SS" → minutes since midnight, null when absent or malformed. */
export function parseHm(s: string | null | undefined): number | null {
	const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s ?? '');
	if (!m) return null;
	const h = Number(m[1]);
	const min = Number(m[2]);
	return h < 24 && min < 60 ? h * 60 + min : null;
}

export function formatHm(minutes: number): string {
	const m = ((minutes % 1440) + 1440) % 1440;
	return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * CP returns stops as an unordered object of wall-clock times. Order them by time, starting
 * after the largest gap of the day, which also handles trains that cross midnight.
 * Stops without any time go last, in input order.
 */
export function orderStops<T extends { arrival?: string | null; departure?: string | null }>(stops: readonly T[]): T[] {
	const timed: { s: T; t: number }[] = [];
	const untimed: T[] = [];
	for (const s of stops) {
		const t = parseHm(s.arrival) ?? parseHm(s.departure);
		if (t === null) untimed.push(s);
		else timed.push({ s, t });
	}
	timed.sort((a, b) => a.t - b.t);
	let start = 0;
	let best = -1;
	for (let i = 0; i < timed.length; i++) {
		const prev = timed[(i + timed.length - 1) % timed.length]!.t;
		const gap = (timed[i]!.t - prev + 1440) % 1440;
		if (gap > best) {
			best = gap;
			start = i;
		}
	}
	return [...timed.slice(start), ...timed.slice(0, start)].map((x) => x.s).concat(untimed);
}
