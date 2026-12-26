-- 02_time_queries.sql: the questions people ask of time series.
-- Run lesson 1 first.   npm run lesson:queries

\set ON_ERROR_STOP off
\pset footer off
\pset pager off
SET client_min_messages = warning;
SET timezone = 'UTC';

\echo
\echo === 1. time_bucket: group by any interval ===
SELECT time_bucket('6 hours', time) AS bucket, round(avg(temperature)::numeric, 1) AS avg, round(max(temperature)::numeric, 1) AS max, count(*)
FROM readings WHERE device_id = 1 AND time >= '2026-01-07' AND time < '2026-01-08' GROUP BY bucket ORDER BY bucket;

\echo
\echo === 2. A "day" depends on the time zone ===
SELECT time_bucket('1 day', time)                       AS utc_day,      count(*) FROM readings
WHERE device_id = 1 AND time >= '2026-01-07' AND time < '2026-01-08' GROUP BY 1 ORDER BY 1;
SELECT time_bucket('1 day', time, 'America/New_York')   AS new_york_day, count(*) FROM readings
WHERE device_id = 1 AND time >= '2026-01-07' AND time < '2026-01-08' GROUP BY 1 ORDER BY 1;
\echo -- The same 1,440 rows fall into two New York days. Choose the zone on purpose.

\echo
\echo === 3. first() and last(): the value at the start or end of a bucket ===
SELECT time_bucket('1 day', time) AS day, round(first(temperature, time)::numeric, 2) AS at_midnight, round(last(temperature, time)::numeric, 2) AS at_end
FROM readings WHERE device_id = 1 AND time >= '2026-01-05' AND time < '2026-01-08' GROUP BY day ORDER BY day;

\echo
\echo === 4. The latest reading per device ===
SELECT DISTINCT ON (device_id) device_id, time, round(temperature::numeric, 2) AS temperature
FROM readings WHERE device_id <= 3 ORDER BY device_id, time DESC;
\echo -- The sort order must match the index (device_id, time), read forwards or backwards.
\echo -- device_id ASC, time DESC does not match, so every row is read and sorted:
EXPLAIN (COSTS OFF) SELECT DISTINCT ON (device_id) device_id, time FROM readings WHERE time >= '2026-01-14' ORDER BY device_id, time DESC;
\echo -- both DESC matches (read backwards). SkipScan then jumps from device to device:
EXPLAIN (COSTS OFF) SELECT DISTINCT ON (device_id) device_id, time FROM readings WHERE time >= '2026-01-14' ORDER BY device_id DESC, time DESC;

\echo
\echo === 5. Gaps: missing data is invisible until you ask for it ===
DROP TABLE IF EXISTS outage;
CREATE TEMP TABLE outage AS
  SELECT * FROM readings WHERE device_id = 5 AND time >= '2026-01-07 00:00' AND time < '2026-01-07 06:00'
    AND NOT (time >= '2026-01-07 02:00' AND time < '2026-01-07 04:00');      -- 2 hours lost
\echo -- plain time_bucket simply has no rows for 02:00 and 03:00:
SELECT time_bucket('1 hour', time) AS hour, round(avg(temperature)::numeric, 2) AS avg FROM outage GROUP BY 1 ORDER BY 1;
\echo -- time_bucket_gapfill creates them; locf carries forward, interpolate draws a line:
SELECT hour, round(raw::numeric, 2) AS raw, round(carried::numeric, 2) AS carried_forward, round(line::numeric, 2) AS interpolated
FROM (                                            -- locf and interpolate can't be wrapped, so round outside
  SELECT time_bucket_gapfill('1 hour', time, timestamptz '2026-01-07 00:00', timestamptz '2026-01-07 06:00') AS hour,
         avg(temperature) AS raw, locf(avg(temperature)) AS carried, interpolate(avg(temperature)) AS line
  FROM outage GROUP BY 1
) g ORDER BY hour;
\echo -- Invented values are for charts. Never bill or alert on them.

\echo
\echo === 6. Counters: usage from a meter that resets ===
SELECT time_bucket('1 day', time) AS day, max(energy_wh) - min(energy_wh) AS naive_max_minus_min
FROM readings WHERE device_id = 20 AND time >= '2026-01-03' AND time < '2026-01-08' GROUP BY day ORDER BY day;
\echo -- The true usage is 33,120 a day (23 per minute). Days with a rollover are badly wrong, and the others
\echo -- miss the step across midnight. Sum the increases, and treat a drop as a reset. Start one day early so
\echo -- the first row has a previous value:
WITH steps AS (
  SELECT time, energy_wh, lag(energy_wh) OVER (ORDER BY time) AS prev
  FROM readings WHERE device_id = 20 AND time >= '2026-01-02' AND time < '2026-01-08'
)
SELECT time_bucket('1 day', time) AS day,
       sum(CASE WHEN energy_wh >= prev THEN energy_wh - prev ELSE energy_wh END)                  AS usage_unknown_reset,
       sum(CASE WHEN energy_wh >= prev THEN energy_wh - prev ELSE energy_wh + 100000 - prev END)  AS usage_known_rollover
FROM steps WHERE time >= '2026-01-03' GROUP BY day ORDER BY day;
\echo -- With an unknown reset you lose what was used just before it. Knowing the rollover value makes it exact.

\echo
\echo === 7. Moving average and change over time ===
WITH hourly AS (
  SELECT time_bucket('1 hour', time) AS hour, avg(temperature) AS t FROM readings
  WHERE device_id = 1 AND time >= '2026-01-07' AND time < '2026-01-08' GROUP BY 1
)
SELECT hour, round(t::numeric, 2) AS avg_temp,
       round(avg(t) OVER (ORDER BY hour ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)::numeric, 2) AS moving_3h,
       round((t - lag(t) OVER (ORDER BY hour))::numeric, 2) AS change
FROM hourly ORDER BY hour LIMIT 6;

\echo
\echo === 8. Percentiles: averages hide outliers ===
SELECT round(avg(temperature)::numeric, 2) AS avg,
       round((percentile_cont(0.5)  WITHIN GROUP (ORDER BY temperature))::numeric, 2) AS p50,
       round((percentile_cont(0.95) WITHIN GROUP (ORDER BY temperature))::numeric, 2) AS p95,
       round((percentile_cont(0.99) WITHIN GROUP (ORDER BY temperature))::numeric, 2) AS p99
FROM readings WHERE time >= '2026-01-07' AND time < '2026-01-08';
SELECT histogram(temperature, 14, 32, 6) AS six_buckets_from_14_to_32 FROM readings WHERE time >= '2026-01-07' AND time < '2026-01-08';

\echo
\echo === 9. Anomalies: far from the recent normal ===
BEGIN;
UPDATE readings SET temperature = 80 WHERE device_id = 7 AND time = '2026-01-07 13:37';
WITH w AS (
  SELECT time, temperature,
         avg(temperature)    OVER prev AS mean,
         stddev(temperature) OVER prev AS sd,
         count(*)            OVER prev AS samples        -- 2 samples prove nothing: require enough history
  FROM readings WHERE device_id = 7 AND time >= '2026-01-07' AND time < '2026-01-08'
  WINDOW prev AS (ORDER BY time ROWS BETWEEN 60 PRECEDING AND 1 PRECEDING)
)
SELECT time, temperature, round(mean::numeric, 2) AS recent_mean, round(((temperature - mean) / sd)::numeric, 1) AS sigmas
FROM w WHERE samples >= 30 AND sd > 0 AND abs(temperature - mean) > 6 * sd ORDER BY time;
ROLLBACK;
\echo -- The window ends at "1 PRECEDING": including the current row would let an outlier hide itself.

\echo
\echo === 10. How long was it too hot? ===
WITH flagged AS (
  SELECT time, temperature > 28 AS hot, row_number() OVER (ORDER BY time) - row_number() OVER (PARTITION BY temperature > 28 ORDER BY time) AS grp
  FROM readings WHERE device_id = 20 AND time >= '2026-01-07' AND time < '2026-01-09'
)
SELECT min(time) AS started, max(time) AS ended, count(*) AS minutes FROM flagged WHERE hot GROUP BY grp HAVING count(*) >= 30 ORDER BY started;

\echo
\echo Next: npm run lesson:aggregates
