# 06.2 · TimescaleDB: Time-Series on PostgreSQL

> **Goal:** store and query data that arrives over time (sensors, metrics, market ticks), keep it fast as
> it grows, and expire it safely.

**Quick start** (from this folder, with Docker running; no `npm install` needed):

```bash
npm start                    # TimescaleDB 2.32 on PostgreSQL 18, port 5435
npm run lesson:hypertables   # creates the data used by lessons 2 to 4
npm run psql                 # SQL shell
```
Stop with `npm stop`. Delete the data with `docker compose down -v`.

## Contents

1. [What it is](#1-what-it-is) · 2. [When to use it](#2-when-to-use-it-and-when-not-to) · 3. [How it works](#3-how-it-works) · 4. [Setup and calling it](#4-setup-and-calling-it)
5. [Hypertables](#5-hypertables) · 6. [Queries](#6-time-series-queries) · 7. [Continuous aggregates](#7-continuous-aggregates) · 8. [Columnstore](#8-columnstore)
9. [Retention](#9-retention) · 10. [Financial data](#10-financial-data) · 11. [Operations](#11-operations-and-licence) · 12. [Comparison](#12-comparison)
13. [Gotchas](#13-gotchas) · 14. [Lessons](#14-lessons) · 15. [Exercises](#15-exercises) · 16. [Further reading](#16-further-reading)

---

## 1. What it is

A **PostgreSQL extension** for data with a timestamp. You keep SQL, joins, transactions, and every Postgres tool (topic 01), and gain automatic
partitioning by time, incremental aggregates, compression, and retention. The company behind it is now called Tiger Data, so documentation
lives at tigerdata.com.

Time-series data is unusual: **mostly inserts, in time order; rarely updated; queried by time range; old data matters less.** General-purpose tables
don't exploit any of that.

---

## 2. When to use it, and when not to

| Good fit | Poor fit (use instead) |
| :--- | :--- |
| IoT and sensor readings | Data with no meaningful time column (plain Postgres) |
| Application and server metrics | A few thousand rows (plain Postgres) |
| Market ticks and candles | Petabyte analytics (ClickHouse, BigQuery) |
| Energy, logistics, product events | Full-text log search (Elasticsearch, Loki) |
| Time series **joined** to business tables | Infrastructure monitoring already on Prometheus |

---

## 3. How it works

```
 readings (hypertable: what you query)
   ├── chunk Jan 12   columnstore (compressed)
   ├── chunk Jan 13   columnstore
   └── chunk Jan 14   rowstore (hot: inserts and updates)
```

| Idea | Benefit (measured in the lessons) |
| :--- | :--- |
| **Chunks** by time | A time filter read 1 of 14 chunks |
| **Chunk dropping** | Deleting 2 days took 10 ms and returned the space; `DELETE` returned none |
| **Columnstore** | 50 MB became 7 MB (7.1x smaller) |
| **Continuous aggregates** | 51.8 ms became 1.2 ms |

---

## 4. Setup and calling it

Any Postgres client or ORM works: `postgresql://learner:learner@127.0.0.1:5435/metrics`.

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;       -- already done in this image
CREATE TABLE readings (
  time timestamptz NOT NULL, device_id int NOT NULL, temperature double precision
) WITH (tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day');
```

Older versions, and most tutorials, use `SELECT create_hypertable('readings', 'time')`, which still works.

---

## 5. Hypertables

| Decision | Guideline |
| :--- | :--- |
| Time type | `timestamptz`, stored in UTC |
| Chunk interval | Recent chunks (with indexes) should fit in roughly a quarter of memory. Default 7 days. |
| Primary/unique keys | **Must include the time column** |
| Indexes | `(device_id, time DESC)` for "latest per device" |
| Shape | *Narrow* (`time, device, metric, value`) is flexible; *wide* (a column per metric) is faster when metrics arrive together |
| Duplicates | `ON CONFLICT DO NOTHING` makes re-sending safe |
| Bad clocks | One row in 2126 creates a chunk: validate timestamps |

**Always filter on the bare time column.** `date_trunc('day', time) = ...` read all 14 chunks in lesson 1; a range read 1.

---

## 6. Time-series queries

| Question | Tool |
| :--- | :--- |
| Group into intervals | `time_bucket('15 minutes', time)` |
| Local days | `time_bucket('1 day', time, 'America/New_York')` |
| First/last value in a bucket | `first(value, time)`, `last(value, time)` |
| Latest per device | `DISTINCT ON`, with an `ORDER BY` that matches the index (enables SkipScan) |
| Missing intervals | `time_bucket_gapfill` with `locf` or `interpolate` |
| Counters that reset | `lag()` and treat a drop as a reset |
| Moving averages | Window functions |
| Outliers | Percentiles, not averages |
| Anomalies | Compare with the **preceding** window, and require enough samples |

---

## 7. Continuous aggregates

A materialized view that recomputes **only what changed**.

- **Late data** isn't visible until that range is refreshed (lesson 3: 23.45 stayed until the refresh showed 75).
- **Real-time mode** (`materialized_only = false`) adds rows **newer** than the last refresh. It doesn't fix old buckets.
- **Never average averages.** Store `sum` and `count`. Lesson 3: 15.00 against the correct 19.90.
- Build daily on hourly: aggregates can be stacked.
- A refresh **policy** has a `start_offset`. Data later than that is never included.

---

## 8. Columnstore

| Setting | Choose |
| :--- | :--- |
| `segmentby` | A column you filter by, with **many rows per value** (`device_id`) |
| `orderby` | `time DESC` |
| When | After most late data has arrived |

From lesson 4: 7.1x smaller, the daily-average scan went from 66 to 30 ms, and fetching one exact row got slightly slower (0.28 to 0.40 ms).
Segmenting by a nearly unique column made the data **3x bigger**.

New hypertables get a columnstore policy **by default** (2.23+). These lessons turn it off so that each step is visible.

---

## 9. Retention

`add_retention_policy('readings', drop_after => INTERVAL '90 days')` drops whole chunks.

> **The trap that loses history:** summaries survive when raw chunks are dropped, until something **refreshes** that old range. In lesson 4 one manual
> refresh took a summary from **140 rows to 0**. Keep the refresh `start_offset` **shorter** than raw retention.

A common tiering: raw 30 days, hourly 1 year, daily forever.

---

## 10. Financial data

Lesson 5 (with made-up prices): OHLCV candles, VWAP, moving averages, drawdown, and **as-of joins** (`LATERAL ... time <= trade.time ORDER BY time DESC LIMIT 1`).

- Prices are `numeric`, never float.
- A candle is only known when it **closes**. Using it earlier is **look-ahead bias**: the backtest knows the future.
- Closed markets look like gaps. Don't interpolate across a weekend.

---

## 11. Operations and licence

- **Apache 2 edition** (image tags ending `-oss`): hypertables, `time_bucket`, `drop_chunks`. **Community edition** (this image, Timescale License): adds continuous
  aggregates, the columnstore, retention policies, gapfill, and SkipScan. Community is free to use, but you may **not offer it as a hosted
  database service**. Check with `SHOW timescaledb.license;`. Many cloud Postgres providers offer only the Apache edition, or none.
- **Upgrade** the extension with `ALTER EXTENSION timescaledb UPDATE` in a fresh session.
- **Backup** with `pg_dump` or physical backups; restoring a dump needs `timescaledb_pre_restore()` and `timescaledb_post_restore()`.
- **Watch jobs:** `timescaledb_information.job_stats` and `job_errors`. A silently failing policy fills the disk.
- **PostgreSQL 18 images** keep data under `/var/lib/postgresql` (not `/data` inside it). Mount that, as this lab does.

### Checklist

- [ ] Chunk interval sized to memory
- [ ] Compression, refresh, and retention policies set, with `start_offset` shorter than retention
- [ ] Job failures alerted on
- [ ] Batched inserts or `COPY`
- [ ] Timestamps validated
- [ ] Restore tested
- [ ] Licence and provider support confirmed

---

## 12. Comparison

| | TimescaleDB | Plain Postgres | InfluxDB | ClickHouse | Redis TS |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Language | SQL | SQL | SQL/InfluxQL | SQL | Commands |
| Joins to business data | **Yes** | Yes | Limited | Yes, weaker | No |
| Transactions | ACID | ACID | No | Limited | No |
| Compression | Strong | None | Strong | **Strongest** | Some |
| Updates | Yes | Yes | Awkward | Awkward | Overwrite |
| Choose it for | Time series + SQL | Small data | Metrics only | Huge analytics | Live, in memory |

Only TimescaleDB, Postgres, and Redis were run in this repo; the other columns are general guidance.

---

## 13. Gotchas

| Gotcha | Fix |
| :--- | :--- |
| Query reads every chunk | Filter the bare time column |
| `cannot create a unique index without the column "time"` | Include it |
| Days don't match the business | Time zone in `time_bucket` |
| Gaps missing from charts | `time_bucket_gapfill` |
| `locf must be toplevel function call` | Round in an outer query |
| Dashboard misses late data | Refresh range, or a larger `start_offset` |
| Summaries vanished | Refreshed past retention |
| Averages slightly wrong | Average of averages |
| Compression made it bigger | Bad `segmentby` |
| Meter usage negative or huge | Handle resets |
| Chunk in the year 2126 | Validate clocks |
| Function missing on a cloud provider | Apache edition |

---

## 14. Lessons

| # | Lesson | What you'll see | Run |
| :-: | :--- | :--- | :--- |
| 1 | [sql/01_hypertables.sql](sql/01_hypertables.sql) | Chunks, exclusion, dropping vs deleting (2 expected errors) | `npm run lesson:hypertables` |
| 2 | [sql/02_time_queries.sql](sql/02_time_queries.sql) | Buckets, gaps, counters, anomalies | `npm run lesson:queries` |
| 3 | [sql/03_continuous_aggregates.sql](sql/03_continuous_aggregates.sql) | Speed, late data, averaging mistakes | `npm run lesson:aggregates` |
| 4 | [sql/04_columnstore_retention.sql](sql/04_columnstore_retention.sql) | Compression and the history-erasing refresh | `npm run lesson:columnstore` |
| 5 | [sql/05_financial_ticks.sql](sql/05_financial_ticks.sql) | Candles, VWAP, as-of joins | `npm run lesson:finance` |

---

## 15. Exercises

Run lesson 1 first, then use `npm run psql`.

1. For each building and day, show the average temperature and the percentage of minutes above 25.
2. Find the device with the biggest swing (max − min) on January 7.
3. A device should report every minute. Write a query listing its gaps longer than 5 minutes.
4. You keep raw data 30 days, and devices can be offline for 10. Choose the refresh `start_offset`, the columnstore `after`, and the retention.
5. TimescaleDB or not? (a) 200 rows a day of sales, (b) 5,000 sensors every 10 seconds, (c) server logs for text search, (d) user profiles.

<details>
<summary><b>Answers</b></summary>

1. ```sql
   SELECT d.building, time_bucket('1 day', r.time)::date AS day, round(avg(r.temperature)::numeric, 2) AS avg_temp,
          round(100.0 * count(*) FILTER (WHERE r.temperature > 25) / count(*), 1) AS pct_above_25
   FROM readings r JOIN devices d ON d.id = r.device_id GROUP BY 1, 2 ORDER BY 1, 2;
   ```
2. ```sql
   SELECT device_id, max(temperature) - min(temperature) AS swing FROM readings
   WHERE time >= '2026-01-07' AND time < '2026-01-08' GROUP BY device_id ORDER BY swing DESC LIMIT 1;
   ```
3. ```sql
   SELECT prev AS gap_start, time AS gap_end, time - prev AS length
   FROM (SELECT time, lag(time) OVER (ORDER BY time) AS prev FROM readings WHERE device_id = 5) s
   WHERE time - prev > interval '5 minutes';
   ```
   It returns nothing on the lesson data, which has no gaps. Delete some rows in a transaction to see it work, then roll back.
4. `start_offset` at least 10 days, and less than 30 (say 12). Columnstore after about 12 days, so late rows land in the rowstore. Retention 30 days.
5. (a) No: plain Postgres. (b) Yes: 43 million rows a day. (c) No: a log search tool. (d) No: plain Postgres.
</details>

---

## 16. Further reading

[CREATE TABLE for hypertables](https://www.tigerdata.com/docs/reference/timescaledb/hypertables/create_table/) · [Columnstore policy](https://www.tigerdata.com/docs/reference/timescaledb/hypercore/add_columnstore_policy/) · [Editions](https://www.tigerdata.com/docs/about/latest/timescaledb-editions/) · [Licences](https://www.tigerdata.com/legal/licenses)

**That completes the roadmap.**
