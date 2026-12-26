-- 05_financial_ticks.sql: candles, VWAP, moving averages, and as-of joins on market data.
-- The prices are made up (a random walk with a fixed seed), not real market data.
-- Run (after `npm start`):   npm run lesson:finance

\set ON_ERROR_STOP off
\pset footer off
\pset pager off
SET client_min_messages = warning;
SET timezone = 'UTC';
DROP MATERIALIZED VIEW IF EXISTS candles_1h;
DROP MATERIALIZED VIEW IF EXISTS candles_1m;
DROP TABLE IF EXISTS trades CASCADE;
DROP TABLE IF EXISTS quotes CASCADE;

CREATE TABLE trades (
    time   timestamptz   NOT NULL,
    symbol text          NOT NULL,
    price  numeric(12,4) NOT NULL CHECK (price > 0),       -- money: numeric, never float
    size   int           NOT NULL CHECK (size > 0)
) WITH (tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day', tsdb.columnstore = false);
CREATE INDEX ON trades (symbol, time DESC);

\echo
\echo === 1. One trading day of made-up ticks for 2 symbols ===
SELECT setseed(0.42) \g /dev/null
INSERT INTO trades
SELECT t + random() * interval '1 second', s.symbol,
       round((s.base + sum(random() - 0.5) OVER (PARTITION BY s.symbol ORDER BY t) * s.vol)::numeric, 2), (1 + random() * 500)::int
FROM generate_series(timestamptz '2026-02-02 14:30', timestamptz '2026-02-02 20:59:59', interval '1 second') t,
     (VALUES ('AAA', 100.0, 0.05), ('BBB', 250.0, 0.20)) AS s(symbol, base, vol)
WHERE random() < 0.7;
SELECT symbol, count(*) AS trades, min(price), max(price), sum(size) AS volume FROM trades GROUP BY symbol ORDER BY symbol;

\echo
\echo === 2. OHLCV candles: open, high, low, close, volume ===
SELECT time_bucket('30 minutes', time) AS bucket, first(price, time) AS open, max(price) AS high, min(price) AS low, last(price, time) AS close, sum(size) AS volume
FROM trades WHERE symbol = 'AAA' GROUP BY bucket ORDER BY bucket LIMIT 4;

\echo
\echo === 3. Candles as a continuous aggregate, then 1 hour built from 1 minute ===
CREATE MATERIALIZED VIEW candles_1m WITH (timescaledb.continuous, timescaledb.materialized_only = true) AS
SELECT time_bucket('1 minute', time) AS bucket, symbol, first(price, time) AS open, max(price) AS high, min(price) AS low, last(price, time) AS close,
       sum(size) AS volume, sum(price * size) AS notional
FROM trades GROUP BY 1, 2;
CREATE MATERIALIZED VIEW candles_1h WITH (timescaledb.continuous, timescaledb.materialized_only = true) AS
SELECT time_bucket('1 hour', bucket) AS bucket, symbol, first(open, bucket) AS open, max(high) AS high, min(low) AS low, last(close, bucket) AS close,
       sum(volume) AS volume, sum(notional) AS notional
FROM candles_1m GROUP BY 1, 2;
SELECT c.bucket, c.open = r.open AND c.high = r.high AND c.low = r.low AND c.close = r.close AND c.volume = r.volume AS matches_raw_ticks, c.close, c.volume
FROM candles_1h c JOIN (
  SELECT time_bucket('1 hour', time) AS bucket, first(price, time) AS open, max(price) AS high, min(price) AS low, last(price, time) AS close, sum(size) AS volume
  FROM trades WHERE symbol = 'AAA' GROUP BY 1) r USING (bucket)
WHERE c.symbol = 'AAA' ORDER BY bucket LIMIT 3;

\echo
\echo === 4. VWAP: the volume-weighted average price ===
SELECT symbol, round(avg(price), 4) AS simple_average, round(sum(price * size) / sum(size), 4) AS vwap FROM trades GROUP BY symbol ORDER BY symbol;

\echo
\echo === 5. Moving averages and a crossover signal ===
WITH m AS (
  SELECT bucket, close,
         avg(close) OVER (ORDER BY bucket ROWS BETWEEN 4 PRECEDING  AND CURRENT ROW) AS fast,
         avg(close) OVER (ORDER BY bucket ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) AS slow,
         row_number() OVER (ORDER BY bucket) AS n
  FROM candles_1m WHERE symbol = 'AAA'
), x AS (SELECT *, sign(fast - slow) AS s, lag(sign(fast - slow)) OVER (ORDER BY bucket) AS prev FROM m WHERE n >= 20)
SELECT bucket, close, round(fast, 3) AS ma5, round(slow, 3) AS ma20, CASE WHEN s > prev THEN 'up' ELSE 'down' END AS crossover
FROM x WHERE s <> prev AND s <> 0 ORDER BY bucket LIMIT 4;
\echo -- A textbook example on random numbers, not trading advice.

\echo
\echo === 6. Returns and the largest drop from a peak ===
WITH r AS (SELECT symbol, bucket, close, max(close) OVER (PARTITION BY symbol ORDER BY bucket) AS peak, ln(close / lag(close) OVER (PARTITION BY symbol ORDER BY bucket)) AS ret FROM candles_1m)
SELECT symbol, round((stddev(ret) * 10000)::numeric, 2) AS one_minute_volatility_bps, round(min(close / peak - 1) * 100, 2) AS max_drawdown_pct FROM r GROUP BY symbol ORDER BY symbol;

\echo
\echo === 7. As-of join: the quote that was valid when each trade happened ===
CREATE TABLE quotes (time timestamptz NOT NULL, symbol text NOT NULL, bid numeric(12,4), ask numeric(12,4))
  WITH (tsdb.hypertable, tsdb.partition_column = 'time', tsdb.columnstore = false);
CREATE INDEX ON quotes (symbol, time DESC);
INSERT INTO quotes SELECT bucket, symbol, close - 0.02, close + 0.02 FROM candles_1m;
SELECT t.time, t.price, q.time AS quote_time, q.bid, q.ask
FROM trades t
CROSS JOIN LATERAL (SELECT * FROM quotes q WHERE q.symbol = t.symbol AND q.time <= t.time ORDER BY q.time DESC LIMIT 1) q
WHERE t.symbol = 'AAA' AND t.time >= '2026-02-02 15:00:30' ORDER BY t.time LIMIT 3;
\echo -- Joining on equal timestamps would find almost nothing. Using a LATER quote would be look-ahead bias.

\echo
\echo === 8. Look-ahead bias, measured ===
\echo -- The quote stamped 15:00 here was built from the CLOSE of the 15:00 minute, which is only known at 15:01.
\echo -- A backtest using it "knows" up to 60 seconds of future. The honest version stamps it when it is known:
SELECT round(avg(abs(t.price - (q.bid + q.ask) / 2)), 4) AS error_with_future_info,
       round(avg(abs(t.price - (h.bid + h.ask) / 2)), 4) AS error_honest
FROM trades t
CROSS JOIN LATERAL (SELECT * FROM quotes q WHERE q.symbol = t.symbol AND q.time <= t.time                          ORDER BY q.time DESC LIMIT 1) q
CROSS JOIN LATERAL (SELECT * FROM quotes q WHERE q.symbol = t.symbol AND q.time <= t.time - interval '1 minute'    ORDER BY q.time DESC LIMIT 1) h
WHERE t.symbol = 'BBB';

\echo
\echo Done. That was the last lab in the roadmap.
