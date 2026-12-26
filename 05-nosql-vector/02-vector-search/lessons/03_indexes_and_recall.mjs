// 03_indexes_and_recall.mjs: approximate search. Faster, but it can miss results.
//
// Exact search compares the query with EVERY vector. An ANN index (HNSW, IVFFlat) looks at a
// small part and returns results that are PROBABLY the nearest. RECALL measures how many of
// the true nearest neighbours it found. This lesson measures it instead of trusting it.
// Takes about a minute (it builds 30,000 synthetic vectors).
// Run (after `npm start`):   npm run lesson:indexes

import { connectPg, section, show, toSql } from './_lab.mjs';

const db = await connectPg();
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
await q('CREATE EXTENSION IF NOT EXISTS vector');
const N = 30_000; const DIM = 128; const FACTORS = 24; const K = 10; const QUERIES = 50;

// ---- reproducible pseudo-random data: 24 hidden factors spread over 128 dimensions, plus noise.
// Like real embeddings, it has structure but no neat, separate clusters.
let seed = 42;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const mix = Array.from({ length: DIM }, () => Array.from({ length: FACTORS }, gauss));
const makeVector = () => {
  const z = Array.from({ length: FACTORS }, gauss);
  return toSql(mix.map((m) => Number((m.reduce((s, x, i) => s + x * z[i], 0) + gauss()).toFixed(3))));
};

section(`1. Loading ${N.toLocaleString()} vectors of ${DIM} dimensions`);
await q('DROP TABLE IF EXISTS items');
await q(`CREATE TABLE items (id int PRIMARY KEY, tenant int NOT NULL, embedding vector(${DIM}) NOT NULL)`);
let t = performance.now();
for (let i = 0; i < N; i += 1000) {
  const rows = Array.from({ length: 1000 }, (_, j) => `(${i + j},${Math.floor(rnd() * 100)},'${makeVector()}')`);
  await q(`INSERT INTO items VALUES ${rows.join(',')}`);
}
await q('ANALYZE items');
show('loaded in', `${((performance.now() - t) / 1000).toFixed(1)} s`);
show('table size', (await q("SELECT pg_size_pretty(pg_table_size('items')) AS s"))[0].s);
const queries = Array.from({ length: QUERIES }, makeVector);

const SEARCH = `SELECT id FROM items ORDER BY embedding <=> $1 LIMIT ${K}`;
async function run(sql = SEARCH) {
  const out = []; const start = performance.now();
  for (const v of queries) out.push((await q(sql, [v])).map((r) => r.id));
  return { out, ms: (performance.now() - start) / QUERIES };
}
const recallOf = (got, want) => got.reduce((s, g, i) => s + g.filter((id) => want[i].includes(id)).length, 0) / want.flat().length;
const row = (label, ms, recall, extra = '') => show(label, `${ms.toFixed(2).padStart(7)} ms/query   recall@${K} = ${(recall * 100).toFixed(1).padStart(5)}%   ${extra}`);

// -------------------------------------------------------------------------------------
section('2. Exact search: the ground truth');
const exact = await run();
row('sequential scan', exact.ms, 1);
console.log('  -> Perfect recall, no index to build. Under about 10,000 rows per search this is often all you need.');

// -------------------------------------------------------------------------------------
section('3. HNSW: a navigable graph. Tune with hnsw.ef_search');
await q("SET maintenance_work_mem = '256MB'");
t = performance.now();
await q('CREATE INDEX items_hnsw ON items USING hnsw (embedding vector_cosine_ops)');   // m = 16, ef_construction = 64
show('build time / index size', `${((performance.now() - t) / 1000).toFixed(1)} s / ${(await q("SELECT pg_size_pretty(pg_relation_size('items_hnsw')) AS s"))[0].s}`);
for (const ef of [10, 40, 100, 400]) {
  await q(`SET hnsw.ef_search = ${ef}`);
  const r = await run();
  row(`ef_search = ${ef}${ef === 40 ? ' (default)' : ''}`, r.ms, recallOf(r.out, exact.out), `${(exact.ms / r.ms).toFixed(0)}x faster`);
}
console.log('  -> More ef_search = better recall, slower. It also caps the rows returned: LIMIT 100 needs ef_search >= 100.');
await q('SET hnsw.ef_search = 40');

// -------------------------------------------------------------------------------------
section('4. When the index is NOT used');
const plan = async (sql) => (await q(`EXPLAIN ${sql}`, [queries[0]])).map((r) => r['QUERY PLAN']).find((l) => /Scan/.test(l)).trim().slice(0, 70);
show('<=> with a cosine index', await plan(SEARCH));
show('<-> (L2) with a cosine index', await plan(`SELECT id FROM items ORDER BY embedding <-> $1 LIMIT ${K}`));
show('no LIMIT', await plan('SELECT id FROM items ORDER BY embedding <=> $1'));
show('ORDER BY 1 - (distance) DESC', await plan(`SELECT id FROM items ORDER BY 1 - (embedding <=> $1) DESC LIMIT ${K}`));
console.log('  -> The operator must match the index, with ORDER BY distance ascending and a LIMIT.');

// -------------------------------------------------------------------------------------
section('5. The filtering trap: WHERE is applied AFTER the index scan');
await q('CREATE INDEX items_tenant ON items (tenant)');
await q('ANALYZE items');
const FILTERED = `SELECT id FROM items WHERE tenant = 7 ORDER BY embedding <=> $1 LIMIT ${K}`;
await q('SET enable_indexscan = off'); await q('SET enable_bitmapscan = off');
const exactF = await run(FILTERED);
await q('RESET enable_indexscan'); await q('RESET enable_bitmapscan');
show('what the planner chooses by itself', await plan(FILTERED));
// Force the vector index, as happens when the planner misjudges the filter
await q('DROP INDEX items_tenant');
await q('SET enable_seqscan = off'); await q('SET enable_sort = off');
const describe = (r) => `${(r.out.flat().length / QUERIES).toFixed(1)} of ${K} rows returned`;
let r = await run(FILTERED);
row('vector index, tenant = 7 (1% of rows)', r.ms, recallOf(r.out, exactF.out), describe(r));
for (const mode of ['relaxed_order', 'strict_order']) {
  await q(`SET hnsw.iterative_scan = ${mode}`);
  r = await run(FILTERED);
  row(`iterative_scan = ${mode}`, r.ms, recallOf(r.out, exactF.out), describe(r));
}
await q('RESET hnsw.iterative_scan'); await q('RESET enable_seqscan'); await q('RESET enable_sort');
await q('CREATE INDEX items_tenant ON items (tenant)'); await q('ANALYZE items');
r = await run(FILTERED);
row('B-tree on tenant, then exact sort', r.ms, recallOf(r.out, exactF.out), describe(r));
console.log('  -> Without iterative scan you silently get too few rows. For a selective filter, a plain B-tree plus');
console.log('     exact sort is best. For tenants, consider partitioning or a partial index per large tenant.');

// -------------------------------------------------------------------------------------
section('6. IVFFlat: clusters instead of a graph');
await q('DROP INDEX items_hnsw');
t = performance.now();
await q('CREATE INDEX items_ivf ON items USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)');
show('build time / index size', `${((performance.now() - t) / 1000).toFixed(1)} s / ${(await q("SELECT pg_size_pretty(pg_relation_size('items_ivf')) AS s"))[0].s}`);
for (const p of [1, 5, 20, 50]) {
  await q(`SET ivfflat.probes = ${p}`);
  const x = await run();
  row(`probes = ${p}${p === 1 ? ' (default)' : ''}`, x.ms, recallOf(x.out, exact.out), `${(exact.ms / x.ms).toFixed(0)}x faster`);
}
console.log('  -> Quick to build, but build it AFTER loading data: the clusters are learned from existing rows.');
console.log('     HNSW is the usual default. Always measure recall on YOUR vectors: these are synthetic.');

await q('DROP TABLE items');
await db.end();
console.log('\nNext: npm run lesson:chroma');
