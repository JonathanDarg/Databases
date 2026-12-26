// 01_data_types.mjs: Redis is a server of DATA STRUCTURES, not just strings.
//
// Choosing the right structure is most of the skill. Each section names the job it does best.
// Run (after `npm start`):   npm run lesson:types

import { clean, connect, section, show, sleep } from './_redis.mjs';

const r = await connect();
await clean(r);

// -------------------------------------------------------------------------------------
section('1. Strings: cached values, counters, flags');
await r.set('lab:greeting', 'hello');
show('SET / GET', await r.get('lab:greeting'));
show('GET a missing key', await r.get('lab:nope'));
show('INCR page views (atomic, creates at 0)', [await r.incr('lab:views'), await r.incr('lab:views'), await r.incrBy('lab:views', 10)]);
show('SET ... NX (only if absent)', await r.set('lab:greeting', 'changed', { condition: 'NX' }));
show('MSET + MGET (one round trip)', (await r.mSet({ 'lab:a': '1', 'lab:b': '2' }), await r.mGet(['lab:a', 'lab:b', 'lab:missing'])));
console.log('  -> Key names are flat. "lab:user:42" is only a naming convention; there are no tables.');

// -------------------------------------------------------------------------------------
section('2. Expiry: every key can have a TTL');
await r.set('lab:otp', '493021', { expiration: { type: 'PX', value: 300 } });
show('value right away', await r.get('lab:otp'));
await sleep(400);
show('value after 400 ms', await r.get('lab:otp'));
await r.set('lab:session', 'x', { expiration: { type: 'EX', value: 100 } });
show('TTL before an overwrite', await r.ttl('lab:session'));
await r.set('lab:session', 'y');
show('TTL after a plain SET  (-1 = never expires!)', await r.ttl('lab:session'));
console.log('  -> GOTCHA: SET clears the TTL. Pass EX again, or use KEEPTTL.');

// -------------------------------------------------------------------------------------
section('3. Hashes: objects with fields');
await r.hSet('lab:user:42', { name: 'Ana', plan: 'pro', logins: 0 });
await r.hIncrBy('lab:user:42', 'logins', 1);
show('HGET one field', await r.hGet('lab:user:42', 'name'));
show('HGETALL (everything comes back as strings)', await r.hGetAll('lab:user:42'));
await r.hSet('lab:user:42', 'resetToken', 'abc');
await r.hExpire('lab:user:42', 'resetToken', 60);
show('HEXPIRE: TTL on ONE field (7.4+)', await r.hTTL('lab:user:42', ['resetToken', 'name']));

// -------------------------------------------------------------------------------------
section('4. Lists: queues, recent items');
for (const item of ['a', 'b', 'c', 'd', 'e']) {
  await r.lPush('lab:recent', item);
  await r.lTrim('lab:recent', 0, 2);      // keep only the newest 3: a bounded log
}
show('newest 3', await r.lRange('lab:recent', 0, -1));

// -------------------------------------------------------------------------------------
section('5. Sets: membership, tags, unique visitors');
await r.sAdd('lab:tag:db', ['p1', 'p2', 'p3']);
await r.sAdd('lab:tag:nosql', ['p2', 'p3', 'p4']);
show('SINTER: tagged db AND nosql', (await r.sInter(['lab:tag:db', 'lab:tag:nosql'])).sort());
show('SDIFF: db but NOT nosql', await r.sDiff(['lab:tag:db', 'lab:tag:nosql']));
show('SADD the same member again (returns added)', await r.sAdd('lab:tag:db', 'p1'));

// -------------------------------------------------------------------------------------
section('6. Sorted sets: leaderboards, priority queues, time windows');
await r.zAdd('lab:scores', [{ score: 120, value: 'ana' }, { score: 300, value: 'ben' }, { score: 210, value: 'cy' }]);
await r.zIncrBy('lab:scores', 150, 'ana');
show('top 2', await r.zRangeWithScores('lab:scores', 0, 1, { REV: true }));
show("ana's rank (0 = first)", await r.zRevRank('lab:scores', 'ana'));
show('scores between 200 and 280', await r.zRangeByScore('lab:scores', 200, 280));
console.log('  -> Rank lookup is O(log N). In SQL it means counting every row above you.');

// -------------------------------------------------------------------------------------
section('7. HyperLogLog and bitmaps: counting millions in kilobytes');
for (let b = 0; b < 100; b++) {
  const ids = Array.from({ length: 1000 }, (_, i) => `visitor-${b * 1000 + i}`);
  await r.pfAdd('lab:hll', ids);
  await r.sAdd('lab:set', ids);
}
const [hllCount, setCount] = [await r.pfCount('lab:hll'), await r.sCard('lab:set')];
const [hllMem, setMem] = [await r.memoryUsage('lab:hll'), await r.memoryUsage('lab:set')];
show('exact (Set)', `${setCount.toLocaleString()} visitors in ${(setMem / 1024).toFixed(0)} KB`);
show('estimate (HyperLogLog)', `${hllCount.toLocaleString()} visitors in ${(hllMem / 1024).toFixed(0)} KB (${((hllCount / setCount - 1) * 100).toFixed(2)}% off)`);
for (const day of [0, 1, 2, 4]) await r.setBit('lab:active:ana', day, 1);
show('bitmap: days ana was active', await r.bitCount('lab:active:ana'));

// -------------------------------------------------------------------------------------
section('8. Geo: "what is near me?"');
await r.geoAdd('lab:cafes', [
  { longitude: -76.6122, latitude: 39.2904, member: 'downtown' },
  { longitude: -76.6205, latitude: 39.3463, member: 'north' },
  { longitude: -77.0369, latitude: 38.9072, member: 'washington' },
]);
show('within 10 km of the harbor', await r.geoSearch('lab:cafes', { longitude: -76.61, latitude: 39.285 }, { radius: 10, unit: 'km' }, { SORT: 'ASC' }));

// -------------------------------------------------------------------------------------
section('9. JSON: nested documents with atomic partial updates');
await r.json.set('lab:cart:7', '$', { user: 'ana', items: [{ sku: 'pen', qty: 1 }], total: 250 });
await r.json.arrAppend('lab:cart:7', '$.items', { sku: 'pad', qty: 2 });
await r.json.numIncrBy('lab:cart:7', '$.total', 900);
show('whole document', await r.json.get('lab:cart:7'));
show('just $.items[*].sku', await r.json.get('lab:cart:7', { path: '$.items[*].sku' }));

// -------------------------------------------------------------------------------------
section('10. Streams: an append-only log (see lesson 4)');
await r.xAdd('lab:events', '*', { type: 'signup', user: 'ana' });
await r.xAdd('lab:events', '*', { type: 'login', user: 'ana' });
show('XRANGE', (await r.xRange('lab:events', '-', '+')).map((e) => e.message.type));

// -------------------------------------------------------------------------------------
section('11. Inspecting keys');
for (const k of ['lab:views', 'lab:user:42', 'lab:scores', 'lab:set', 'lab:cart:7']) {
  show(`${k}: type / encoding / bytes`, `${await r.type(k)} / ${await r.objectEncoding(k)} / ${await r.memoryUsage(k)}`);
}
console.log('  -> Small hashes and sorted sets are stored as a compact "listpack", then converted when they grow.');

// Wrong type is an error, not a conversion
try { await r.lPush('lab:views', 'x'); } catch (e) { show('LPUSH on a string key', e.message); }

await clean(r);
await r.close();
console.log('\nNext: npm run lesson:caching');
