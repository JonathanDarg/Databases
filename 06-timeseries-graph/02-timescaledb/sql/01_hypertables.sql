-- 01_hypertables.sql: what a hypertable is, and what it buys you.
--
-- TimescaleDB is a PostgreSQL extension. A HYPERTABLE looks like one table, but is stored as many
-- small tables (CHUNKS), each covering a slice of time. Everything from topic 01 still works.
--
-- Run (after `npm start`):   npm run lesson:hypertables
-- Creates 403,200 sensor readings used by lessons 2 to 4. Errors marked EXPECTED are part of it.

\set ON_ERROR_STOP off
\pset footer off
\pset pager off
SET client_min_messages = warning;
SET timezone = 'UTC';

DROP TABLE IF EXISTS readings CASCADE;
DROP TABLE IF EXISTS readings_plain;
DROP TABLE IF EXISTS devices CASCADE;

\echo
\echo === 1. Create a hypertable ===
CREATE TABLE devices (
    id       int PRIMARY KEY,
    name     text NOT NULL,
    building text NOT NULL
);
CREATE TABLE readings (
    time        timestamptz      NOT NULL,       -- always timestamptz, never timestamp
    device_id   int              NOT NULL REFERENCES devices (id),
    temperature double precision,
    humidity    double precision,
    energy_wh   bigint,                          -- a counter that only goes up (until it resets)
    PRIMARY KEY (device_id, time)                -- must include the time column (see section 7)
) WITH (
    tsdb.hypertable,
    tsdb.partition_column = 'time',
    tsdb.chunk_interval   = '1 day',
    tsdb.columnstore      = false                -- on by default; lesson 4 turns it on by hand
);

INSERT INTO devices SELECT i, 'sensor-' || i, CASE WHEN i <= 10 THEN 'north' ELSE 'south' END FROM generate_series(1, 20) i;

\echo
\echo === 2. Load 14 days x 20 devices x 1 reading per minute ===
INSERT INTO readings
SELECT t, d,
       20 + d * 0.2 + 5 * sin(extract(epoch FROM t) / 86400 * 2 * pi()) + (hashint8((extract(epoch FROM t)::bigint * d)) % 100) / 100.0,
       50 + 10 * cos(extract(epoch FROM t) / 43200 * 2 * pi()) + d % 3,
       ((extract(epoch FROM t) - extract(epoch FROM timestamptz '2026-01-01')) / 60 * (d + 3))::bigint
         % 100000                                -- the meter rolls over to 0 at 100,000
FROM generate_series(timestamptz '2026-01-01', timestamptz '2026-01-14 23:59', interval '1 minute') t,
     generate_series(1, 20) d;
ANALYZE readings;
SELECT count(*) AS rows, min(time), max(time) FROM readings;

\echo
\echo === 3. One table to you, 14 chunks underneath ===
SELECT count(*) AS chunks FROM show_chunks('readings');
SELECT chunk_name, range_start::date AS from_day, range_end::date AS to_day
FROM timescaledb_information.chunks WHERE hypertable_name = 'readings' ORDER BY range_start LIMIT 3;

\echo
\echo === 4. Chunk exclusion: a time filter skips whole chunks ===
\echo -- with a time filter, only the matching chunk is read:
EXPLAIN (COSTS OFF) SELECT avg(temperature) FROM readings WHERE time >= '2026-01-07' AND time < '2026-01-08';
\echo -- number of chunks in the plan when the time filter is missing:
CREATE OR REPLACE FUNCTION pg_temp.chunks_scanned(q text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r record; n bigint := 0;
BEGIN
  FOR r IN EXECUTE 'EXPLAIN (COSTS OFF) ' || q LOOP IF r."QUERY PLAN" ~ 'Scan.* on _hyper' THEN n := n + 1; END IF; END LOOP;
  RETURN n;
END $$;
SELECT pg_temp.chunks_scanned('SELECT avg(temperature) FROM readings')                                                         AS no_time_filter,
       pg_temp.chunks_scanned($$SELECT avg(temperature) FROM readings WHERE time >= '2026-01-07' AND time < '2026-01-08'$$)      AS range_on_time,
       pg_temp.chunks_scanned($$SELECT avg(temperature) FROM readings WHERE date_trunc('day', time) = '2026-01-07'$$)            AS function_on_time;
\echo -- Always filter the bare column. Wrapping it in a function defeats exclusion.

\echo
\echo === 5. Deleting old data: DELETE vs dropping chunks ===
CREATE TABLE readings_plain (LIKE readings);
INSERT INTO readings_plain SELECT * FROM readings;
CREATE INDEX ON readings_plain (device_id, time);
VACUUM ANALYZE readings_plain;
SELECT pg_size_pretty(pg_total_relation_size('readings_plain')) AS plain_before, pg_size_pretty(hypertable_size('readings')) AS hypertable_before;
BEGIN;
\timing on
DELETE FROM readings_plain WHERE time < '2026-01-03';
SELECT count(*) AS chunks_dropped FROM drop_chunks('readings', older_than => timestamptz '2026-01-03');
\timing off
SELECT pg_size_pretty(pg_total_relation_size('readings_plain')) AS plain_after_delete, pg_size_pretty(hypertable_size('readings')) AS hypertable_after_drop;
ROLLBACK;                                        -- keep the data for the next lessons (DDL is transactional!)
\echo -- DELETE leaves dead rows and the same file size. Dropping a chunk returns the space at once.
DROP TABLE readings_plain;

\echo
\echo === 6. Still Postgres: JOINs, foreign keys, transactions ===
SELECT d.building, count(*) AS readings, round(avg(r.temperature)::numeric, 2) AS avg_temp
FROM readings r JOIN devices d ON d.id = r.device_id
WHERE r.time >= '2026-01-07' AND r.time < '2026-01-08' GROUP BY d.building ORDER BY 1;
INSERT INTO readings VALUES ('2026-01-07 12:00:30', 999, 1, 1, 1);        -- EXPECTED: foreign key error

\echo
\echo === 7. Gotchas ===
\echo -- a unique key without the time column is refused (EXPECTED error):
CREATE UNIQUE INDEX ON readings (device_id);
\echo -- one wrong clock creates a chunk far in the future:
BEGIN;
INSERT INTO readings VALUES ('2126-01-01', 1, 1, 1, 1);
SELECT chunk_name, range_start::date FROM timescaledb_information.chunks WHERE hypertable_name = 'readings' ORDER BY range_start DESC LIMIT 1;
ROLLBACK;
\echo -- Validate timestamps on the way in, with a CHECK constraint or in the app.
\echo -- re-sending data is safe with ON CONFLICT:
INSERT INTO readings VALUES ('2026-01-07 12:00', 1, 99, 99, 1) ON CONFLICT (device_id, time) DO NOTHING;
SELECT round(temperature::numeric, 2) AS original_kept FROM readings WHERE device_id = 1 AND time = '2026-01-07 12:00';

\echo
\echo Next: npm run lesson:queries
