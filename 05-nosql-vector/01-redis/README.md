# 05.1 · Redis: Key-Value Store and Cache

> **Goal:** understand why Redis is fast and what you give up for it, choose the right data
> structure, cache without serving wrong data, and run it safely in production.

**Quick start** (from this folder, with Docker running):

```bash
npm install
npm start                  # Redis 8.12 on 127.0.0.1:6380
npm run lesson:types
npm run cli                # interactive redis-cli
```
Stop with `npm stop`. Delete the data with `docker compose down -v`.

## Contents

1. [What Redis is](#1-what-redis-is) · 2. [When to use it](#2-when-to-use-it-and-when-not-to) · 3. [How it works](#3-how-it-works)
4. [Setup and calling it](#4-setup-and-calling-it) · 5. [Data types](#5-data-types-which-one-for-what) · 6. [Caching](#6-caching)
7. [Locks, limits, sessions](#7-locks-limits-and-sessions) · 8. [Messaging](#8-messaging) · 9. [Atomicity](#9-atomicity-and-speed)
10. [Persistence](#10-persistence) · 11. [High availability and scaling](#11-high-availability-and-scaling) · 12. [Search, vectors, time series](#12-search-vectors-and-time-series)
13. [Security](#13-security) · 14. [Operations checklist](#14-production-checklist) · 15. [Comparison](#15-comparison)
16. [Gotchas](#16-gotchas) · 17. [Lessons](#17-lessons) · 18. [Exercises](#18-exercises) · 19. [Further reading](#19-further-reading)

---

## 1. What Redis is

Redis is a server of **data structures held in memory**. You connect over TCP and run small commands
on strings, hashes, lists, sets, sorted sets, streams, and more, usually in well under a millisecond.
It's most often used **beside** a main database: as a cache, session store, queue, or rate limiter.

**Licence:** Redis 8 and later is tri-licensed (RSALv2, SSPLv1, or the open-source **AGPLv3**). Versions up to 7.2 are BSD.
**Valkey** is a BSD-licensed fork of 7.2 that many cloud providers offer, and most of what's here works on it too.

---

## 2. When to use it, and when not to

| Good fit | Why |
| :--- | :--- |
| Caching | Microsecond reads, built-in expiry |
| Sessions, one-time codes | TTLs, instant revocation |
| Rate limiting, counters | Atomic increments |
| Leaderboards | Sorted sets |
| Job queues, event streams | Lists and streams with consumer groups |
| Live "who's online", pub/sub | Very low latency |

| Poor fit | Why | Use instead |
| :--- | :--- | :--- |
| The only copy of important data | Can lose recent writes (section 10) | PostgreSQL |
| Data much bigger than RAM | It lives in memory | PostgreSQL, object storage |
| Ad-hoc queries and joins | Access is by key or by indexes you create | SQL |
| Multi-step transactions that must undo | No rollback (section 9) | SQL |

---

## 3. How it works

- **One main thread runs all commands, one at a time.** So every command is atomic, there are no
  locks, and **one slow command makes every client wait**. (Network I/O can use extra threads.)
- **Data lives in RAM.** Disk is only for recovery.
- **The network is the bottleneck.** Lesson 5: 1,300 ops/s waiting for each reply; 116,000 when pipelined.
- **Expiry** is lazy (checked on access) plus a background sampler.
- **Small collections use compact encodings** (`listpack`) and convert when they grow. Check with `OBJECT ENCODING`.

---

## 4. Setup and calling it

This lab publishes `127.0.0.1:6380` **on loopback only**, because Redis has no password by default.

```js
import { createClient } from 'redis';                          // Node: npm i redis
const r = createClient({ url: 'redis://127.0.0.1:6380' });
r.on('error', console.error);                                  // required, or a dropped connection crashes Node
await r.connect();
await r.set('user:42', JSON.stringify({ name: 'Ana' }), { expiration: { type: 'EX', value: 60 } });
```

| Language | Library |
| :--- | :--- |
| Python | `redis` (`redis.Redis(port=6380, decode_responses=True)`) |
| Java | Jedis, Lettuce |
| Go | `github.com/redis/go-redis/v9` |
| .NET | StackExchange.Redis |
| CLI | `redis-cli -p 6380`, or `npm run cli` here |

**Key naming:** `object:id:field` (`user:42:cart`). Share one client per process. Use separate connections for pub/sub
and blocking commands.

---

## 5. Data types: which one for what

| Type | Key commands | Use it for |
| :--- | :--- | :--- |
| String | `SET GET INCR MGET` | Cached JSON, counters, flags |
| Hash | `HSET HGET HINCRBY HEXPIRE` | Objects, sessions |
| List | `LPUSH LRANGE LTRIM LMOVE BLPOP` | Recent items, simple queues |
| Set | `SADD SISMEMBER SINTER` | Tags, uniqueness |
| Sorted set | `ZADD ZRANGE ZRANK ZREMRANGEBYSCORE` | Leaderboards, sliding windows, schedules |
| Stream | `XADD XREADGROUP XACK XAUTOCLAIM` | Event logs, reliable queues |
| HyperLogLog | `PFADD PFCOUNT` | Approximate unique counts: 14 KB instead of 4.5 MB in lesson 1, about 1% off |
| Bitmap | `SETBIT BITCOUNT` | Daily activity flags |
| Geo | `GEOADD GEOSEARCH` | Nearby search |
| JSON | `JSON.SET JSON.GET` | Nested documents with partial updates |
| Bloom filter | `BF.ADD BF.EXISTS` | "Definitely not seen" |
| Vector set | `VADD VSIM` | Similarity search |
| Time series | `TS.ADD TS.RANGE` | Live metrics |

---

## 6. Caching

**Cache-aside** (the default choice): read the cache; on a miss read the database and store it with a TTL.
**On write: update the database, then delete the key.**

| Problem | What happens | Defense (lesson 2) |
| :--- | :--- | :--- |
| **Stale data** | Database changed, cache didn't | Delete on write, plus a TTL always |
| **Invalidation race** | A slow reader stores the old row after your delete | Short TTL, versioned keys, or read the database when it matters |
| **Stampede** | A hot key expires: 100 readers made 100 queries | Single-flight lock: 1 query |
| **Avalanche** | Many keys expire together | Random jitter on TTLs |
| **Penetration** | Requests for ids that don't exist | Cache "not found" briefly, or a Bloom filter |
| **Full memory** | Default `noeviction` rejects writes | `maxmemory` + `allkeys-lru` or `allkeys-lfu` |

Cache things that are **read often, change rarely, and may be slightly old**. Measure the hit ratio
(`keyspace_hits / (hits + misses)`); a low one means the cache only adds complexity.

---

## 7. Locks, limits, and sessions

- **Lock:** `SET key <random token> NX PX 5000`. Release only if the token is still yours, **atomically in Lua**.
- **A lock with a TTL can be outlived** by a paused client. It prevents duplicate work; it doesn't guarantee
  correctness. Where that matters, use **fencing tokens** or a database transaction.
- **Rate limit:** a fixed window lets through double the limit at the boundary (10 instead of 5 in lesson 3). Use a
  sliding window in Lua, or `INCREX` (8.8+) for a simple one-command window.
- **Sessions:** random id, hash, TTL renewed on use. Deleting the key logs the user out at once.

---

## 8. Messaging

| | Pub/Sub | List | Stream |
| :--- | :--- | :--- | :--- |
| Stored | No | Until popped | Until trimmed |
| Subscriber offline | **Message lost** | Waits | Waits |
| Worker crashes | Lost | Lost with `LPOP`; safe with `LMOVE` | Recoverable (`XAUTOCLAIM`) |
| Several independent readers | Yes | No | Yes (consumer groups) |
| Replay | No | No | Yes |

Streams deliver **at least once**, so make handlers idempotent. `XACK` doesn't delete: **cap the length** with
`XADD ... MAXLEN`.

---

## 9. Atomicity and speed

- **One command is atomic.** `GET`, change, `SET` is not (lost updates, as in topic 01).
- **`MULTI/EXEC` runs commands together but does NOT roll back.** In lesson 5 one command fails and the others stay.
- **`WATCH`** makes `EXEC` fail if a key changed: optimistic locking.
- **Lua** gives you read-decide-write atomically. Validate first; a failed script isn't undone.
- **Pipelining** removes round trips (87x in lesson 5).
- **Avoid on large data:** `KEYS`, `SMEMBERS`, `HGETALL`, `DEL`, `FLUSHALL`. Use `SCAN`, `SSCAN`, `HSCAN`, `UNLINK`. `KEYS` over
  300,000 keys stopped the server for about 80 ms; `SCAN` took 0.65 ms per step.

---

## 10. Persistence

Lesson 6 kills real servers with SIGKILL right after writing 1,200 keys:

| Setting | Survived a process crash | Power loss |
| :--- | :--- | :--- |
| None | 0 of 1,200 | 0 |
| **RDB snapshots only (the default)** | **0 of 1,200** (no snapshot was due yet) | Loses everything since the last snapshot |
| AOF `everysec` (this lab) | 1,200 | Can lose about 1 second |
| AOF `always` | 1,200 | Safe, but about 30x slower in lesson 6 |

For a cache, the default is fine. For sessions or queues, turn on AOF. For money, use PostgreSQL.

---

## 11. High availability and scaling

| | What it does | Watch out |
| :--- | :--- | :--- |
| **Replication** | Copies to replicas for reads and failover | **Asynchronous**: a failover can lose acknowledged writes. `WAIT` reduces the risk but doesn't remove it. |
| **Sentinel** | Automatic failover of one primary | Clients must support it |
| **Cluster** | Splits keys over 16,384 hash slots | Multi-key commands need the same slot: use a hash tag, `{user:42}:cart` and `{user:42}:orders` |
| **Managed** | Redis Cloud, ElastiCache, Memorystore, Azure | Check whether it's Redis or Valkey, and which version |

---

## 12. Search, vectors, and time series

Built in since Redis 8 (previously Redis Stack). Lesson 7 shows `FT.CREATE`/`FT.SEARCH` indexes over JSON, vector sets, and
time series with downsampling. Useful when the data is already in Redis. As a system of record, prefer the
dedicated tools in the other labs.

---

## 13. Security

- **Never expose Redis to the internet.** Bind to private interfaces, and use TLS when traffic leaves the host.
- Use **ACL users** with limited commands and key patterns, not one shared password:
  `ACL SETUSER app on >secret ~app:* +@read +@write -@dangerous`.
- Session ids must be random. Don't build Lua scripts or keys from raw user input.
- `FLUSHALL`, `CONFIG`, and `DEBUG` belong to admins only.

---

## 14. Production checklist

- [ ] `maxmemory` set (leave room for copy-on-write during snapshots) and an eviction policy chosen on purpose
- [ ] Every cache key has a TTL, with jitter
- [ ] Persistence chosen on purpose, and a restore tested
- [ ] No `KEYS`; big keys found with `redis-cli --bigkeys`; `SLOWLOG` reviewed
- [ ] Timeouts and reconnects configured; **the app still works (slower) when Redis is down**
- [ ] Private network, ACLs, TLS
- [ ] Alerts: memory, evictions, hit ratio, replication lag, blocked clients, stream length
- [ ] Caches and important data on **separate instances**, since their eviction needs conflict

---

## 15. Comparison

| | Redis | Memcached | PostgreSQL | Firestore |
| :--- | :--- | :--- | :--- | :--- |
| Data | Structures | Strings | Tables | Documents |
| Where | Memory (+ disk log) | Memory | Disk | Cloud |
| Durability | Optional | None | Full | Full |
| Transactions | No rollback | No | ACID | ACID |
| Queries | Key, or FT indexes | Key | SQL | Indexed |
| Typical role | Cache, queue, limiter | Cache | System of record | App backend |

---

## 16. Gotchas

| Gotcha | Fix |
| :--- | :--- |
| `SET` removed the TTL | Pass the expiry again, or `KEEPTTL` |
| `INCR` then crash before `EXPIRE`: key lives forever | Lua or `INCREX` |
| Cache rejects writes with OOM | Default policy is `noeviction` |
| Lost everything on restart | Default is snapshots only |
| Released someone else's lock | Compare the token in Lua |
| Failed transaction half-applied | No rollback: validate first |
| `CROSSSLOT` errors in a cluster | Hash tags |
| Pub/sub messages missing | Use streams |
| Stream eats all memory | `MAXLEN` |
| Everything slow at once | One long command: check `SLOWLOG` |
| Numbers come back as strings | Parse them |
| Node crashed on disconnect | Add an `error` listener |

---

## 17. Lessons

| # | Lesson | What you'll see | Run |
| :-: | :--- | :--- | :--- |
| 1 | [01_data_types.mjs](lessons/01_data_types.mjs) | Every structure and the job it does | `npm run lesson:types` |
| 2 | [02_caching_patterns.mjs](lessons/02_caching_patterns.mjs) | Stale data, stampedes, penetration, eviction | `npm run lesson:caching` |
| 3 | [03_sessions_limits_locks.mjs](lessons/03_sessions_limits_locks.mjs) | Sessions, rate limits, locks that break and locks that don't | `npm run lesson:patterns` |
| 4 | [04_messaging.mjs](lessons/04_messaging.mjs) | Which messages get lost | `npm run lesson:messaging` |
| 5 | [05_atomicity_and_speed.mjs](lessons/05_atomicity_and_speed.mjs) | No rollback, WATCH, Lua, pipelining, blocking | `npm run lesson:atomicity` |
| 6 | [06_persistence.mjs](lessons/06_persistence.mjs) | Crash tests on throwaway servers | `npm run lesson:persistence` |
| 7 | [07_search_and_vectors.mjs](lessons/07_search_and_vectors.mjs) | Full-text, vector sets, time series | `npm run lesson:search` |

---

## 18. Exercises

1. Build "people who viewed this in the last 10 minutes" with a sorted set.
2. Your hit ratio is 35%. List what to check.
3. Implement a delayed job queue ("run at 5 pm") and make sure two workers never take the same job.
4. A colleague caches user permissions for 24 hours. What's the risk, and what would you change?
5. Redis goes down. What should your app do for (a) a product cache, (b) sessions, (c) rate limiting?
6. Pick a type: (a) unique visitors per day for 50M users, (b) a shopping cart, (c) last 100 errors, (d) top 10 players.

<details>
<summary><b>Answers</b></summary>

1. `ZADD viewers:<id> <now> <user>`, then `ZREMRANGEBYSCORE viewers:<id> 0 <now - 600000>`, then `ZCARD`. Add an `EXPIRE` so idle
   keys disappear.
2. TTL too short; keys too specific (per user or with timestamps); evictions because memory is small; data that's rarely read
   twice; invalidating too much on each write.
3. `ZADD delayed <runAtMs> <jobId>`. Workers run a Lua script that does `ZRANGEBYSCORE delayed 0 now LIMIT 0 1` and `ZREM` in one
   atomic step, and move the job to a processing list so a crash can be recovered.
4. A revoked user keeps access for up to a day. Delete the key when permissions change, use a short TTL, or store a version
   number that's checked on every request.
5. (a) Fall back to the database, with a circuit breaker so it isn't overwhelmed. (b) Users appear logged out: fail closed.
   (c) Decide on purpose: failing open keeps the site up, failing closed protects sensitive endpoints such as login.
6. (a) HyperLogLog. (b) Hash (sku → quantity). (c) List with `LTRIM`, or a capped stream. (d) Sorted set.
</details>

---

## 19. Further reading

[Data types](https://redis.io/docs/latest/develop/data-types/) · [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/) · [Eviction](https://redis.io/docs/latest/develop/reference/eviction/) · [Distributed locks](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/) · [What's new](https://redis.io/docs/latest/develop/whats-new/) · [Licences](https://redis.io/legal/licenses/) · [node-redis](https://github.com/redis/node-redis)

**Next lab:** [../02-vector-search](../02-vector-search/)
