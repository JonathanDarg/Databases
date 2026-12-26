// 05_atomicity_and_speed.mjs: transactions, Lua, pipelining, and commands that freeze the server.
//
// Redis runs commands one at a time on a single main thread. That makes every command atomic
// for free, and it makes one slow command block EVERY client.
// Run (after `npm start`):   npm run lesson:atomicity

import { clean, connect, section, show } from './_redis.mjs';

const r = await connect();
await clean(r);
const time = async (fn) => { const t = performance.now(); await fn(); return performance.now() - t; };

// -------------------------------------------------------------------------------------
section('1. Read-modify-write is a race; a single command is not');
await r.set('lab:n', '0');
const naive = async () => { const v = Number(await r.get('lab:n')); await r.set('lab:n', String(v + 1)); };
await Promise.all(Array.from({ length: 50 }, naive));
show('50 x (GET, +1, SET)', `${await r.get('lab:n')}   <- lost updates`);
await r.set('lab:n', '0');
await Promise.all(Array.from({ length: 50 }, () => r.incr('lab:n')));
show('50 x INCR', await r.get('lab:n'));

// -------------------------------------------------------------------------------------
section('2. MULTI/EXEC: isolated, but there is NO rollback');
await r.set('lab:x', 'text'); await r.set('lab:y', '1');
try {
  await r.multi().incr('lab:y').incr('lab:x').incr('lab:y').exec();   // lab:x is not a number
} catch (e) { show('EXEC reported', e.message.slice(0, 60)); }
show('lab:y after the "failed" transaction', `${await r.get('lab:y')}   <- both INCRs were kept`);
console.log('  -> Compare with lesson 01: Postgres would have undone everything. Redis promises that the');
console.log('     commands run together with nothing in between, not that they all succeed.');

// -------------------------------------------------------------------------------------
section('3. WATCH: optimistic locking (check-and-set)');
await r.set('lab:stock', '1');
async function buy(name) {
  const c = await connect();                          // WATCH state belongs to a connection
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      await c.watch('lab:stock');
      const stock = Number(await c.get('lab:stock'));
      if (stock < 1) { await c.unwatch(); return `${name}: sold out (attempt ${attempt})`; }
      try {
        await c.multi().decr('lab:stock').exec();     // aborts if lab:stock changed since WATCH
        return `${name}: bought it (attempt ${attempt})`;
      } catch (e) { if (e.constructor.name !== 'WatchError') throw e; }
    }
    return `${name}: gave up`;
  } finally { await c.close(); }
}
show('two buyers, one item', await Promise.all([buy('ana'), buy('ben')]));
show('stock', await r.get('lab:stock'));

// -------------------------------------------------------------------------------------
section('4. Lua: logic that runs atomically on the server');
await r.set('lab:acct:a', '100'); await r.set('lab:acct:b', '0');
const TRANSFER = `
  local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
  local amt = tonumber(ARGV[1])
  if bal < amt then return redis.error_reply('INSUFFICIENT balance=' .. bal) end
  redis.call('DECRBY', KEYS[1], amt); redis.call('INCRBY', KEYS[2], amt)
  return bal - amt`;
const transfer = (amt) => r.eval(TRANSFER, { keys: ['lab:acct:a', 'lab:acct:b'], arguments: [String(amt)] });
show('transfer 70: new balance', await transfer(70));
show('transfer 70 again', await transfer(70).catch((e) => e.message));
console.log('  -> Check BEFORE writing: a script that fails halfway is not rolled back either. Pass keys in');
console.log('     KEYS, never build them inside the script (Redis Cluster needs to know them).');

// -------------------------------------------------------------------------------------
section('5. Round trips cost more than commands: pipelining');
const N = 5000;
const seq = await time(async () => { for (let i = 0; i < N; i++) await r.set(`lab:p:${i}`, 'v'); });
const pipe = await time(async () => { await Promise.all(Array.from({ length: N }, (_, i) => r.set(`lab:p:${i}`, 'v'))); });
const mset = await time(async () => { await r.mSet(Object.fromEntries(Array.from({ length: N }, (_, i) => [`lab:p:${i}`, 'v']))); });
for (const [label, t] of [['await each one', seq], ['pipelined (send all, then wait)', pipe], ['one MSET', mset]]) {
  show(label, `${t.toFixed(0).padStart(5)} ms   ${Math.round(N / t * 1000).toLocaleString()} ops/s   ${(seq / t).toFixed(0)}x`);
}
console.log('  -> node-redis pipelines automatically when you do not await between calls.');

// -------------------------------------------------------------------------------------
section('6. One slow command blocks everyone');
const BIG = 300_000;
for (let i = 0; i < BIG; i += 10_000) {
  await r.mSet(Object.fromEntries(Array.from({ length: 10_000 }, (_, j) => [`lab:big:${i + j}`, 'v'])));
}
// Time spent INSIDE the server, from its own statistics. Nobody else is served meanwhile.
const stat = async (cmd) => {
  const line = (await r.info('commandstats')).split('\n').find((l) => l.startsWith(`cmdstat_${cmd}:`)) ?? 'calls=0,usec=0';
  return { calls: Number(/calls=(\d+)/.exec(line)[1]), usec: Number(/usec=(\d+)/.exec(line)[1]) };
};
async function serverTime(cmd, fn) {
  const before = await stat(cmd); await fn(); const after = await stat(cmd);
  return { calls: after.calls - before.calls, usec: after.usec - before.usec };
}
const keys = await serverTime('keys', () => r.keys('lab:big:*'));
const scan = await serverTime('scan', async () => { for await (const _ of r.scanIterator({ MATCH: 'lab:big:*', COUNT: 1000 })) { /* work */ } });
show(`KEYS over ${BIG.toLocaleString()} keys: everyone waits`, `${(keys.usec / 1000).toFixed(1)} ms in one go`);
show('SCAN, the same work in small steps', `${(scan.usec / scan.calls / 1000).toFixed(2)} ms per step, ${scan.calls} steps`);
const del = async (cmd) => {
  await r.sAdd('lab:huge', Array.from({ length: 200_000 }, (_, i) => `m${i}`));
  return (await serverTime(cmd, () => r.sendCommand([cmd.toUpperCase(), 'lab:huge']))).usec / 1000;
};
show('DEL a set with 200,000 members', `${(await del('del')).toFixed(2)} ms`);
show('UNLINK the same set', `${(await del('unlink')).toFixed(2)} ms (memory is freed in the background)`);
console.log('  -> Never in production: KEYS, FLUSHALL, SMEMBERS/HGETALL on huge keys. Use SCAN, UNLINK, HSCAN.');

// -------------------------------------------------------------------------------------
section('7. Finding slow commands');
const slow = await r.sendCommand(['SLOWLOG', 'GET', '3']);
slow.forEach((e) => show(`SLOWLOG ${e[2]} microseconds`, e[3].slice(0, 2).join(' ').slice(0, 50)));
if (!slow.length) show('SLOWLOG', 'empty (nothing above slowlog-log-slower-than)');

await clean(r);
await r.close();
console.log('\nNext: npm run lesson:persistence');
