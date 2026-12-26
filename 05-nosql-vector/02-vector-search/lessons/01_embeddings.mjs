// 01_embeddings.mjs: what an embedding is, with no database at all.
//
// An embedding model turns text into a list of numbers so that texts with similar MEANING get
// similar numbers. "Search" then means: find the nearest lists of numbers.
// Run (after `npm start`):   npm run lesson:embeddings

import { articles, cosine, dot, embed, norm, section, show, textOf } from './_lab.mjs';

// -------------------------------------------------------------------------------------
section('1. Text in, numbers out');
const [cat] = await embed(['cat']);
show('dimensions', cat.length);
show('first 5 numbers of "cat"', cat.slice(0, 5));
show('length of the vector', norm(cat).toFixed(4));
show('same text twice gives the same vector', cosine(cat, (await embed(['cat']))[0]).toFixed(4));
console.log('  -> No single number means anything. Only distances between vectors do.');

// -------------------------------------------------------------------------------------
section('2. Similar meaning, similar vectors (even with no words in common)');
const pairs = [
  ['How do I get my money back?', 'Request a refund'],
  ['My phone battery dies quickly', 'Power consumption on mobile'],
  ['The bank of the river', 'The bank approved my loan'],
  ['I love this app', 'The weather is cold today'],
];
for (const [a, b] of pairs) { const [x, y] = await embed([a, b]); show(`${a} | ${b}`.slice(0, 64).padEnd(64), cosine(x, y).toFixed(3)); }

// -------------------------------------------------------------------------------------
section('3. What embeddings are BAD at');
const traps = [
  ['I love this app', 'I hate this app', 'opposites look similar'],
  ['The refund was approved', 'The refund was not approved', 'negation is nearly invisible'],
  ['Error LP-4042', 'Error LP-4043', 'codes and ids blur together'],
  ['The meeting is on May 3', 'The meeting is on May 30', 'numbers and dates too'],
  ['Alice paid Bob', 'Bob paid Alice', 'who did what to whom'],
];
for (const [a, b, why] of traps) { const [x, y] = await embed([a, b]); show(`${a} | ${b}`.padEnd(64), `${cosine(x, y).toFixed(3)}  ${why}`); }
console.log('  -> Similar does not mean true, equal, or relevant. Keep exact search for exact things (lesson 6).');

// -------------------------------------------------------------------------------------
section('4. Three distance measures');
const [p, q] = await embed(['reset my password', 'I forgot my login']);
const l2 = Math.sqrt(p.reduce((s, x, i) => s + (x - q[i]) ** 2, 0));
show('cosine similarity (direction)', cosine(p, q).toFixed(4));
show('dot product', dot(p, q).toFixed(4));
show('L2 distance (straight line)', l2.toFixed(4));
show('L2 computed from cosine: sqrt(2 - 2cos)', Math.sqrt(2 - 2 * cosine(p, q)).toFixed(4));
console.log('  -> This model returns vectors of length 1, so all three give the SAME ranking. If yours are not');
console.log('     normalized they differ. Use the measure the model was trained for.');

// -------------------------------------------------------------------------------------
section('5. Semantic search in 3 lines (brute force)');
const vectors = await embed(articles.map(textOf));
async function search(question, k = 3) {
  const [v] = await embed([question]);
  return articles.map((a, i) => ({ title: a.title, score: cosine(v, vectors[i]) })).sort((x, y) => y.score - x.score).slice(0, k);
}
for (const question of ['a stranger logged in as me', 'can I write on an airplane', 'best pizza in Naples']) {
  console.log(`  "${question}"`);
  (await search(question)).forEach((h) => console.log(`      ${h.score.toFixed(3)}  ${h.title}`));
}
console.log('  -> The pizza question still returns 3 results: nearest-neighbour search ALWAYS returns something.');
console.log('     Decide on a minimum score by looking at your own data.');

// -------------------------------------------------------------------------------------
section('6. Why chunking matters');
const long = `${'This paragraph talks about nothing in particular and goes on and on. '.repeat(30)} Refunds are available for 30 days.`;
const [vLong, vShort, vQ] = await embed([long, 'Refunds are available for 30 days.', 'how long can I get a refund']);
show('question vs the one relevant sentence', cosine(vQ, vShort).toFixed(3));
show('question vs the long document containing it', cosine(vQ, vLong).toFixed(3));
console.log('  -> A vector is an average. Details drown in long text, and this model ignores everything past 256');
console.log('     tokens. Split documents into focused pieces, with a little overlap.');

console.log('\nNext: npm run lesson:pgvector');
