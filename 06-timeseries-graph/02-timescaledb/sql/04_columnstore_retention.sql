-- 04_columnstore_retention.sql: shrink old data, speed up scans, and expire it.
--
-- New data is stored in ROWS (fast inserts and updates). Older chunks can be converted to COLUMNS
-- (compressed, fast to scan). The two live in one table, so queries don't change.
-- Run lesson 1 first.   npm run lesson:columnstore

\set ON_ERROR_STOP off
\pset footer off
\pset pager off
SET client_min_messages = warning;
SET timezone = 'UTC';

DROP TABLE IF EXISTS metrics CASCADE;
CREATE TABLE metrics (LIKE readings) WITH (tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day', tsdb.columnstore = false);
CREATE INDEX ON metrics (device_id, time DESC);
INSERT INTO metrics SELECT * FROM readings;
ANALYZE metrics;

CREATE OR REPLACE FUNCTION pg_temp.ms(q text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE t timestamptz; best numeric := 1e9;
BEGIN
  FOR i IN 1..5 LOOP t := clock_timestamp(); EXECUTE q; best := least(best, extract(epoch FROM clock_timestamp() - t) * 1000); END LOOP;
  RETURN round(best, 2);
END $$;
CREATE TEMP TABLE timing (what text, rows_ms numeric, columns_ms numeric);
INSERT INTO timing VALUES
 ('daily average, all devices, 14 days', pg_temp.ms($$SELECT time_bucket('1 day', time), avg(temperature) FROM metrics GROUP BY 1$$), NULL),
 ('one device, all 14 days',             pg_temp.ms($$SELECT avg(temperature) FROM metrics WHERE device_id = 7$$), NULL),
 ('one exact row',                       pg_temp.ms($$SELECT temperature FROM metrics WHERE device_id = 7 AND time = '2026-01-07 12:34'$$), NULL);

\echo
\echo === 1. Turn on the columnstore ===
ALTER TABLE metrics SET (
    timescaledb.enable_columnstore,
    timescaledb.segmentby = 'device_id',          -- what you filter by: rows of one device stay together
    timescaledb.orderby   = 'time DESC');
DO $$ DECLARE c regclass; BEGIN
  FOR c IN SELECT show_chunks('metrics') LOOP CALL convert_to_columnstore(c); END LOOP;
END $$;
SELECT count(*) FILTER (WHERE is_compressed) AS chunks_in_columnstore, count(*) AS chunks FROM timescaledb_information.chunks WHERE hypertable_name = 'metrics';

\echo
\echo === 2. Size ===
SELECT pg_size_pretty(before_compression_total_bytes) AS rowstore, pg_size_pretty(after_compression_total_bytes) AS columnstore,
       round(before_compression_total_bytes::numeric / after_compression_total_bytes, 1) AS times_smaller
FROM hypertable_columnstore_stats('metrics');

\echo
\echo === 3. Speed ===
UPDATE timing SET columns_ms = pg_temp.ms($$SELECT time_bucket('1 day', time), avg(temperature) FROM metrics GROUP BY 1$$) WHERE what LIKE 'daily%';
UPDATE timing SET columns_ms = pg_temp.ms($$SELECT avg(temperature) FROM metrics WHERE device_id = 7$$) WHERE what LIKE 'one device%';
UPDATE timing SET columns_ms = pg_temp.ms($$SELECT temperature FROM metrics WHERE device_id = 7 AND time = '2026-01-07 12:34'$$) WHERE what LIKE 'one exact%';
SELECT what, rows_ms, columns_ms FROM timing;

\echo
\echo === 4. Compressed data can still be changed ===
UPDATE metrics SET temperature = 1 WHERE device_id = 7 AND time = '2026-01-07 12:34';
SELECT temperature FROM metrics WHERE device_id = 7 AND time = '2026-01-07 12:34';
INSERT INTO metrics VALUES ('2026-01-07 12:34:30', 7, 2, 2, 2);             -- late arrival
SELECT count(*) AS rows_that_minute FROM metrics WHERE device_id = 7 AND time >= '2026-01-07 12:34' AND time < '2026-01-07 12:35';
\echo -- It works, but costs more than in the rowstore. Convert chunks only after most late data has arrived.

\echo
\echo === 5. segmentby matters: a bad choice ===
DROP TABLE IF EXISTS metrics_bad CASCADE;
CREATE TABLE metrics_bad (LIKE readings) WITH (tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day', tsdb.columnstore = false);
INSERT INTO metrics_bad SELECT * FROM readings WHERE time < '2026-01-03';
ALTER TABLE metrics_bad SET (timescaledb.enable_columnstore, timescaledb.segmentby = 'energy_wh', timescaledb.orderby = 'time DESC');
DO $$ DECLARE c regclass; BEGIN
  FOR c IN SELECT show_chunks('metrics_bad') LOOP CALL convert_to_columnstore(c); END LOOP;
END $$;
SELECT pg_size_pretty(before_compression_total_bytes) AS rowstore, pg_size_pretty(after_compression_total_bytes) AS columnstore_bad_segmentby,
       round(before_compression_total_bytes::numeric / after_compression_total_bytes, 1) AS times_smaller
FROM hypertable_columnstore_stats('metrics_bad');
\echo -- Segmenting by a nearly unique column makes thousands of tiny groups. Use a column with many rows per value.
DROP TABLE metrics_bad;

\echo
\echo === 6. Retention: expire old chunks ===
CREATE MATERIALIZED VIEW metrics_daily WITH (timescaledb.continuous, timescaledb.materialized_only = true) AS
SELECT time_bucket('1 day', time) AS day, device_id, avg(temperature) AS avg_temp FROM metrics GROUP BY 1, 2;   -- for section 7
SELECT count(*) AS chunks_before FROM show_chunks('metrics');
SELECT count(*) AS chunks_dropped FROM drop_chunks('metrics', older_than => timestamptz '2026-01-08');
SELECT count(*) AS chunks_after, (SELECT min(time)::date FROM metrics) AS oldest FROM show_chunks('metrics');
\echo -- As policies (shown, then removed, because this demo data is old):
CALL add_columnstore_policy('metrics', after => INTERVAL '7 days');
SELECT add_retention_policy('metrics', drop_after => INTERVAL '1 year') AS retention_job;
SELECT job_id, proc_name, schedule_interval, config - 'hypertable_id' AS config FROM timescaledb_information.jobs WHERE hypertable_name = 'metrics' ORDER BY job_id;
SELECT remove_retention_policy('metrics');
CALL remove_columnstore_policy('metrics');

\echo
\echo === 7. Keep the summary, drop the detail ===
\echo -- The raw rows before January 8 are gone, but the daily summary still has those days:
SELECT count(*) FILTER (WHERE day < '2026-01-08') AS summary_rows_for_dropped_days FROM metrics_daily;
\echo -- So you can keep raw data for 30 days, hourly for a year, and daily forever. DANGER: now refresh that old range:
CALL refresh_continuous_aggregate('metrics_daily', '2026-01-01', '2026-01-08');
SELECT count(*) FILTER (WHERE day < '2026-01-08') AS summary_rows_after_refresh FROM metrics_daily;
\echo -- The refresh recomputed from raw data that no longer exists. Keep the refresh policy start_offset SHORTER
\echo -- than the raw retention period, and never refresh manually past it.

DROP TABLE metrics CASCADE;
\echo
\echo Next: npm run lesson:finance
