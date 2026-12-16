-- WITHOUT ROWID: the primary key IS the table, so an upsert costs one written row. The only
-- secondary index holds just the runs that still wait for a timetable call.
-- Text timestamps are UTC ISO as written by Date.toISOString(). Delays are seconds.
-- dep_at, arr_at, due and retry are minutes since the epoch.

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
	has_disruptions  INTEGER NOT NULL DEFAULT 0,
	occupancy        INTEGER,
	units_json       TEXT    NOT NULL DEFAULT '[]', -- string[]
	stops_json       TEXT    NOT NULL, -- StopRecord[]
	first_seen       TEXT    NOT NULL,
	last_seen        TEXT    NOT NULL, -- last tick that learned something about the run
	dep_at           INTEGER NOT NULL, -- scheduled
	arr_at           INTEGER NOT NULL, -- scheduled
	due              INTEGER,          -- when to ask CP again; null = settled
	overlay          TEXT,             -- signature of the previous run's delays, see rules.ts
	reads            INTEGER NOT NULL DEFAULT 0, -- answers with the train still running
	misses           INTEGER NOT NULL DEFAULT 0, -- answers without usable delays
	PRIMARY KEY (run_date, train_number)
) WITHOUT ROWID;

CREATE INDEX trips_due ON trips (due) WHERE due IS NOT NULL;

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

-- Every train number CP knows. Whether it runs on a given day takes one call per number to find out.
CREATE TABLE roster (
	train_number  INTEGER NOT NULL PRIMARY KEY,
	services_json TEXT    NOT NULL, -- Service[], see cp.ts
	dep           INTEGER,          -- last known scheduled departure, minutes after midnight
	day           TEXT,             -- last run date that is settled for this number
	fails         INTEGER NOT NULL DEFAULT 0,
	retry         INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- tick: last claimed tick. memory: the collector's own. keys: the ones www.cp.pt publishes.
-- live: latest comboios.live snapshot. today: /api/today.
CREATE TABLE state (
	key        TEXT NOT NULL PRIMARY KEY,
	value_json TEXT NOT NULL,
	updated_at TEXT NOT NULL -- tick that wrote it; an older tick never overwrites a newer one
) WITHOUT ROWID;
