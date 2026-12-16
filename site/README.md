# Site

Static SPA in European Portuguese. Vite, React 19, React Router 8, Tailwind 4, ECharts 6. Reads `/agg/*.json` (contract: `shared/src/agg.ts`) and, for the live strip only, `/api/today`.

```
npm run synthetic
node pipeline/src/aggregate.ts --data .synthetic/data   # demo data → site/public/agg
npm run dev -w site                                  # :5173, /api → :8787 (override with API_PROXY)
npm run typecheck -w site && npm test -w site && npm run build -w site
```

## Look

Light is the printed timetable, dark is the departure board. One typeface (Archivo, variable width): headings and station-sign text are narrow and heavy (`.sign`), large figures use `.figure`, columns of numbers `.tabular`. Structure comes from rules (4 px on top of a block, 1 px between rows), not from cards or shadows. The page is a line and each question is a stop on it (`<Line><Section/></Line>`).

**Two hues carry data: blue = on time, vermilion = late, more ink = later.** Nothing else is coloured. Text uses ink tokens, never data colours, and a colour always has text beside it.

| Token (CSS var / Tailwind) | Use |
|---|---|
| `paper`, `paper-2` | background; hover and quiet panels |
| `ink`, `ink-2` | text; secondary text (both AA on both papers) |
| `rule`, `rule-strong`, `control` | row lines; block lines; borders of inputs |
| `plate`, `plate-2`, `plate-ink`, `plate-ink-2` | dark signs: header and live strip. Add `.on-plate` for the focus ring, `.board` for delay colours |
| `delay-0…4` | delay of a run: <5, 5–14, 15–29, 30–59, ≥60 min |
| `.heat-0…5` | share of trains ≥5 min late, background and text together |
| `good`, `bad` | text of a change, always with "melhor"/"pior" |
| `.hatch`, `.hatch-cancel`, `.partial` | no data; suprimido; incomplete collection |

Both scales were checked with the `dataviz` validator (`--ordinal`, light `#ffffff`, dark `#0e1424`). Do not add hues. If you need to tell several series apart, use small multiples or grey plus one highlight.

## Components (`src/components`)

| | |
|---|---|
| `PageHeader` | `h1` and intro of every page but `/` |
| `Section`, `Line` | question, `finding` (the answer in a sentence), evidence |
| `Figure` | frame of every chart: title, note, legend, and `table` for "Ver tabela" (required for canvas charts) |
| `Chart` | ECharts, loaded on demand. `option` is a `useCallback` taking `ChartTokens`; start from `chartBase`, `axisX`, `axisY`, build tooltips with `tooltip()`. `label` is the spoken summary, `onPick(index)` a click on a category |
| `DataTable` | sortable, 100 rows at a time. `ranked` columns plus `measured` keep small samples last. `from: 'md'` hides a column on narrow screens, so repeat the essentials in the first cell |
| `RankList` | top-10 list. `single` when rows are single runs (delay colours), otherwise neutral bars |
| `Kpi`, `KpiRow` | row of figures with change |
| `DelayValue`, `RunResult`, `DelayBar`, `DelayLegend`, `HeatLegend`, `Swatch` | the delay scale (`delay.tsx`) |
| `TrainLink`, `StationLink`, `DayLink`, `RouteName` | always use these for links and origin → destination |
| `FilterBar`, `ServiceSelect` | period and service |
| `Loading`, `LoadError`, `Notice`, `LowSample`, `Stale` | states |
| `overview/HourGrid`, `Trend`, `Calendar`, `Chances` | written for `/`, reusable when the data has the same shape |

New ECharts types or components are registered in `src/lib/echarts.ts` only.

## Data (`src/lib`)

- `data.ts`: `useMeta`, `useOverview`, `useDaily`, `useHourly(months)`, `useTrains`, `useTrain(n)`, `useStations`, `useStation(code)`, `useRoutes`, `useDay(date)`, `useDays(dates)`, `useToday`. They return `{ status, data, stale }`. `missing` means the file does not exist (unknown train, no such day, empty archive): give it its own message. Pass `null` for an invalid URL parameter. Files are cached for the session.
- `stats.ts`: pure sums over `daily`/`hourly` (`sumDaily`, `groupDaily`, `timeline`, `hourCells`) and rates (`punctuality`, `lateShare`, `cancelledShare`). The rate functions accept any object with the counts, so they work on every `Metrics`, `TrainSummary` or `StationSummary`.
- `filters.ts`: `useFilters(meta)`, kept in `?periodo=7|30|90|tudo`, `?de=&ate=`, `?servico=<code>`.
- `rankings.ts`: worst trains, runs and stations for a filter, with the `scope` really covered. Show `scope`.
- `format.ts`: every number, delay and date. `formatDelay` for one run ("+43 min"), `formatAvg` for averages ("3,6 min"), `formatPct(share)`, `plural`, `formatDate*`, `formatClock`, `formatStatus`.
- `delay.ts`: `delayClass`, `classCounts(hist)`, `heatLevel(share)`.
- `hooks.ts`: `usePageTitle`, `useIsNarrow`, `useSeen` (wait until near the viewport before heavy downloads).

## Rules

- A page is `src/pages/X.tsx` exporting `Component`, inside `<div className="page">`. All routes are already in `main.tsx`.
- Delays are seconds until they are formatted. "Pontual" / "a horas" is under 5 min at the destination, "suprimido" is cancelled.
- Never show a missing day as zero delays, and say when a day is `partial`.
- Fewer than `MIN_SAMPLE` measurements: show `LowSample` instead of a rate, and do not rank.
- pt-PT: comboio, estação, suprimido, ecrã, "a carregar", impersonal or third person. Sentence case, no exclamation marks.
- The CSP (`public/_headers`) allows this origin only: no inline scripts, no `style="…"` in HTML strings, no `data:` URLs, no map tiles. React's `style` prop is fine.
- Check at 375 px, in both themes, with the keyboard.
