// 07_search_and_vectors.mjs: secondary indexes, full-text search, vectors, and time series.
//
// These used to be a separate product (Redis Stack). Since Redis 8 they are built in.
// Run (after `npm start`):   npm run lesson:search

import { clean, connect, section, show, sleep } from './_redis.mjs';

const r = await connect();
await clean(r);
await r.ft.dropIndex('lab:idx').catch(() => {});

// -------------------------------------------------------------------------------------
section('1. Plain Redis can only find things by KEY. FT.CREATE adds secondary indexes');
const products = [
  { name: 'Mechanical keyboard', description: 'Loud clicky switches for typing', category: 'computer', price: 89 },
  { name: 'Quiet keyboard', description: 'Silent membrane keys for the office', category: 'computer', price: 35 },
  { name: 'Standing desk', description: 'Electric desk with typing tray', category: 'furniture', price: 420 },
  { name: 'Office chair', description: 'Ergonomic chair for long typing sessions', category: 'furniture', price: 210 },
  { name: 'USB microphone', description: 'Clear voice for calls', category: 'computer', price: 65 },
];
for (const [i, p] of products.entries()) await r.json.set(`lab:prod:${i + 1}`, '$', p);
await r.ft.create('lab:idx', {
  '$.name': { type: 'TEXT', AS: 'name', WEIGHT: 3 },
  '$.description': { type: 'TEXT', AS: 'description' },
  '$.category': { type: 'TAG', AS: 'category' },
  '$.price': { type: 'NUMERIC', AS: 'price', SORTABLE: true },
}, { ON: 'JSON', PREFIX: 'lab:prod:' });
await sleep(300);      // indexing of existing keys happens in the background
const names = (res) => res.documents.map((d) => d.value.name ?? JSON.parse(d.value.$).name);
show('text: typing', names(await r.ft.search('lab:idx', 'typing')));
show('whole words: keys (does not match keyboard)', names(await r.ft.search('lab:idx', 'keys')));
show('prefix: key*', names(await r.ft.search('lab:idx', 'key*')));
show('typo: %keybord% (fuzzy)', names(await r.ft.search('lab:idx', '%keybord%')));
show('computer AND price 30..70', names(await r.ft.search('lab:idx', '@category:{computer} @price:[30 70]')));
show('cheapest first', names(await r.ft.search('lab:idx', '*', { SORTBY: 'price', LIMIT: { from: 0, size: 2 } })));
const agg = await r.ft.aggregate('lab:idx', '*', {
  STEPS: [{ type: 'GROUPBY', properties: '@category', REDUCE: [{ type: 'COUNT', AS: 'n' }, { type: 'AVG', property: '@price', AS: 'avg' }] }],
});
show('GROUP BY category', agg.results.map((x) => `${x.category}: n=${x.n} avg=${Number(x.avg).toFixed(0)}`).sort());
await r.json.set('lab:prod:1', '$.price', 10);
await sleep(100);
show('index follows updates: price < 20', names(await r.ft.search('lab:idx', '@price:[-inf (20]')));

// -------------------------------------------------------------------------------------
section('2. Vector sets: similarity search (see the vector lab for real embeddings)');
// Toy 3-number "embeddings": [fruitiness, vehicleness, size]
for (const [name, v] of Object.entries({
  apple: [0.95, 0.02, 0.1], pear: [0.9, 0.03, 0.12], watermelon: [0.92, 0.02, 0.4],
  bicycle: [0.02, 0.8, 0.3], car: [0.03, 0.95, 0.7], truck: [0.02, 0.97, 0.95],
})) await r.vAdd('lab:vec', v, name, { SETATTR: { wheels: { bicycle: 2, car: 4, truck: 6 }[name] ?? 0 } });
show('similar to apple', await r.vSim('lab:vec', 'apple', { COUNT: 3 }));
show('similar to a raw vector', await r.vSim('lab:vec', [0.02, 0.9, 0.9], { COUNT: 2 }));
show('...only things with fewer than 5 wheels', await r.vSim('lab:vec', [0.02, 0.9, 0.9], { COUNT: 2, FILTER: '.wheels > 0 and .wheels < 5' }));
show('with scores (1 = identical direction)', Object.fromEntries(Object.entries(await r.vSimWithScores('lab:vec', 'apple', { COUNT: 2 })).map(([k, v]) => [k, Number(v).toFixed(3)])));

// -------------------------------------------------------------------------------------
section('3. Time series: downsampling and retention built in');
await r.ts.create('lab:temp', { RETENTION: 86_400_000, LABELS: { sensor: 's1' } });
const start = 1_700_000_000_000;
for (let i = 0; i < 60; i++) await r.ts.add('lab:temp', start + i * 1000, 20 + Math.sin(i / 10) * 5);
show('raw points', (await r.ts.range('lab:temp', '-', '+')).length);
const buckets = await r.ts.range('lab:temp', '-', '+', { AGGREGATION: { type: 'AVG', timeBucket: 15_000 } });
show('average per 15 s', buckets.map((b) => b.value.toFixed(1)));
console.log('  -> Good for live dashboards that fit in memory. For months of data and SQL, use TimescaleDB (06).');

await r.ft.dropIndex('lab:idx');
await clean(r);
await r.close();
console.log('\nDone. Next lab: ../02-vector-search');
