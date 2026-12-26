// 02_pgvector.mjs: vector search inside PostgreSQL.
//
// pgvector adds a `vector` type, distance operators, and indexes to ordinary Postgres, so
// vectors sit next to your data with JOINs, WHERE, transactions, and backups.
// Run (after `npm start`):   npm run lesson:pgvector

import { connectPg, embed, loadArticles, section, show, toSql } from './_lab.mjs';

const db = await connectPg();
await loadArticles(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const vec = async (text) => toSql((await embed([text]))[0]);

// -------------------------------------------------------------------------------------
section('1. The extension and the table');
show('pgvector version', (await q("SELECT extversion FROM pg_extension WHERE extname = 'vector'"))[0].extversion);
show('rows', (await q('SELECT count(*)::int AS n FROM articles'))[0].n);
show('bytes per vector(384)', (await q('SELECT pg_column_size(embedding) AS b FROM articles LIMIT 1'))[0].b);
console.log('  -> 4 bytes per dimension + 8. A million 1536-dimension vectors is about 6 GB before any index.');

// -------------------------------------------------------------------------------------
section('2. Distance operators:  <=> cosine   <-> L2   <#> negative inner product   <+> L1');
const v = await vec('I want a refund');
for (const r of await q(`
    SELECT title, round((embedding <=> $1)::numeric, 3) AS cosine_distance,
           round((1 - (embedding <=> $1))::numeric, 3)  AS similarity,
           round((embedding <-> $1)::numeric, 3)        AS l2,
           round((embedding <#> $1)::numeric, 3)        AS neg_inner
    FROM articles ORDER BY embedding <=> $1 LIMIT 3`, [v])) show(r.title, r);
console.log('  -> DISTANCE: smaller is closer. <#> is negative because Postgres indexes only sort ascending.');

// -------------------------------------------------------------------------------------
section('3. The reason to use pgvector: it is just SQL');
for (const r of await q(`
    SELECT title, year FROM articles WHERE plan <> 'team' AND year >= 2026
    ORDER BY embedding <=> $1 LIMIT 3`, [await vec('protect my account')])) show(`${r.title}`, String(r.year));
await q('DROP TABLE IF EXISTS feedback');
await q('CREATE TABLE feedback (article_id text REFERENCES articles(id) ON DELETE CASCADE, helpful boolean)');
await q("INSERT INTO feedback SELECT id, (ascii(right(id, 1)) % 3 > 0) FROM articles, generate_series(1, 4)");
for (const r of await q(`
    SELECT a.title, round(avg(f.helpful::int) * 100) AS helpful_pct
    FROM (SELECT * FROM articles ORDER BY embedding <=> $1 LIMIT 5) a
    JOIN feedback f ON f.article_id = a.id
    GROUP BY a.id, a.title ORDER BY helpful_pct DESC LIMIT 3`, [await vec('sync problems')])) show(`JOIN: ${r.title}`, `${r.helpful_pct}% helpful`);

// -------------------------------------------------------------------------------------
section('4. Transactions: text and vector can never disagree');
await q('BEGIN');
await q("UPDATE articles SET body = 'Refunds are no longer offered.' WHERE id = 'a02'");
await q('ROLLBACK');
show('after ROLLBACK', (await q("SELECT left(body, 50) AS b FROM articles WHERE id = 'a02'"))[0].b);
console.log('  -> With a separate vector database you must keep two systems in sync yourself.');

// -------------------------------------------------------------------------------------
section('5. "More like this": compare rows with each other');
for (const r of await q(`
    SELECT b.title, round((1 - (a.embedding <=> b.embedding))::numeric, 3) AS similarity
    FROM articles a JOIN articles b ON b.id <> a.id
    WHERE a.id = 'a12' ORDER BY a.embedding <=> b.embedding LIMIT 3`)) show(`like LP-4042: ${r.title}`, r.similarity);
show('average vector per category (AVG works)', (await q('SELECT category, vector_dims(avg(embedding)) AS dims FROM articles GROUP BY 1 LIMIT 1'))[0]);

// -------------------------------------------------------------------------------------
section('6. Mistakes Postgres catches for you');
for (const [label, sql] of [
  ['wrong number of dimensions', "INSERT INTO articles (id,title,body,category,plan,year,embedding) VALUES ('x','t','b','c','p',1,'[1,2,3]')"],
  ['comparing different dimensions', "SELECT '[1,2]'::vector <=> '[1,2,3]'::vector"],
  ['NaN inside a vector', "SELECT '[NaN,1]'::vector"],
]) { try { await q(sql); show(label, 'accepted?!'); } catch (e) { show(label, e.message); } }
console.log('  -> It can NOT catch vectors from a different MODEL with the same dimensions. Store the model name.');

// -------------------------------------------------------------------------------------
section('7. Smaller vectors');
for (const [type, expr] of [['vector   (4 bytes/dim)', 'embedding'], ['halfvec  (2 bytes/dim)', 'embedding::halfvec(384)'], ['bit      (1 bit/dim)', 'binary_quantize(embedding)']]) {
  show(type, `${(await q(`SELECT pg_column_size(${expr}) AS b FROM articles LIMIT 1`))[0].b} bytes`);
}
const top = async (order) => (await q(`SELECT id FROM articles ORDER BY ${order} LIMIT 5`, [v])).map((r) => r.id).join(' ');
show('top 5 with vector', await top('embedding <=> $1::vector'));
show('top 5 with halfvec', await top('embedding::halfvec(384) <=> $1::halfvec(384)'));
show('top 5 with 1 bit per dimension', await top('binary_quantize(embedding) <~> binary_quantize($1::vector)'));
console.log('  -> halfvec is usually a free win. Bits are for a fast first pass, then re-rank with full vectors.');

await db.end();
console.log('\nNext: npm run lesson:indexes');
