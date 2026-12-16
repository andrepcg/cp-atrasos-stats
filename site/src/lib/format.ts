/** pt-PT formatting. Every number, delay and date on the site goes through here. Delays are SECONDS. */

export const DASH = '—';
const NBSP = ' ';

const int = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 });
const dec1 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const formatInt = (n: number | null | undefined) => (n == null ? DASH : int.format(n));
export const formatDecimal = (n: number | null | undefined) => (n == null ? DASH : dec1.format(n));

/** "1 comboio", "12 345 comboios" */
export const plural = (n: number, one: string, many: string) => `${int.format(n)}${NBSP}${n === 1 ? one : many}`;

/** Share between 0 and 1 → "88,2%". Null (nothing measured) → "—". Never rounds a real share to 0% or 100%. */
export function formatPct(share: number | null | undefined, digits: 0 | 1 = 1): string {
	if (share == null || !Number.isFinite(share)) return DASH;
	const step = digits ? 0.1 : 1;
	let v = share * 100;
	if (v === 0) return '0%';
	if (v > 0 && v < step / 2) return `<${digits ? dec1.format(step) : int.format(step)}%`;
	if (v < 100 && v > 100 - step / 2) v = 100 - step;
	return `${(digits ? dec1 : int).format(v)}%`;
}

/** a / b, null when b is 0. */
export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

/** Average or median delay: "3,6 min". Keeps one decimal below 10 min, then whole minutes / hours. */
export function formatAvg(s: number | null | undefined): string {
	if (s == null) return DASH;
	if (Math.abs(s) < 600) return `${dec1.format(s / 60).replace('-', '−')}${NBSP}min`;
	return formatDuration(s);
}

/** Whole minutes: "7 min", "1 h 05". A delay is floored, so 4 min 59 s is never shown as 5. */
export function formatDuration(s: number): string {
	const min = Math.floor(Math.abs(s) / 60);
	const sign = s <= -60 ? '−' : '';
	if (min < 60) return `${sign}${min}${NBSP}min`;
	return `${sign}${Math.floor(min / 60)}${NBSP}h${NBSP}${String(min % 60).padStart(2, '0')}`;
}

/** One train's delay: "+43 min", "+1 h 12", "à tabela", "−2 min" (early). */
export function formatDelay(s: number | null | undefined): string {
	if (s == null) return DASH;
	if (Math.abs(s) < 60) return 'à tabela';
	return (s > 0 ? '+' : '') + formatDuration(s);
}

const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const dateFmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-PT', { timeZone: 'UTC', ...o });
const long = dateFmt({ day: 'numeric', month: 'long', year: 'numeric' });
const longNoYear = dateFmt({ day: 'numeric', month: 'long' });
const withWeekday = dateFmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthYear = dateFmt({ month: 'long', year: 'numeric' });
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "15 de dezembro de 2026" */
export const formatDate = (d: string) => long.format(utc(d));
/** "15 de dezembro" */
export const formatDayMonth = (d: string) => longNoYear.format(utc(d));
/** "terça-feira, 15 de dezembro de 2026" */
export const formatDateLong = (d: string) => withWeekday.format(utc(d));
/** "15 dez" — axes and dense tables */
export const formatDateShort = (d: string) => `${Number(d.slice(8))}${NBSP}${MONTHS[Number(d.slice(5, 7)) - 1]}`;
/** "15 dez 2026" */
export const formatDateMedium = (d: string) => `${formatDateShort(d)}${NBSP}${d.slice(0, 4)}`;
/** "dezembro de 2026" */
export const formatMonth = (yyyyMm: string) => monthYear.format(utc(`${yyyyMm}-01`));

/** Index 0 = Monday, as in weekday() from @cp/shared. */
export const WEEKDAYS = ['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'];
export const WEEKDAYS_SHORT = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
/** "às sextas-feiras", "aos sábados" */
export const ON_WEEKDAY = [
	'às segundas-feiras',
	'às terças-feiras',
	'às quartas-feiras',
	'às quintas-feiras',
	'às sextas-feiras',
	'aos sábados',
	'aos domingos',
];

const clock = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' });
/** UTC ISO instant → "14:32" in Lisbon */
export const formatClock = (iso: string) => clock.format(new Date(iso));

/** 18 → "18h" */
export const formatHour = (h: number) => `${h}h`;

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Lower case without accents, for searching. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const STATUS: Record<string, string> = {
	NOT_STARTED: 'Por iniciar',
	AT_ORIGIN: 'Na origem',
	IN_TRANSIT: 'Em marcha',
	NEAR_NEXT: 'A chegar à próxima estação',
	AT_STATION: 'Na estação',
	COMPLETED: 'Terminado',
	CANCELLED: 'Suprimido',
	UNTRACKED: 'Sem tempo real',
};
export const formatStatus = (s: string) => STATUS[s] ?? 'Desconhecido';
