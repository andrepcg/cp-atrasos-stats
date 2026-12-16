-- Primary keys only. D1 bills one written row per index touched, so WITHOUT ROWID (the primary key
-- IS the table) and no secondary indexes keep every upsert at one written row.
-- Timestamps are UTC ISO strings as written by Date.toISOString(). Delays are seconds.

CREATE TABLE trips (
	run_date         TEXT    NOT NULL,
	train_number     INTEGER NOT NULL,
	service_code     TEXT    NOT NULL,
	service_name     TEXT    NOT NULL,
	origin_code      TEXT    NOT NULL,
	origin_name      TEXT    NOT NULL,
	destination_code TEXT    NOT NULL,
	destination_name TEXT    NOT NULL,
	status           TEXT    NOT NULL,
	delay            INTEGER,
	max_delay        INTEGER,
	has_disruptions  INTEGER NOT NULL,
	occupancy        INTEGER,
	units_json       TEXT    NOT NULL, -- string[]
	stops_json       TEXT    NOT NULL, -- StopRecord[]
	first_seen       TEXT    NOT NULL,
	last_seen        TEXT    NOT NULL, -- last tick that changed the row
	finalized_at     TEXT,             -- first tick that saw a final status
	cancelled        INTEGER GENERATED ALWAYS AS (status = 'CANCELLED') VIRTUAL,
	PRIMARY KEY (run_date, train_number)
) WITHOUT ROWID;

CREATE TABLE network_minute (
	ts           TEXT    NOT NULL PRIMARY KEY,
	running      INTEGER NOT NULL,
	cancelled    INTEGER NOT NULL,
	avg_delay    INTEGER,
	median_delay INTEGER,
	p90_delay    INTEGER,
	max_delay    INTEGER,
	delayed_5m   INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE stations (
	code          TEXT NOT NULL PRIMARY KEY,
	name          TEXT NOT NULL,
	lat           REAL NOT NULL,
	lon           REAL NOT NULL,
	railways_json TEXT NOT NULL -- string[]
) WITHOUT ROWID;

-- roster: today's train list. live: what the collector knows per train. today: /api/today. health: /api/health.
CREATE TABLE state (
	key        TEXT NOT NULL PRIMARY KEY,
	value_json TEXT NOT NULL,
	updated_at TEXT NOT NULL -- tick that wrote it; an older tick never overwrites a newer one
) WITHOUT ROWID;
