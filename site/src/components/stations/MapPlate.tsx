import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { MIN_SAMPLE } from '@cp/shared';
import { heatLevel } from '../../lib/delay.ts';
import { formatAvg, formatPct, plural } from '../../lib/format.ts';
import { lateShare } from '../../lib/stats.ts';
import { aspect, inBox, isArrow, nearest, projection, radius, step, type Box, type Dot, type Located, type Place } from './geo.ts';
import { NETWORK } from './network.ts';
import { perDay } from './traffic.ts';

const LABEL: Record<Place['side'], { dx: number; dy: number; anchor: 'start' | 'middle' | 'end' }> = {
	left: { dx: -11, dy: 4, anchor: 'end' },
	right: { dx: 11, dy: 4, anchor: 'start' },
	above: { dx: 0, dy: -12, anchor: 'middle' },
	below: { dx: 0, dy: 20, anchor: 'middle' },
};
const CARD = 216;

/**
 * One map. Pointer: nearest station, click opens it. Touch: the first tap shows the details with a
 * link. Keyboard: one tab stop, arrows walk from station to station, Enter opens.
 */
export function MapPlate({
	name,
	box,
	stations,
	places,
	holes = [],
	busiest,
	days,
	match,
	words = [],
}: {
	name: string;
	box: Box;
	stations: readonly Located[];
	places: readonly Place[];
	/** areas that have a map of their own */
	holes?: readonly { name: string; box: Box }[];
	busiest: number;
	/** days with data, to turn totals into stops per day */
	days: number;
	/** codes that answer the search; null when there is none */
	match: ReadonlySet<string> | null;
	/** orientation text: sea and neighbour */
	words?: readonly { text: string; lon: number; lat: number; turn?: number }[];
}) {
	const wrap = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(0);
	const [active, setActive] = useState<{ code: string; by: 'mouse' | 'touch' | 'keys' } | null>(null);
	const pointer = useRef('mouse');
	const navigate = useNavigate();

	useEffect(() => {
		const el = wrap.current!;
		const ro = new ResizeObserver(() => setWidth(el.clientWidth));
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const height = width / aspect(box);
	const at = useMemo(() => projection(box, width), [box, width]);
	const dots = useMemo<Dot[]>(
		() =>
			stations
				.filter((s) => inBox(box, s.lon, s.lat) && !holes.some((h) => inBox(h.box, s.lon, s.lat)))
				.map((station) => {
					const [x, y] = at(station.lon, station.lat);
					return { station, x, y, r: radius(station.trips, busiest) };
				})
				.sort((a, b) => b.r - a.r),
		[stations, box, holes, at, busiest],
	);
	const lines = useMemo(
		() => NETWORK.map((l) => l.map(([lon, lat]) => at(lon, lat).map((v) => v.toFixed(1)).join(',')).join(' ')),
		[at],
	);
	const reachable = match ? dots.filter((d) => match.has(d.station.code)) : dots;
	const current = active && (dots.find((d) => d.station.code === active.code) ?? null);
	const open = (d: Dot) => navigate(`/estacoes/${encodeURIComponent(d.station.code)}`);

	const under = (e: MouseEvent<SVGSVGElement>) => {
		const r = e.currentTarget.getBoundingClientRect();
		return nearest(reachable, e.clientX - r.left, e.clientY - r.top);
	};
	const onMove = (e: PointerEvent<SVGSVGElement>) => {
		if (e.pointerType !== 'mouse') return;
		const d = under(e);
		if (d?.station.code !== active?.code) setActive(d && { code: d.station.code, by: 'mouse' });
	};
	const onClick = (e: MouseEvent<SVGSVGElement>) => {
		const d = under(e);
		if (d && pointer.current === 'mouse') open(d);
		else setActive(d && { code: d.station.code, by: 'touch' });
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') return setActive(null);
		if (e.key === 'Enter' && current) return open(current);
		if (!isArrow(e.key) || !reachable.length) return;
		e.preventDefault();
		const next = current ? step(reachable, current, e.key) : reachable[0]!;
		if (next) setActive({ code: next.station.code, by: 'keys' });
	};

	return (
		<div ref={wrap} className="relative" style={{ aspectRatio: String(aspect(box)) }}>
			{width > 0 && (
				<svg
					role="application"
					aria-roledescription="mapa"
					aria-label={`${name}: ${plural(reachable.length, 'estação', 'estações')}. Use as setas para passar de estação em estação e Enter para abrir.`}
					tabIndex={0}
					width={width}
					height={height}
					className={`absolute inset-0 overflow-hidden rounded-[2px] ${current && active.by === 'mouse' ? 'cursor-pointer' : ''}`}
					onPointerDown={(e) => (pointer.current = e.pointerType)}
					onPointerMove={onMove}
					onPointerLeave={(e) => e.pointerType === 'mouse' && active?.by === 'mouse' && setActive(null)}
					onClick={onClick}
					onKeyDown={onKeyDown}
					onFocus={(e) => {
						if (!active && reachable[0] && e.currentTarget.matches(':focus-visible')) setActive({ code: reachable[0].station.code, by: 'keys' });
					}}
					onBlur={() => active?.by === 'keys' && setActive(null)}
				>
					<g aria-hidden className="select-none">
						{words.map((w) => {
							const [x, y] = at(w.lon, w.lat);
							return (
								<text
									key={w.text}
									x={x}
									y={y}
									transform={w.turn ? `rotate(${w.turn} ${x} ${y})` : undefined}
									textAnchor="middle"
									className="fill-ink-2 text-[0.8rem] tracking-[0.18em]"
								>
									{w.text}
								</text>
							);
						})}
						<g fill="none" className="stroke-control" strokeWidth={1.25} strokeLinejoin="round" opacity={0.75}>
							{lines.map((points, i) => (
								<polyline key={i} points={points} />
							))}
						</g>
						{holes.map((h) => {
							const [x, y] = at(h.box.west, h.box.north);
							const [x2, y2] = at(h.box.east, h.box.south);
							return (
								<g key={h.name}>
									<rect x={x} y={y} width={x2 - x} height={y2 - y} className="fill-paper-2 stroke-ink" strokeWidth={1.5} />
									<text x={(x + x2) / 2} y={(y + y2) / 2 + 4} textAnchor="middle" className="fill-ink text-[0.75rem] font-semibold">
										{h.name}
									</text>
								</g>
							);
						})}
						{dots.map(({ station: s, x, y, r }) => {
							const few = s.measured < MIN_SAMPLE;
							const off = match && !match.has(s.code);
							const hit = match && !off;
							return (
								<circle
									key={s.code}
									data-swatch
									cx={x}
									cy={y}
									r={(few ? 2.5 : r) + (hit ? 1.5 : 0)}
									className={few ? 'fill-paper stroke-control' : 'stroke-ink'}
									style={few ? undefined : { fill: `var(--heat-${heatLevel(lateShare(s)!)})` }}
									strokeWidth={hit ? 2 : few ? 1 : 0.75}
									strokeDasharray={few ? '1.5 1' : undefined}
									opacity={off ? 0.15 : 1}
								/>
							);
						})}
						{places.map((p) => {
							const [x, y] = at(p.lon, p.lat);
							const l = LABEL[p.side];
							return (
								<text
									key={p.name}
									x={x + l.dx}
									y={y + l.dy}
									textAnchor={l.anchor}
									className="fill-ink stroke-paper text-[0.75rem] font-medium"
									strokeWidth={3}
									strokeLinejoin="round"
									style={{ paintOrder: 'stroke' }}
								>
									{p.name}
								</text>
							);
						})}
						{current && <circle cx={current.x} cy={current.y} r={Math.max(current.r, 3) + 3} fill="none" className="stroke-ink" strokeWidth={2.5} />}
					</g>
				</svg>
			)}
			{current && (
				<Card
					dot={current}
					days={days}
					link={active!.by === 'touch'}
					left={Math.min(Math.max(0, current.x - CARD / 2), Math.max(0, width - CARD))}
					// above the station when there is room
					top={current.y > 130 ? undefined : current.y + current.r + 10}
					bottom={current.y > 130 ? height - current.y + current.r + 10 : undefined}
				/>
			)}
			<p aria-live="polite" className="sr-only">
				{current && active!.by === 'keys' && describe(current.station)}
			</p>
		</div>
	);
}

const few = (s: Located) => s.measured < MIN_SAMPLE;
const describe = (s: Located) =>
	few(s)
		? `${s.name}: ${plural(s.measured, 'medição', 'medições')}, poucas para uma percentagem`
		: `${s.name}: ${formatPct(lateShare(s))} com 5 minutos ou mais de atraso, atraso médio ${formatAvg(s.avgDelay)}`;

function Card({ dot, days, link, ...place }: { dot: Dot; days: number; link: boolean; left: number; top?: number; bottom?: number }) {
	const s = dot.station;
	return (
		<div
			className={`absolute z-10 rounded-[3px] border border-control bg-paper px-3 py-2 text-sm shadow-[0_6px_20px_rgb(5_8_15/0.18)] ${link ? '' : 'pointer-events-none'}`}
			style={{ width: CARD, ...place }}
		>
			<p className="font-semibold">{s.name}</p>
			{few(s) ? (
				<p className="text-ink-2">{s.measured === 0 ? 'Sem medições' : `Só ${plural(s.measured, 'medição', 'medições')}`}: sem classificação</p>
			) : (
				<dl className="tabular grid grid-cols-[1fr_auto] gap-x-3">
					<dt className="text-ink-2">5 min ou mais</dt>
					<dd className="text-right font-semibold">{formatPct(lateShare(s))}</dd>
					<dt className="text-ink-2">Atraso médio</dt>
					<dd className="text-right font-semibold">{formatAvg(s.avgDelay)}</dd>
				</dl>
			)}
			<p className="text-ink-2">{perDay(s.trips, days)}</p>
			{link && (
				<Link to={`/estacoes/${encodeURIComponent(s.code)}`} className="link inline-flex min-h-11 items-center font-semibold">
					Ver estação
				</Link>
			)}
		</div>
	);
}
