// 04_chroma.mjs: a database built only for embeddings, with a very small API.
// Run (after `npm start`):   npm run lesson:chroma

import { ChromaClient } from 'chromadb';
import { articles, embed, section, show, textOf } from './_lab.mjs';

const chroma = new ChromaClient({ host: '127.0.0.1', port: 8001, ssl: false });
try { await chroma.heartbeat(); } catch { console.error('Chroma is not running. Start it first:  npm start'); process.exit(1); }
for (const name of ['articles', 'articles_l2', 'wrong_dims']) await chroma.deleteCollection({ name }).catch(() => {});

// Chroma can embed for you. We plug in the lab's local model, so adding and querying take plain text.
class LocalEmbeddings {
  name = 'lab-minilm';
  async generate(texts) { return embed(texts); }
}
const embeddingFunction = new LocalEmbeddings();
const brief = (r, n = 3) => r.ids[0].slice(0, n).map((id, i) => `${id} (${r.distances[0][i].toFixed(3)})`).join('  ');

// -------------------------------------------------------------------------------------
section('1. Create a collection and add documents');
const col = await chroma.createCollection({ name: 'articles', embeddingFunction, configuration: { hnsw: { space: 'cosine' } } });
await col.add({
  ids: articles.map((a) => a.id),
  documents: articles.map(textOf),
  metadatas: articles.map((a) => ({ category: a.category, plan: a.plan, year: a.year })),
});
show('API version', await chroma.version());
show('documents', await col.count());

// -------------------------------------------------------------------------------------
section('2. Query with plain text');
for (const question of ['I want a refund', 'a stranger logged in as me']) {
  const r = await col.query({ queryTexts: [question], nResults: 2 });
  console.log(`  "${question}"`);
  r.ids[0].forEach((id, i) => console.log(`      ${r.distances[0][i].toFixed(3)}  ${id}  ${r.documents[0][i].slice(0, 60)}`));
}
console.log('  -> These are DISTANCES: smaller is better (cosine distance = 1 - similarity).');

// -------------------------------------------------------------------------------------
section('3. Filters: metadata (where) and text (whereDocument)');
const ask = async (label, extra) => show(label, brief(await col.query({ queryTexts: ['keep my account safe'], nResults: 3, ...extra })));
await ask('no filter', {});
await ask("plan = 'team'", { where: { plan: 'team' } });
await ask('year >= 2026 AND category in (...)', { where: { $and: [{ year: { $gte: 2026 } }, { category: { $in: ['security', 'api'] } }] } });
await ask("document contains 'hardware key'", { whereDocument: { $contains: 'hardware key' } });

// -------------------------------------------------------------------------------------
section('4. add vs update vs upsert');
await col.add({ ids: ['a01'], documents: ['REPLACED?'] });
show('add with an EXISTING id', (await col.get({ ids: ['a01'] })).documents[0].slice(0, 40));
await col.update({ ids: ['nope'], documents: ['x'] });
show('update a MISSING id, rows found', (await col.get({ ids: ['nope'] })).ids.length);
console.log('  -> GOTCHA: both did nothing and raised no error. Use upsert.');
await col.upsert({ ids: ['a01', 'new1'], documents: ['Changing your card is done in Billing.', 'A brand new article.'], metadatas: [{ category: 'billing' }, { category: 'misc' }] });
show('after upsert', `${(await col.get({ ids: ['a01'] })).documents[0].slice(0, 40)} | count=${await col.count()}`);
await col.delete({ where: { category: 'misc' } });
show('after delete by metadata', await col.count());

// -------------------------------------------------------------------------------------
section('5. The default distance is L2, not cosine');
const l2 = await chroma.createCollection({ name: 'articles_l2', embeddingFunction });
await l2.add({ ids: articles.map((a) => a.id), documents: articles.map(textOf) });
show('cosine collection', brief(await col.query({ queryTexts: ['I want a refund'], nResults: 2 })));
show('default collection (squared L2)', brief(await l2.query({ queryTexts: ['I want a refund'], nResults: 2 })));
console.log('  -> Same order here, because this model returns length-1 vectors, but a different scale. A score');
console.log('     threshold tuned on one is wrong on the other. The space cannot be changed later.');

// -------------------------------------------------------------------------------------
section('6. One collection, one model');
const wrong = await chroma.createCollection({ name: 'wrong_dims', embeddingFunction: null });
await wrong.add({ ids: ['x'], embeddings: [[1, 2, 3]], documents: ['three numbers'] });
show('adding 4 dimensions to a 3-dimension collection', await wrong.add({ ids: ['y'], embeddings: [[1, 2, 3, 4]] }).then(() => 'accepted?!').catch((e) => e.message.split(': ').slice(-1)[0].slice(0, 90)));

// -------------------------------------------------------------------------------------
section('7. Read by id or page through everything (no vectors involved)');
show('get by metadata', (await col.get({ where: { category: 'api' } })).ids);
show('page 2 of 5', (await col.get({ limit: 5, offset: 5 })).ids);
show('peek at the first', (await col.peek({ limit: 1 })).ids);

for (const name of ['articles_l2', 'wrong_dims']) await chroma.deleteCollection({ name });
console.log('\nThe "articles" collection is kept in the chroma volume. Next: npm run lesson:pinecone');
process.exit(0);
