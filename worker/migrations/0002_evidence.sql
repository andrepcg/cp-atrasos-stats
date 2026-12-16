-- Evidence for telling this run's delays from an earlier run's, see believable() in rules.ts.
-- live_day: latest run date on which the live feed showed the train running.
ALTER TABLE roster ADD COLUMN live_day TEXT;
-- settled: signature of CP's delays when the last known run was settled; '' = CP had none, null = not known.
ALTER TABLE roster ADD COLUMN settled TEXT;

-- trips.overlay now tells "CP had no delays before the departure" ('') from "not known" (null).
UPDATE trips SET overlay = '' WHERE overlay IS NULL AND due IS NOT NULL AND strftime('%s', first_seen) / 60 < dep_at;
