import { Link } from 'react-router';
import { formatDateMedium } from '../lib/format.ts';

export const TrainLink = ({ n, className = '' }: { n: number; className?: string }) => (
	<Link to={`/comboios/${n}`} className={`link tabular font-semibold ${className}`}>
		{n}
	</Link>
);

export const StationLink = ({ code, name }: { code: string; name: string }) => (
	<Link to={`/estacoes/${encodeURIComponent(code)}`} className="link font-semibold">
		{name}
	</Link>
);

export const DayLink = ({ date, children }: { date: string; children?: React.ReactNode }) => (
	<Link to={`/dias/${date}`} className="link whitespace-nowrap">
		{children ?? formatDateMedium(date)}
	</Link>
);

/** Origin → destination, read out as "de X para Y". */
export const RouteName = ({ from, to }: { from: string; to: string }) => (
	<span>
		<span className="sr-only">de </span>
		{from}{' '}
		<span aria-hidden className="text-ink-2">
			→
		</span>
		<span className="sr-only">para</span>{' '}
		{to}
	</span>
);
