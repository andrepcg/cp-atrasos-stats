import { useMemo, type ReactNode } from 'react';
import { MIN_SAMPLE, type StationSummary } from '@cp/shared';
import { HEAT_LABELS } from '../../lib/delay.ts';
import { plural } from '../../lib/format.ts';
import { Figure } from '../Figure.tsx';
import { radius, type Located } from './geo.ts';
import { MapPlate } from './MapPlate.tsx';
import { AREAS, CITIES, COUNTRY } from './places.ts';

const HOLES = AREAS.map((a) => ({ name: a.id === 'porto' ? 'Porto' : 'Lisboa', box: a.box }));
const WORDS = [
	{ text: 'Oceano Atlântico', lon: -9.46, lat: 40.75, turn: -90 },
	{ text: 'Espanha', lon: -6.86, lat: 39.9, turn: 90 },
];
const SAMPLES = [5, 50, 150];

/** The country on the left; on the right the two dense areas enlarged, and `children` under them. */
export function StationMap({
	stations,
	days,
	match,
	children,
}: {
	stations: readonly StationSummary[];
	days: number;
	match: ReadonlySet<string> | null;
	children?: ReactNode;
}) {
	const located = useMemo(() => stations.filter((s): s is Located => s.lat !== null && s.lon !== null), [stations]);
	const busiest = useMemo(() => Math.max(0, ...stations.map((s) => s.trips)), [stations]);
	const lost = stations.length - located.length;
	const shared = { stations: located, busiest, days, match };
	return (
		<Figure
			title="Mapa das estações"
			note={
				<>
					Quanto mais intensa a cor, maior a parte das paragens com atraso. Quanto maior o círculo, mais comboios param. As linhas são um
					esquema da rede.
					{lost > 0 && ` Sem localização, só na lista: ${plural(lost, 'estação', 'estações')}.`}
				</>
			}
			legend={<Legend busiest={busiest} days={days} few={located.some((s) => s.measured < MIN_SAMPLE)} />}
		>
			<div className="grid gap-x-10 gap-y-10 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:grid-cols-[22.5rem_minmax(0,1fr)]">
				<MapPlate name="Portugal" box={COUNTRY} places={CITIES} holes={HOLES} words={WORDS} {...shared} />
				<div className="space-y-10">
					<div className="grid gap-x-8 gap-y-8 xl:grid-cols-2">
						{AREAS.map((a) => (
							<div key={a.id}>
								<h4 className="mb-2 font-semibold">{a.name}</h4>
								<div className="border-[1.5px] border-ink">
									<MapPlate name={a.name} box={a.box} places={a.places} {...shared} />
								</div>
							</div>
						))}
					</div>
					{children}
				</div>
			</div>
		</Figure>
	);
}

function Legend({ busiest, days, few }: { busiest: number; days: number; few: boolean }) {
	const sizes = SAMPLES.filter((n) => n * days <= busiest * 1.1);
	return (
		<div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ink-2">
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
				<span>Paragens com 5 min ou mais de atraso</span>
				<ul className="flex gap-0.5">
					{HEAT_LABELS.map((l, i) => (
						<li key={l} data-swatch className={`heat-${i} tabular min-w-11 rounded-[2px] px-1 py-0.5 text-center text-xs`}>
							{l}
						</li>
					))}
				</ul>
			</div>
			<div className="flex items-center gap-3">
				<span>Paragens por dia</span>
				<ul className="flex items-center gap-3">
					{sizes.map((n) => {
						const r = radius(n * days, busiest);
						return (
							<li key={n} className="tabular flex items-center gap-1.5">
								<svg aria-hidden width={r * 2 + 1} height={r * 2 + 1}>
									<circle cx={r + 0.5} cy={r + 0.5} r={r} fill="none" className="stroke-ink" />
								</svg>
								{n}
							</li>
						);
					})}
				</ul>
			</div>
			{few && (
				<span className="flex items-center gap-2">
					<svg aria-hidden width="9" height="9">
						<circle cx="4.5" cy="4.5" r="3.5" className="fill-paper stroke-control" strokeDasharray="1.5 1" />
					</svg>
					menos de {MIN_SAMPLE} medições
				</span>
			)}
		</div>
	);
}
