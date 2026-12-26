// 03_sessions_limits_locks.mjs: sessions, rate limiting, distributed locks, idempotency.
// Run (after `npm start`):   npm run lesson:patterns

import { randomUUID } from 'node:crypto';
import { clean, connect, section, show, sleep } from './_redis.mjs';

const r = await connect();
await clean(r);

// -------------------------------------------------------------------------------------
section('1. Sessions with sliding expiry');
const sid = randomUUID();                                    // unguessable; never a counter
await r.hSet(`lab:sess:${sid}`, { userId: '42', role: 'editor' });
await r.expire(`lab:sess:${sid}`, 2);
async function loadSession(id) {
  const s = await r.hGetAll(`lab:sess:${id}`);
  if (!Object.keys(s).length) return null;
  await r.expire(`lab:sess:${id}`, 2);                       // each request renews it
  return s;
}
await sleep(1300); show('active at 1.3 s (renewed)', await loadSession(sid));
await sleep(1300); show('active at 2.6 s (renewed again)', (await loadSession(sid)) !== null);
await sleep(2400); show('idle for 2.4 s', await loadSession(sid));
console.log('  -> Any app server can read it, and deleting the key logs the user out instantly (a JWT cannot).');

// -------------------------------------------------------------------------------------
section('2. Rate limiting: fixed window, and its boundary problem');
async function fixedWindow(user, limit, windowMs) {
  const key = `lab:rl:${user}:${Math.floor(Date.now() / windowMs)}`;
  const n = await r.incr(key);
  if (n === 1) await r.pExpire(key, windowMs);
  return n <= limit;
}
const WINDOW = 1000;
await sleep(WINDOW - (Date.now() % WINDOW) + WINDOW - 120);   // wait until just before a boundary
let ok = 0;
for (let i = 0; i < 5; i++) ok += await fixedWindow('ana', 5, WINDOW);
await sleep(160);                                             // cross into the next window
for (let i = 0; i < 5; i++) ok += await fixedWindow('ana', 5, WINDOW);
show('limit 5 per second; allowed within ~0.2 s', `${ok}   <- double the limit across the boundary`);

// -------------------------------------------------------------------------------------
section('3. Sliding window in Lua: exact, and atomic');
// Lua scripts run atomically: nothing else runs between these commands.
const SLIDING = `
  local now = redis.call('TIME'); local ms = now[1] * 1000 + math.floor(now[2] / 1000)
  local window, limit = tonumber(ARGV[1]), tonumber(ARGV[2])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ms - window)
  if redis.call('ZCARD', KEYS[1]) >= limit then return 0 end
  redis.call('ZADD', KEYS[1], ms, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 1`;
const sliding = (user, limit, window) => r.eval(SLIDING, { keys: [`lab:sw:${user}`], arguments: [String(window), String(limit), randomUUID()] });
ok = 0;
for (let i = 0; i < 5; i++) ok += await sliding('ana', 5, 1000);
await sleep(160);
for (let i = 0; i < 5; i++) ok += await sliding('ana', 5, 1000);
show('same traffic, sliding window', `${ok} allowed`);

// -------------------------------------------------------------------------------------
section('4. INCREX (8.8+): a fixed-window limiter in ONE command');
// [newValue, amountAdded]. amountAdded is 0 when the upper bound would be passed.
const increx = () => r.sendCommand(['INCREX', 'lab:increx', 'BYINT', '1', 'UBOUND', '3', 'EX', '10', 'ENX']);
for (let i = 1; i <= 4; i++) { const [n, added] = await increx(); show(`request ${i}`, `count=${n} ${added ? 'allowed' : 'REJECTED'}`); }
console.log('  -> INCR then EXPIRE as two commands has a bug: crash in between and the key never expires,');
console.log('     locking the user out forever. INCREX (or Lua) makes it one atomic step.');

// -------------------------------------------------------------------------------------
section('5. Distributed lock: the wrong way and the right way');
const lockKey = 'lab:lock:report';
const acquire = async (ttl) => {
  const token = randomUUID();
  return (await r.set(lockKey, token, { condition: 'NX', expiration: { type: 'PX', value: ttl } })) ? token : null;
};
// Wrong release: DEL without checking who owns it
const a = await acquire(200);
await sleep(300);                                              // A is slow: its lock expired
const b = await acquire(5000);
await r.del(lockKey);                                          // A finishes and deletes B's lock!
show('naive DEL by A: is B still protected?', (await r.get(lockKey)) === b);
// Right release: compare the token and delete, atomically
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;
const release = (token) => r.eval(RELEASE, { keys: [lockKey], arguments: [token] });
const a2 = await acquire(200); await sleep(300); const b2 = await acquire(5000);
show('safe release by A (0 = refused)', await release(a2));
show('is B still protected?', (await r.get(lockKey)) === b2);
show('safe release by B', await release(b2));
void a;

// -------------------------------------------------------------------------------------
section('6. Even a correct lock can be outlived: fencing tokens');
let stored = { value: 'initial', fence: 0 };
const write = (value, fence) => { if (fence < stored.fence) return 'rejected (stale token)'; stored = { value, fence }; return 'accepted'; };
const f1 = await r.incr('lab:fence');                          // client 1 takes the lock, then pauses (GC, network)
const f2 = await r.incr('lab:fence');                          // the lock expires, client 2 takes it
show('client 2 writes with token 2', write('from client 2', f2));
show('client 1 wakes up, writes with token 1', write('from client 1', f1));
console.log('  -> A lock with a TTL is a performance tool (avoid duplicate work), not a correctness guarantee.');
console.log('     When correctness matters, the RESOURCE must check the token, or use a database transaction.');

// -------------------------------------------------------------------------------------
section('7. Idempotency keys: "did I already process this payment?"');
let charges = 0;
async function charge(idemKey) {
  const first = await r.set(`lab:idem:${idemKey}`, 'processing', { condition: 'NX', expiration: { type: 'EX', value: 86400 } });
  if (!first) return `duplicate (status: ${await r.get(`lab:idem:${idemKey}`)})`;
  charges += 1; await sleep(30);
  await r.set(`lab:idem:${idemKey}`, 'done', { condition: 'XX', expiration: 'KEEPTTL' });
  return 'charged';
}
const key = randomUUID();
show('two clicks at the same time', await Promise.all([charge(key), charge(key)]));
show('a retry later', await charge(key));
show('times the card was charged', charges);
console.log('  -> Redis can lose the last second of writes (lesson 6). For real money, put a UNIQUE constraint in SQL too.');

await clean(r);
await r.close();
console.log('\nNext: npm run lesson:messaging');
