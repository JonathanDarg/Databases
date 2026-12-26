# 06.1 · Neo4j: Graph Database

> **Goal:** think in nodes and relationships, write Cypher, recognise the questions graphs are good
> at (and the ones they aren't), and run Neo4j without its classic performance traps.

**Quick start** (from this folder, with Docker running):

```bash
npm install
npm start                  # Neo4j 2026.10 Community: Browser :7474, Bolt :7687
npm run lesson:cypher
```
Open the Browser at <http://localhost:7474> (user `neo4j`, password `learner-password`) to **see** the graph. Stop with `npm stop`.

> The lessons **empty this database** when they start. Don't keep your own data in it.

## Contents

1. [What a graph database is](#1-what-a-graph-database-is) · 2. [When to use it](#2-when-to-use-it-and-when-not-to) · 3. [How it works](#3-how-it-works) · 4. [Setup and calling it](#4-setup-and-calling-it)
5. [Cypher](#5-cypher-for-sql-people) · 6. [Modeling](#6-modeling) · 7. [Graph questions](#7-graph-questions) · 8. [Is it faster than SQL?](#8-is-it-faster-than-sql)
9. [Performance](#9-performance) · 10. [Transactions and loading](#10-transactions-and-loading) · 11. [Operations and security](#11-operations-and-security)
12. [Comparison](#12-comparison) · 13. [Gotchas](#13-gotchas) · 14. [Lessons](#14-lessons) · 15. [Exercises](#15-exercises) · 16. [Further reading](#16-further-reading)

---

## 1. What a graph database is

Data is **nodes** (things) connected by **relationships** (named, directed, with their own properties).

```
 (Ana:Person {born: 1995}) ──[:WORKS_AT {since: 2021}]──▶ (Acme:Company)
          │                                                   ▲
      [:KNOWS]                                           [:WORKS_AT]
          ▼                                                   │
      (Ben:Person) ───────────────────────────────────────────┘
```

In SQL a relationship is a foreign key or join table, worked out again at query time. In Neo4j it's **stored**, and you follow it.

---

## 2. When to use it, and when not to

| Good fit | Why |
| :--- | :--- |
| Fraud rings, shared identifiers | Links through links |
| Recommendations | People who bought what you bought |
| Networks, dependencies, impact analysis | "What breaks if this fails?" |
| Access rights, org charts, bills of materials | Any depth |
| Knowledge graphs, context for AI (GraphRAG) | Facts plus connections |
| Routes and shortest paths | Built in |

| Poor fit | Use instead |
| :--- | :--- |
| Simple records, forms, invoices | SQL |
| Totals and reports over everything | SQL or a column store |
| Key lookups | Redis, SQL |
| Time series, logs | TimescaleDB (06.2) |
| Depth that's always 1 or 2 | SQL joins |

---

## 3. How it works

- **Index-free adjacency:** each node points to its relationships. An index finds the **starting** node; after that each hop follows
  pointers, so cost depends on the **neighbourhood**, not the size of the database (lesson 4: 12, 48, 186 db hits for 1, 2, 3 hops among 20,000 users).
- **Property graph:** labels (`:Person`), typed and directed relationships, properties on both. Schema is optional.
- **ACID transactions**, like the SQL databases.
- **Cypher** is declarative; a cost-based planner picks the route, using statistics that can go stale (section 9).

---

## 4. Setup and calling it

```js
import neo4j from 'neo4j-driver';                    // npm i neo4j-driver
const driver = neo4j.driver('bolt://127.0.0.1:7687', neo4j.auth.basic('neo4j', 'learner-password'));
const { records } = await driver.executeQuery(
  'MATCH (p:Person {name: $name}) RETURN p.born AS born', { name: 'Ana' }, { database: 'neo4j' });
await driver.close();
```

Create **one driver per application**; open short-lived sessions. Drivers exist for Python (`neo4j`), Java, .NET, Go, and JavaScript. The
CLI is `npm run shell`.

**JavaScript trap:** integers come back as objects, because they're 64-bit. Use `.toNumber()`, or `disableLosslessIntegers: true`. And the
JS number `10` is **stored as a float**; send `neo4j.int(10)` for an integer.

---

## 5. Cypher for SQL people

| SQL | Cypher |
| :--- | :--- |
| `SELECT ... FROM a JOIN b` | `MATCH (a)-[:REL]->(b) RETURN ...` |
| `LEFT JOIN` | `OPTIONAL MATCH` |
| `WHERE NOT EXISTS (...)` | `WHERE NOT EXISTS { (a)-[:REL]->() }` |
| `GROUP BY` | Automatic: every non-aggregated column groups |
| `HAVING`, CTE | `WITH ... WHERE ...` |
| `INSERT` / `UPDATE` / `DELETE` | `CREATE` / `SET` / `DETACH DELETE` |
| Upsert | `MERGE ... ON CREATE SET ... ON MATCH SET` |
| `unnest` | `UNWIND` |
| Recursive CTE | `-[:REL]->+`, `-[:REL]-{1,3}` |
| Shortest path | `ANY SHORTEST`, `ALL SHORTEST` |

`MERGE` matches the **whole pattern**. Merge on the unique key only, then `SET` the rest.

---

## 6. Modeling

| Question | Guideline |
| :--- | :--- |
| Node or property? | If you search by it, share it, or connect through it, make it a **node** (a phone number in fraud detection) |
| Relationship or node? | If the connection has its own connections (an order, an enrollment), make it a **node** |
| Relationship types | Specific (`:WORKS_AT`, `:OWNS`), not one generic `:RELATED {type: ...}` |
| Direction | Store once, in its natural direction; query either way |
| Lists in properties | Fine for display, poor for searching |
| History | Dates on relationships, or version nodes |
| Very popular nodes | Plan for supernodes (section 9) |

Start from the **questions**, as with Firestore (topic 04).

---

## 7. Graph questions

Lesson 2 has one of each:

| Question | Pattern |
| :--- | :--- |
| Friends of friends | `(me)-[:FRIEND]-()-[:FRIEND]-(x)` |
| Anyone within 3 steps | `-[:FRIEND]-{1,3}` |
| Shortest path | `ANY SHORTEST (a)-[:R]-+(b)` |
| Everyone under a manager | `-[:REPORTS_TO]->+` |
| Cycles | `(e)-[:REPORTS_TO]->+(e)` |
| Recommendations | `(me)-[:BOUGHT]->()<-[:BOUGHT]-(peer)-[:BOUGHT]->(rec)` |
| Fraud ring | `(a)-[:USES]-+(other)` |
| Impact | `(s)-[:DEPENDS_ON]->+(failed)` |

Algorithms such as PageRank, communities, and weighted shortest path on large graphs need the **Graph Data Science** plugin (not installed here).

---

## 8. Is it faster than SQL?

Lesson 5 runs the same 10,000-person network in Neo4j and SQLite and checks that the answers match:

| Query | SQLite | Neo4j | Winner here |
| :--- | ---: | ---: | :--- |
| 1 hop | 0.02 ms | 6.5 ms | SQL |
| 3 hops | 0.11 ms | 7.6 ms | SQL |
| 5 hops | 2.1 ms | 9.9 ms | SQL, by 5x |
| **Shortest path** | 87 ms | **8.4 ms** | **Graph, by 10x** |
| Top 5 by count | 5.4 ms | 31 ms | SQL |

Two things to know before drawing conclusions. About **5.4 ms of every Neo4j figure is the round trip** into Docker, while SQLite is a function
call. And as depth grows the gap closes quickly (315x, 68x, 5x). "Graph databases are faster" is **not generally true**. They win on
**path-finding and unbounded depth**, and on queries that are short to write and easy to change.

---

## 9. Performance

Use `PROFILE` and count **db hits**. From lesson 4:

| Trap | Cost | Fix |
| :--- | :--- | :--- |
| No index | 40,002 hits vs 3 | `CREATE INDEX` |
| Forgot the label | 40,102 | Always write `:User` |
| Function on the property | 40,002 | Store a normalised copy |
| **Supernode** (everyone follows user 1) | 20,046 vs 46 | Filter by degree, or remodel |
| Two `OPTIONAL MATCH`es multiply | 642,404 vs 1,605 | `COUNT { }` subqueries |
| Cartesian product | 295,001 | Connect the patterns |
| Counting by matching | 1,604 vs 3 | Degree: `COUNT { (p)<-[:R]-() }` |
| Unbounded `*` | Explodes | Limit depth: `{1,4}` |
| **Stale statistics after a bulk load** | 10,012 vs 13 | `db.resampleIndex`, clear cached plans |

That last one caught **this lab**: the first version of the benchmark made Neo4j scan every node, because the planner remembered an empty
index. It comes and goes, since statistics update in the background.

---

## 10. Transactions and loading

- Use `executeQuery`, or `session.executeWrite(tx => ...)`, which **retries**, so the callback may run twice.
- **`MERGE` without a uniqueness constraint duplicates under concurrency:** 20 parallel merges made 9 to 10 nodes in lesson 3, and exactly 1 with a constraint.
- **Load with `UNWIND $rows`** in batches: 11,000 rows/s against 72 one at a time. Create constraints first.
- Big deletes: `CALL (n) { ... } IN TRANSACTIONS`, or you run out of memory.
- Always pass **parameters**: safer (injection is real) and about 4x faster in lesson 3, because plans are reused.

---

## 11. Operations and security

| | Community (this lab, GPLv3) | Enterprise / Aura |
| :--- | :--- | :--- |
| Uniqueness constraints | Yes | Yes |
| Existence constraints | **No** (lesson 1 shows the error) | Yes |
| Clustering and failover | No | Yes |
| Online backups | No: stop the database and use `neo4j-admin database dump` | Yes |
| Roles and permissions | No | Yes |

Community limits beyond the existence constraint come from Neo4j's documentation, not from tests here.

- Don't expose ports 7474 and 7687 publicly; use TLS (`neo4j+s://`).
- Memory: heap for queries, page cache for the graph. Aim to fit the graph in the page cache.
- Set `db.transaction.timeout`, so one unbounded query can't take the server down.

---

## 12. Comparison

| | Neo4j | PostgreSQL | Firestore |
| :--- | :--- | :--- | :--- |
| Relationship | Stored | Computed by joins | Copied data |
| Variable depth | Natural | Recursive CTE | Not practical |
| Aggregation | Adequate | **Strong** | Limited |
| Schema | Optional | Strict | None |
| Transactions | ACID | ACID | ACID |
| Language | Cypher (GQL is the ISO standard it's converging on) | SQL | SDK |
| Choose it for | Connections are the question | Almost everything | Offline apps |

---

## 13. Gotchas

| Gotcha | Fix |
| :--- | :--- |
| Duplicate nodes | Uniqueness constraint + `MERGE` on the key only |
| `DELETE` fails | `DETACH DELETE` |
| `{low: 5, high: 0}` in JS | `.toNumber()` |
| JS number stored as float | `neo4j.int()` |
| Query slow only after import | Resample statistics |
| Memory error on delete | Batches |
| Same person counted many times | Count `DISTINCT`: patterns return paths |
| Results depend on direction | Omit the arrow if it doesn't matter |
| Missing property makes a row vanish | `NULL` comparisons aren't true |
| Existence constraint refused | Enterprise only |

---

## 14. Lessons

| # | Lesson | What you'll see | Run |
| :-: | :--- | :--- | :--- |
| 1 | [cypher/01_cypher_basics.cypher](cypher/01_cypher_basics.cypher) | The language, with 3 expected errors | `npm run lesson:cypher` |
| 2 | [cypher/02_traversals.cypher](cypher/02_traversals.cypher) | Paths, hierarchies, recommendations, fraud, impact | `npm run lesson:paths` |
| 3 | [lessons/03_driver.mjs](lessons/03_driver.mjs) | Integers, injection, transactions, races, bulk loading | `npm run lesson:driver` |
| 4 | [lessons/04_performance.mjs](lessons/04_performance.mjs) | `PROFILE` and db hits | `npm run lesson:performance` |
| 5 | [lessons/05_graph_vs_sql.mjs](lessons/05_graph_vs_sql.mjs) | Neo4j against SQLite | `npm run lesson:graph-vs-sql` |

---

## 15. Exercises

Run `npm run lesson:paths` first, then use `npm run shell` or the Browser.

1. Which two users are furthest apart, among those who are connected?
2. Recommend products using only peers who share **at least two** purchases with u1.
3. Find services that nothing depends on.
4. Model university courses with prerequisites, and list everything needed before a given course, in a valid order.
5. Your `MERGE` import created 3% duplicates. Why, and how do you clean up?
6. Graph or SQL? (a) payroll, (b) "how is this supplier connected to that sanctioned company?", (c) monthly sales, (d) permissions inherited through nested groups.

<details>
<summary><b>Answers</b></summary>

1. ```cypher
   MATCH (a:User), (b:User) WHERE a.name < b.name
   MATCH p = ANY SHORTEST (a)-[:FRIEND]-+(b)
   RETURN a.name, b.name, length(p) AS steps ORDER BY steps DESC LIMIT 1;
   ```
2. ```cypher
   MATCH (me:Customer {id: 'u1'})-[:BOUGHT]->(s)<-[:BOUGHT]-(peer)
   WITH me, peer, count(s) AS shared WHERE shared >= 2
   MATCH (peer)-[:BOUGHT]->(rec) WHERE NOT EXISTS { (me)-[:BOUGHT]->(rec) }
   RETURN rec.name, count(peer) AS peers;
   ```
3. `MATCH (s:Service) WHERE NOT EXISTS { (s)<-[:DEPENDS_ON]-() } RETURN s.name;`
4. `(:Course)-[:REQUIRES]->(:Course)`. Then
   `MATCH p = (:Course {code: $c})-[:REQUIRES]->+(x) RETURN x.code, max(length(p)) AS depth ORDER BY depth DESC`. The deepest come first.
   Check for cycles too.
5. Concurrent or repeated `MERGE` without a uniqueness constraint, or merging on properties that changed. Merge the duplicates (move their
   relationships to one node, delete the rest), then add the constraint.
6. (a) SQL. (b) Graph. (c) SQL. (d) Graph, or a recursive CTE if it's small.
</details>

---

## 16. Further reading

[Cypher manual](https://neo4j.com/docs/cypher-manual/current/) · [JavaScript driver](https://neo4j.com/docs/javascript-manual/current/) · [Editions](https://neo4j.com/docs/operations-manual/current/introduction/) · [Vector indexes](https://neo4j.com/docs/cypher-manual/current/indexes/semantic-indexes/vector-indexes/) · [Graph Data Science](https://neo4j.com/docs/graph-data-science/current/)

**Next lab:** [../02-timescaledb](../02-timescaledb/)
