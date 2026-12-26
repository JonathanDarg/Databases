// 02_caching_patterns.mjs: the #1 use of Redis, and the ways caches go wrong.
//
// A fake "slow database" counts its queries, so you can see what each pattern saves.
// Run (after `npm start`):   npm run lesson:caching

import { randomUUID } from 'node:crypto';
import { clean, connect, section, show, sleep } from './_redis.mjs';

const r = await connect();
await clean(r);

// ---- the slow database ---------------------------------------------------------------
let queries = 0;
const table = new Map([['1', { id: '1', name: 'Pen', price: 250 }], ['2', { id: '2', name: 'Pad', price: 900 }]]);
async function dbFind(id) { queries += 1; await sleep(80); return table.get(id) ?? null; }
const ms = async (fn) => { const t = performance.now(); await fn(); return `${(performance.now() - t).toFixed(1)} ms`; };
const EX = (value) => ({ expiration: { type: 'EX', value } });

// -------------------------------------------------------------------------------------
section('1. Cache-aside (lazy loading): the standard pattern');
async function getProduct(id) {
  const hit = await r.get(`lab:product:${id}`);
  if (hit !== null) return JSON.parse(hit);
  const row = await dbFind(id);
  if (row) await r.set(`lab:product:${id}`, JSON.stringify(row), EX(60));
  return row;
}
show('first read  (miss)', await ms(() => getProduct('1')));
show('second read (hit)', await ms(() => getProduct('1')));
show('database queries', queries);

// -------------------------------------------------------------------------------------
section('2. Stale data: the database changed, the cache did not');
table.set('1', { id: '1', name: 'Pen', price: 300 });
show('price after update, no invalidation', (await getProduct('1')).price);
await r.unlink('lab:product:1');                  // invalidate: DELETE, don't overwrite
show('price after deleting the cache key', (await getProduct('1')).price);
console.log('  -> On write: update the DATABASE first, then DELETE the key. Always keep a TTL as a safety net.');

// -------------------------------------------------------------------------------------
section('3. The race that leaves a cache stale');
// Reader misses and reads the OLD row; a writer updates and deletes; the reader then caches OLD.
await r.unlink('lab:product:2');
const slowReader = (async () => {
  const row = { ...table.get('2') };              // reads price 900 ...
  await sleep(100);                               // ... and is slow
  await r.set('lab:product:2', JSON.stringify(row), EX(60));
})();
await sleep(20);
table.set('2', { id: '2', name: 'Pad', price: 1 });
await r.unlink('lab:product:2');                  // runs BEFORE the reader writes
await slowReader;
show('database price', table.get('2').price);
show('cached price (stale until the TTL!)', (await getProduct('2')).price);
console.log('  -> No cache-aside code fully avoids this. Short TTLs bound the damage. For critical data');
console.log('     use versioned keys, or read the database.');

// -------------------------------------------------------------------------------------
section('4. Cache stampede: one popular key expires, everyone hits the database');
await r.unlink('lab:product:1'); queries = 0;
await Promise.all(Array.from({ length: 100 }, () => getProduct('1')));
show('100 simultaneous readers, plain cache-aside', `${queries} database queries`);

async function getSingleFlight(id) {
  const key = `lab:product:${id}`; const lockKey = `lab:lock:${id}`; const token = randomUUID();
  for (let i = 0; i < 100; i++) {
    const hit = await r.get(key);
    if (hit !== null) return JSON.parse(hit);
    if (await r.set(lockKey, token, { condition: 'NX', expiration: { type: 'PX', value: 2000 } })) {
      try {
        const again = await r.get(key);           // someone may have filled it just before we got the lock
        if (again !== null) return JSON.parse(again);
        const row = await dbFind(id);
        await r.set(key, JSON.stringify(row), EX(60));
        return row;
      } finally {
        if (await r.get(lockKey) === token) await r.del(lockKey);   // lesson 3 makes this atomic
      }
    }
    await sleep(20);                              // someone else is loading it
  }
  return dbFind(id);                              // fall back rather than fail
}
await r.unlink('lab:product:1'); queries = 0;
await Promise.all(Array.from({ length: 100 }, () => getSingleFlight('1')));
show('100 simultaneous readers, with a lock', `${queries} database query`);

// -------------------------------------------------------------------------------------
section('5. Cache avalanche: many keys expiring at the same instant');
const jitter = (base) => Math.round(base * (0.9 + Math.random() * 0.2));
const ttls = Array.from({ length: 6 }, () => jitter(600));
show('fixed TTLs all expire together', [600, 600, 600, 600, 600, 600]);
show('TTL +/- 10% jitter spreads them out', ttls);

// -------------------------------------------------------------------------------------
section('6. Cache penetration: asking for things that do not exist');
queries = 0;
for (let i = 0; i < 20; i++) await getProduct('999');
show('20 reads of a missing id', `${queries} queries (null was never cached)`);
async function getWithNegativeCache(id) {
  const hit = await r.get(`lab:neg:${id}`);
  if (hit !== null) return JSON.parse(hit);
  const row = await dbFind(id);
  await r.set(`lab:neg:${id}`, JSON.stringify(row), EX(row ? 60 : 10));   // short TTL for "not found"
  return row;
}
queries = 0;
for (let i = 0; i < 20; i++) await getWithNegativeCache('999');
show('20 reads, caching the "not found"', `${queries} query`);
await r.sendCommand(['BF.RESERVE', 'lab:ids', '0.01', '10000']);
for (const id of table.keys()) await r.sendCommand(['BF.ADD', 'lab:ids', id]);
show('Bloom filter: 1 exists? / 999 exists?', [await r.sendCommand(['BF.EXISTS', 'lab:ids', '1']), await r.sendCommand(['BF.EXISTS', 'lab:ids', '999'])]);
console.log('  -> Bloom: "no" is certain, "yes" means probably. It stops random-id attacks before the database.');

// -------------------------------------------------------------------------------------
section('7. Running out of memory: eviction policies');
// Changes a setting on this lab server, then restores it.
const before = { max: (await r.configGet('maxmemory')).maxmemory, policy: (await r.configGet('maxmemory-policy'))['maxmemory-policy'] };
show('default policy', before.policy);
const used = Number(/used_memory:(\d+)/.exec(await r.info('memory'))[1]);
try {
  await r.configSet('maxmemory', String(used + 3 * 1024 * 1024));
  const fill = async () => {
    for (let i = 0; i < 6000; i++) await r.set(`lab:fill:${i}`, 'x'.repeat(1024));
  };
  await r.configSet('maxmemory-policy', 'noeviction');
  show('noeviction: writing past the limit', await fill().then(() => 'ok').catch((e) => e.message.slice(0, 70)));
  show('  reads still work', await r.exists('lab:fill:0'));
  await clean(r, 'lab:fill:*');
  await r.configSet('maxmemory-policy', 'allkeys-lru');
  const evictedBefore = Number(/evicted_keys:(\d+)/.exec(await r.info('stats'))[1]);
  show('allkeys-lru: writing past the limit', await fill().then(() => 'ok'));
  show('  keys evicted to make room', Number(/evicted_keys:(\d+)/.exec(await r.info('stats'))[1]) - evictedBefore);
} finally {
  await r.configSet('maxmemory', before.max);
  await r.configSet('maxmemory-policy', before.policy);
}
console.log('  -> As a cache: set maxmemory and allkeys-lru (or allkeys-lfu). As a database: noeviction,');
console.log('     and alert well before it is full. The default, noeviction, makes a full cache reject writes.');

// -------------------------------------------------------------------------------------
section('8. Is the cache working? The hit ratio');
const stats = await r.info('stats');
const hits = Number(/keyspace_hits:(\d+)/.exec(stats)[1]); const misses = Number(/keyspace_misses:(\d+)/.exec(stats)[1]);
show('hits / misses / ratio since start', `${hits} / ${misses} / ${(hits / (hits + misses) * 100).toFixed(1)}%`);

await clean(r);
await r.close();
console.log('\nNext: npm run lesson:patterns');
