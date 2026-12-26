// 05_pinecone.mjs: a fully managed, cloud-only vector database.
//
// Pinecone's offline emulator (Pinecone Local) reached end of life on 7 October 2026, so this
// lesson has two modes:
//   PREVIEW (default)  prints the HTTP requests the SDK would send. Nothing leaves your machine and
//                      nothing is stored, so there are no search results.
//   REAL               set PINECONE_API_KEY to a free Starter key. Creates an index called
//                      "vector-lab-demo", uses it, and deletes it again.
//
// Run (after `npm start`):   npm run lesson:pinecone
//   PowerShell: $env:PINECONE_API_KEY = '...'; npm run lesson:pinecone

import { Pinecone } from '@pinecone-database/pinecone';
import { articles, embed, section, show, sleep, textOf } from './_lab.mjs';

const REAL = Boolean(process.env.PINECONE_API_KEY);
const NAME = 'vector-lab-demo';
console.log(REAL ? 'REAL mode: using your Pinecone project.' : 'PREVIEW mode: requests are printed, not sent. (No PINECONE_API_KEY set.)');

// ---- preview transport: show each request, answer with the smallest valid reply -------
const model = {
  name: NAME, host: 'your-index.example', status: { ready: true, state: 'Ready' }, deletion_protection: 'disabled',
  schema: { fields: { _values: { type: 'dense_vector', dimension: 384, metric: 'cosine' } } },
  deployment: { deployment_type: 'managed', cloud: 'aws', region: 'us-east-1', environment: 'preview' },
};
async function previewFetch(url, init = {}) {
  const u = new URL(String(url));
  let body = init.body ? String(init.body) : '';
  body = body.replace(/\[(-?[\d.e-]+,){5,}-?[\d.e-]+\]/g, '[...384 numbers...]');   // shorten vectors
  console.log(`    ${String(init.method ?? 'GET').padEnd(6)} ${u.host}${u.pathname}${u.search}`);
  if (body) console.log(`           ${body.length > 330 ? `${body.slice(0, 330)} ...` : body}`);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/indexes' && init.method === 'POST') return json(model, 201);
  if (u.pathname.startsWith('/indexes/')) return json(model, init.method === 'DELETE' ? 202 : 200);
  if (u.pathname.endsWith('/upsert')) return json({ upsertedCount: JSON.parse(String(init.body)).vectors.length });
  if (u.pathname.endsWith('/query')) return json({ matches: [], namespace: 'kb' });
  if (u.pathname.endsWith('/fetch')) return json({ vectors: {}, namespace: 'kb' });
  return json({});
}
const pc = new Pinecone(REAL ? {} : { apiKey: 'preview', fetchApi: previewFetch });
const print = (label, r) => {
  if (!REAL) return;
  console.log(`  ${label}`);
  r.matches.forEach((m) => console.log(`      ${m.score.toFixed(3)}  ${m.id}  ${m.metadata?.title ?? ''}`));
};

let created = false;
try {
  // -----------------------------------------------------------------------------------
  section('1. Create a serverless index: dimension and metric are fixed forever');
  if (REAL && (await pc.indexes.list()).indexes?.some((i) => i.name === NAME)) {
    throw new Error(`An index named "${NAME}" already exists in your project. Delete or rename it first; this lesson won't touch it.`);
  }
  const index = await pc.indexes.create({
    name: NAME,
    schema: { fields: { _values: { type: 'dense_vector', dimension: 384, metric: 'cosine' } } },
    deployment: { deploymentType: 'managed', cloud: 'aws', region: 'us-east-1' },
    waitUntilReady: true,
  });
  created = true;
  // Target by HOST: no lookup on each request. A namespace is a partition inside the index.
  const kb = pc.index({ host: index.host, namespace: 'kb' });

  // -----------------------------------------------------------------------------------
  section('2. Upsert records: id + values + metadata, in batches');
  const vectors = await embed(articles.map(textOf));
  const records = articles.map((a, i) => ({ id: a.id, values: vectors[i], metadata: { title: a.title, category: a.category, plan: a.plan, year: a.year } }));
  for (let i = 0; i < records.length; i += 15) await kb.upsert({ records: records.slice(i, i + 15) });
  console.log('  -> Store short metadata for filtering and display. Keep the full text in your main database.');

  // -----------------------------------------------------------------------------------
  section('3. Eventually consistent: a write is not searchable immediately');
  const [v] = await embed(['I want a refund']);
  if (REAL) {
    const t = performance.now();
    let r;
    do { r = await kb.query({ vector: v, topK: 1 }); if (!r.matches.length) await sleep(500); } while (!r.matches.length && performance.now() - t < 60_000);
    show('first result visible after', `${((performance.now() - t) / 1000).toFixed(1)} s`);
  } else console.log('  (In REAL mode this measures the delay. Tests that write then search at once will be flaky.)');

  // -----------------------------------------------------------------------------------
  section('4. Query, then query with a metadata filter');
  print('"I want a refund"', await kb.query({ vector: v, topK: 3, includeMetadata: true }));
  print('only team or pro plans, 2025 or later', await kb.query({
    vector: v, topK: 3, includeMetadata: true,
    filter: { plan: { $in: ['team', 'pro'] }, year: { $gte: 2025 } },
  }));
  console.log('  -> Filters apply DURING the search, so you still get topK results (compare lesson 3, section 5).');

  // -----------------------------------------------------------------------------------
  section('5. Namespaces: one per tenant');
  const other = pc.index({ host: index.host, namespace: 'customer-42' });
  print('same query, another namespace (empty)', await other.query({ vector: v, topK: 3 }));
  console.log('  -> A query sees one namespace only: isolation, and a smaller search. The namespace must come from');
  console.log('     the signed-in user on your SERVER, never from the browser.');

  // -----------------------------------------------------------------------------------
  section('6. Update metadata, fetch by id, delete');
  await kb.update({ id: 'a02', metadata: { year: 2026 } });
  const fetched = await kb.fetch({ ids: ['a02'] });
  if (REAL) show('a02 now', fetched.records?.a02?.metadata);
  await kb.deleteMany({ ids: ['a01'] });
} finally {
  if (created) {
    section('7. Clean up');
    await pc.indexes.delete(NAME);
    if (REAL) show('deleted index', NAME);
  }
}
console.log('\nNext: npm run lesson:rag');
process.exit(0);
