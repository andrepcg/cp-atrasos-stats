import { formatDecimal, formatInt } from '../../lib/format.ts';

/** "105 paragens por dia", over the days with data. */
export function perDay(trips: number, days: number): string {
	const n = days > 0 ? trips / days : 0;
	const text = n >= 10 ? formatInt(n) : formatDecimal(n);
	return `${text} ${text === '1,0' ? 'paragem' : 'paragens'} por dia`;
}
