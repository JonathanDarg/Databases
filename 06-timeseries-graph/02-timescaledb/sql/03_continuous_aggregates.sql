-- 03_continuous_aggregates.sql: dashboards without rescanning everything.
--
-- A continuous aggregate is a materialized view that refreshes INCREMENTALLY: it remembers which
-- time ranges changed and recomputes only those.
-- Run lesson 1 first.   npm run lesson:aggregates

\set ON_ERROR_STOP off
\pset footer off
\pset pager off
SET client_min_messages = warning;
SET timezone = 'UTC';
DROP MATERIALIZED VIEW IF EXISTS readings_daily;
DROP MATERIALIZED VIEW IF EXISTS readings_hourly;
DELETE FROM readings WHERE device_id = 1 AND time = '2026-01-05 10:30:30';

\echo
\echo === 1. Create one: hourly statistics per device ===
CREATE MATERIALIZED VIEW readings_hourly
WITH (timescaledb.continuous, timescaledb.materialized_only = true) AS
SELECT time_bucket('1 hour', time) AS hour, device_id,
       avg(temperature) AS avg_temp, min(temperature) AS min_temp, max(temperature) AS max_temp,
       sum(temperature) AS sum_temp, count(temperature) AS n          -- keep these: see section 5
FROM readings GROUP BY 1, 2
WITH NO DATA;
SELECT count(*) AS rows_before_refresh FROM readings_hourly;
CALL refresh_continuous_aggregate('readings_hourly', NULL, NULL);
SELECT count(*) AS rows_after_refresh FROM readings_hourly;

\echo
\echo === 2. The same question, raw vs aggregated ===
CREATE OR REPLACE FUNCTION pg_temp.ms(q text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE t timestamptz; best numeric := 1e9;
BEGIN
  FOR i IN 1..5 LOOP t := clock_timestamp(); EXECUTE q; best := least(best, extract(epoch FROM clock_timestamp() - t) * 1000); END LOOP;
  RETURN round(best, 2);
END $$;
SELECT pg_temp.ms($$SELECT time_bucket('1 day', time), max(temperature) FROM readings GROUP BY 1$$)       AS raw_ms,
       pg_temp.ms($$SELECT time_bucket('1 day', hour), max(max_temp) FROM readings_hourly GROUP BY 1$$)   AS aggregate_ms;

\echo
\echo === 3. Late data: the view is stale until refreshed ===
SELECT round(max_temp::numeric, 2) AS max_before FROM readings_hourly WHERE device_id = 1 AND hour = '2026-01-05 10:00';
INSERT INTO readings VALUES ('2026-01-05 10:30:30', 1, 75, 50, 0);
SELECT round(max_temp::numeric, 2) AS max_after_late_insert FROM readings_hourly WHERE device_id = 1 AND hour = '2026-01-05 10:00';
CALL refresh_continuous_aggregate('readings_hourly', '2026-01-05', '2026-01-06');
SELECT round(max_temp::numeric, 2) AS max_after_refresh FROM readings_hourly WHERE device_id = 1 AND hour = '2026-01-05 10:00';
DELETE FROM readings WHERE device_id = 1 AND time = '2026-01-05 10:30:30';
CALL refresh_continuous_aggregate('readings_hourly', '2026-01-05', '2026-01-06');

\echo
\echo === 4. Real-time mode: stored results plus the newest raw rows ===
INSERT INTO readings VALUES ('2026-01-15 00:10', 1, 30, 50, 0), ('2026-01-15 00:20', 1, 32, 50, 0);
SELECT count(*) AS materialized_only_sees FROM readings_hourly WHERE hour >= '2026-01-15';
ALTER MATERIALIZED VIEW readings_hourly SET (timescaledb.materialized_only = false);
SELECT hour, device_id, avg_temp AS real_time_sees FROM readings_hourly WHERE hour >= '2026-01-15';
ALTER MATERIALIZED VIEW readings_hourly SET (timescaledb.materialized_only = true);
DELETE FROM readings WHERE time >= '2026-01-15';
\echo -- Real-time covers data NEWER than the last refresh. It does not fix late data in old buckets.

\echo
\echo === 5. The average-of-averages mistake ===
CREATE TEMP TABLE demo AS SELECT * FROM (VALUES (1, 10.0, 1), (2, 20.0, 99)) AS v(hour, avg_temp, n);
SELECT round(avg(avg_temp), 2) AS avg_of_averages, round(sum(avg_temp * n) / sum(n), 2) AS correct FROM demo;
\echo -- One reading averaged 10, ninety-nine averaged 20. Store sum and count, and divide at the end:
CREATE MATERIALIZED VIEW readings_daily
WITH (timescaledb.continuous, timescaledb.materialized_only = true) AS
SELECT time_bucket('1 day', hour) AS day, device_id,
       sum(sum_temp) / sum(n) AS avg_temp, min(min_temp) AS min_temp, max(max_temp) AS max_temp, sum(n) AS n
FROM readings_hourly GROUP BY 1, 2;                   -- a continuous aggregate ON a continuous aggregate
SELECT day::date, round(avg_temp::numeric, 3) AS from_hourly,
       (SELECT round(avg(temperature)::numeric, 3) FROM readings r WHERE r.device_id = d.device_id AND r.time >= d.day AND r.time < d.day + interval '1 day') AS from_raw
FROM readings_daily d WHERE device_id = 1 ORDER BY day LIMIT 3;

\echo
\echo === 6. Refresh automatically ===
SELECT add_continuous_aggregate_policy('readings_hourly',
    start_offset      => INTERVAL '3 days',           -- recompute this far back (covers late data)
    end_offset        => INTERVAL '1 hour',           -- skip the unfinished hour
    schedule_interval => INTERVAL '30 minutes') AS job_id;
SELECT job_id, proc_name, schedule_interval, config ->> 'start_offset' AS start_offset FROM timescaledb_information.jobs WHERE proc_name = 'policy_refresh_continuous_aggregate';
SELECT remove_continuous_aggregate_policy('readings_hourly');
\echo -- Data arriving later than start_offset is never picked up by the policy. Match it to how late yours can be.
\echo -- The demo data is in January 2026, so a policy counting back from today would not touch it.

\echo
\echo Next: npm run lesson:columnstore
