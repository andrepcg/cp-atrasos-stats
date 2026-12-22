-- running, delayed_5m: null = the live feed was down. SQLite cannot drop a NOT NULL, hence the new table.
CREATE TABLE network_minute_new (
	ts           TEXT    NOT NULL PRIMARY KEY,
	running      INTEGER,
	cancelled    INTEGER NOT NULL,
	avg_delay    INTEGER,
	median_delay INTEGER,
	p90_delay    INTEGER,
	max_delay    INTEGER,
	delayed_5m   INTEGER
) WITHOUT ROWID;

-- comboios.live answered with an empty list from 2026-12-19 18:16 UTC on, which was stored as "0 running".
INSERT INTO network_minute_new (ts, running, cancelled, avg_delay, median_delay, p90_delay, max_delay, delayed_5m)
SELECT ts, CASE WHEN running = 0 AND ts >= '2026-12-19T18:16' THEN NULL ELSE running END, cancelled, avg_delay, median_delay, p90_delay, max_delay,
	CASE WHEN running = 0 AND ts >= '2026-12-19T18:16' THEN NULL ELSE delayed_5m END
FROM network_minute;

DROP TABLE network_minute;
ALTER TABLE network_minute_new RENAME TO network_minute;
