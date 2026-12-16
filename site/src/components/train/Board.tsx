import type { TrainSummary } from '@cp/shared';
import { formatDuration } from '../../lib/format.ts';
import { StationLink } from '../links.tsx';
import { journey } from './runs.ts';

/** The train's current timetable, as a station sign. */
export function Board({ info }: { info: TrainSummary }) {
	const time = journey(info.departure, info.arrival);
	return (
		<dl className="on-plate relative grid gap-y-5 rounded-[3px] bg-plate px-5 py-5 text-plate-ink sm:grid-cols-[auto_minmax(3rem,1fr)_auto] sm:items-end sm:gap-x-6 sm:px-6">
			<Stop label="Partida" time={info.departure} code={info.originCode} name={info.originName} />
			<div aria-hidden className="hidden pb-2.5 text-center text-sm text-plate-ink-2 sm:block">
				{time !== null && formatDuration(time)}
				<div className="mt-1 flex items-center">
					<span className="size-3 rounded-full border-[3px] border-plate-ink" />
					<span className="h-[3px] grow bg-plate-ink" />
					<span className="size-3 rounded-full bg-plate-ink" />
				</div>
			</div>
			<Stop label="Chegada" time={info.arrival} code={info.destinationCode} name={info.destinationName} />
			{time !== null && <div className="sr-only">Duração prevista: {formatDuration(time)}</div>}
		</dl>
	);
}

function Stop({ label, time, code, name }: { label: string; time: string | null; code: string; name: string }) {
	return (
		<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline sm:block">
			<dt className="col-span-2 text-sm text-plate-ink-2">{label}</dt>
			<dd className="figure tabular text-[2rem] sm:mt-1 sm:text-[2.75rem]">{time ?? '—'}</dd>
			<dd className="sign text-xl sm:mt-1.5">
				<StationLink code={code} name={name} />
			</dd>
		</div>
	);
}
