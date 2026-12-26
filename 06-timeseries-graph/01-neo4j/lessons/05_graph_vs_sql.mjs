// 05_graph_vs_sql.mjs: is a graph database actually faster? Measure it.
//
// The same social network is loaded into Neo4j and into SQLite (built into Node, see topic 02),
// and both must return the SAME answers. Results depend on machine, data, and indexes. Note that
// SQLite runs inside this process, while Neo4j is reached over the network (inside Docker), which
// favours SQLite on small queries.
// Run (after `npm start`):   npm run lesson:graph-vs-sql

import { DatabaseSync } from 'node:sqlite';
import { connect, neo4j, run, section, settle, show, time, wipe } from './_neo4j.mjs';

const PEOPLE = 10_000; const EDGES_EACH = 5;
let seed = 7;
const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
const edges = new Set();
for (let a = 0; a < PEOPLE; a++) for (let k = 0; k < EDGES_EACH; k++) { const b = rnd(PEOPLE); if (a !== b) edges.add(`${a},${b}`); }
const list = [...edges].map((e) => { const [a, b] = e.split(',').map(Number); return { a, b }; });
console.log(`${PEOPLE.toLocaleString()} people, ${list.length.toLocaleString()} directed "knows" links`);

// ---- load both ------------------------------------------------------------------------
const sql = new DatabaseSync(':memory:');
sql.exec('CREATE TABLE knows (a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (a, b)) WITHOUT ROWID; CREATE INDEX knows_b ON knows (b, a); BEGIN');
const ins = sql.prepare('INSERT INTO knows VALUES (?, ?)');
for (const e of list) ins.run(e.a, e.b);
sql.exec('COMMIT; ANALYZE');

const driver = await connect({ disableLosslessIntegers: true });
await wipe(driver);
await run(driver, 'CREATE CONSTRAINT p_id FOR (p:P) REQUIRE p.id IS UNIQUE');
await run(driver, 'UNWIND range(0, $n - 1) AS i CREATE (:P {id: i})', { n: PEOPLE });
for (let i = 0; i < list.length; i += 5000) {
  await run(driver, 'UNWIND $rows AS r MATCH (a:P {id: toInteger(r.a)}), (b:P {id: toInteger(r.b)}) CREATE (a)-[:KNOWS]->(b)', { rows: list.slice(i, i + 5000) });
}

await settle(driver);          // without this Neo4j may plan with stale statistics and look 10x slower

const starts = Array.from({ length: 10 }, () => rnd(PEOPLE));
/** Warm up, then time all start points and check that both systems agree. */
async function compare(label, sqlFn, cypherFn) {
  sqlFn(starts[0]); await cypherFn(starts[0]);
  const a = await time(async () => starts.map(sqlFn));
  const b = await time(async () => { const out = []; for (const x of starts) out.push(await cypherFn(x)); return out; });
  const same = JSON.stringify(a.value) === JSON.stringify(b.value);
  const [x, y] = [a.ms / starts.length, b.ms / starts.length];
  show(label, `SQLite ${x.toFixed(2).padStart(8)} ms   Neo4j ${y.toFixed(2).padStart(8)} ms   ${x < y ? `SQL ${(y / x).toFixed(1)}x faster` : `graph ${(x / y).toFixed(1)}x faster`}   ${same ? 'same answers' : 'DIFFERENT ANSWERS!'}`);
}

// -------------------------------------------------------------------------------------
section('0. The fixed cost of asking');
for (let i = 0; i < 20; i++) await run(driver, 'RETURN 1 AS x');
const ping = await time(async () => { for (let i = 0; i < 50; i++) await run(driver, 'RETURN 1 AS x'); });
show('a Neo4j query that does nothing', `${(ping.ms / 50).toFixed(2)} ms (network, protocol, transaction). SQLite: a function call.`);

// -------------------------------------------------------------------------------------
section('1. How many different people are exactly N hops along? (average of 10 starting people)');
for (const depth of [1, 2, 3, 4, 5]) {
  const joins = Array.from({ length: depth - 1 }, (_, i) => `JOIN knows k${i + 2} ON k${i + 2}.a = k${i + 1}.b`).join(' ');
  const stmt = sql.prepare(`SELECT count(DISTINCT k${depth}.b) AS n FROM knows k1 ${joins} WHERE k1.a = ?`);
  const clauses = Array.from({ length: depth }, (_, i) => `MATCH (x${i})-[:KNOWS]->(x${i + 1}) WITH DISTINCT x${i + 1}`).join(' ');
  await compare(`${depth} hop${depth > 1 ? 's' : ''}`, (id) => Number(stmt.get(id).n),
    async (id) => (await run(driver, `MATCH (x0:P {id: $id}) WITH x0 ${clauses} RETURN count(x${depth}) AS n`, { id: neo4j.int(id) }))[0].n);
}
console.log('  -> Note: the Cypher removes duplicates after each hop, and this SQL only at the end.');

// -------------------------------------------------------------------------------------
section('2. The same, with SQL that also removes duplicates at each hop');
for (const depth of [3, 5]) {
  let ctes = 'h1 AS (SELECT DISTINCT b FROM knows WHERE a = ?)';
  for (let i = 2; i <= depth; i++) ctes += `, h${i} AS (SELECT DISTINCT k.b FROM h${i - 1} h JOIN knows k ON k.a = h.b)`;
  const stmt = sql.prepare(`WITH ${ctes} SELECT count(*) AS n FROM h${depth}`);
  const clauses = Array.from({ length: depth }, (_, i) => `MATCH (x${i})-[:KNOWS]->(x${i + 1}) WITH DISTINCT x${i + 1}`).join(' ');
  await compare(`${depth} hops, smarter SQL`, (id) => Number(stmt.get(id).n),
    async (id) => (await run(driver, `MATCH (x0:P {id: $id}) WITH x0 ${clauses} RETURN count(x${depth}) AS n`, { id: neo4j.int(id) }))[0].n);
}

// -------------------------------------------------------------------------------------
section('3. Shortest path between two people');
const bfs = sql.prepare(`
  WITH RECURSIVE r(id, d) AS (
    SELECT ?, 0 UNION SELECT k.b, r.d + 1 FROM r JOIN knows k ON k.a = r.id WHERE r.d < 8
  ) SELECT min(d) AS d FROM r WHERE id = ?`);
await compare('length of the shortest path', (id) => Number(bfs.get(id, (id + 4321) % PEOPLE).d),
  async (id) => (await run(driver, 'MATCH p = ANY SHORTEST (:P {id: $a})-[:KNOWS]->+(:P {id: $b}) RETURN length(p) AS d', { a: neo4j.int(id), b: neo4j.int((id + 4321) % PEOPLE) }))[0].d);

// -------------------------------------------------------------------------------------
section('4. What SQL is built for: scanning and counting everything');
const top = sql.prepare('SELECT b AS id, count(*) AS n FROM knows GROUP BY b ORDER BY n DESC, b LIMIT 5');
await compare('top 5 best-known people', () => top.all().map((r) => `${r.id}:${r.n}`),
  async () => (await run(driver, 'MATCH (p:P)<-[:KNOWS]-() RETURN p.id AS id, count(*) AS n ORDER BY n DESC, id LIMIT 5')).map((r) => `${r.id}:${r.n}`));

console.log(`
  How to read this: the answer is "it depends", and the dependence is the lesson. Choose a graph database
  when paths, variable depth, and relationships ARE the question and the queries would be hard to write
  and maintain in SQL. Don't choose it for speed on simple lookups, joins, or totals.`);
await wipe(driver);
await driver.close();
