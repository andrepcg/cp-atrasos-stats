import type { RouteSummary } from '@cp/shared';
import { formatAvg, formatPct } from '../../lib/format.ts';
import { punctuality } from '../../lib/stats.ts';
import { Figure } from '../Figure.tsx';
import { RouteName } from '../links.tsx';
import { OnTimeBar } from './OnTimeBar.tsx';

export const routeKey = (r: RouteSummary) => `${r.originCode} ${r.destinationCode} ${r.serviceCode}`;

/** The few routes at one end of the ranking. */
export function RouteList({ title, routes }: { title: string; routes: readonly RouteSummary[] }) {
	return (
		<Figure title={title}>
			<ol className="border-t border-rule-strong">
				{routes.map((r, i) => (
					<li key={routeKey(r)} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-2 border-b border-rule py-3">
						<span aria-hidden className="tabular text-ink-2">
							{i + 1}
						</span>
						<div className="min-w-0">
							<div className="font-semibold">
								<RouteName from={r.originName} to={r.destinationName} />
							</div>
							<div className="text-sm text-ink-2">
								{r.serviceName}, atraso médio {formatAvg(r.avgDelay)}
							</div>
						</div>
						<div className="figure text-2xl">
							{formatPct(punctuality(r), 0)}
							<span className="sr-only"> a horas</span>
						</div>
						<div className="col-span-2 col-start-2 mt-2">
							<OnTimeBar share={punctuality(r)!} className="h-2" />
						</div>
					</li>
				))}
			</ol>
		</Figure>
	);
}
