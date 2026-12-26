// 04_messaging.mjs: pub/sub, list queues, and streams. Which ones lose messages?
// Run (after `npm start`):   npm run lesson:messaging

import { clean, connect, section, show, sleep } from './_redis.mjs';

const r = await connect();
await clean(r);

// -------------------------------------------------------------------------------------
section('1. Pub/Sub: fire and forget');
const sub = await connect();                        // a subscriber needs its OWN connection
const heard = [];
show('publish with nobody listening (receivers)', await r.publish('lab:chat', 'lost forever'));
await sub.subscribe('lab:chat', (m) => heard.push(m));
show('publish with one subscriber (receivers)', await r.publish('lab:chat', 'hello'));
await sleep(50);
await sub.unsubscribe('lab:chat');
await r.publish('lab:chat', 'sent while disconnected');
await sleep(50);
show('what the subscriber got', heard);
console.log('  -> No storage, no replay. Fine for "refresh your screen", wrong for orders or emails.');

// -------------------------------------------------------------------------------------
section('2. A list as a job queue: what if the worker crashes?');
await r.rPush('lab:jobs', ['job1', 'job2', 'job3']);
const job = await r.lPop('lab:jobs');               // worker takes it, then crashes
show('naive LPOP, worker crashed holding', job);
show('jobs left (job1 is gone for good)', await r.lRange('lab:jobs', 0, -1));
const safe = await r.lMove('lab:jobs', 'lab:processing', 'LEFT', 'RIGHT');
show('LMOVE keeps a copy in "processing"', `${safe}; processing=${JSON.stringify(await r.lRange('lab:processing', 0, -1))}`);
await r.lRem('lab:processing', 1, safe);            // acknowledge
show('after acknowledging', await r.lRange('lab:processing', 0, -1));

// -------------------------------------------------------------------------------------
section('3. Streams: a log with consumer groups (like a small Kafka)');
const S = 'lab:orders'; const G = 'emailers';
for (let i = 1; i <= 6; i++) await r.xAdd(S, '*', { order: String(i) });
await r.xGroupCreate(S, G, '0');
const read = async (consumer, count = 10) => {
  const res = await r.xReadGroup(G, consumer, [{ key: S, id: '>' }], { COUNT: count });
  return res ? res[0].messages : [];
};
const w1 = await read('worker-1', 3);
const w2 = await read('worker-2', 3);
show('worker-1 got orders', w1.map((m) => m.message.order));
show('worker-2 got orders (no overlap)', w2.map((m) => m.message.order));
for (const m of w1) await r.xAck(S, G, m.id);
show('worker-1 acked; worker-2 crashes. Pending:', (await r.xPending(S, G)).pending);

await sleep(120);
const claimed = await r.xAutoClaim(S, G, 'worker-3', 100, '0-0');   // idle for more than 100 ms
show("worker-3 takes over the crashed worker's", claimed.messages.map((m) => m.message.order));
const detail = await r.xPendingRange(S, G, '-', '+', 10);
show('delivery count for each (2 = retried)', detail.map((d) => d.deliveriesCounter));
for (const m of claimed.messages) await r.xAck(S, G, m.id);
show('pending after acks', (await r.xPending(S, G)).pending);

// -------------------------------------------------------------------------------------
section('4. At-least-once delivery means handlers must be idempotent');
let emails = 0;
async function sendEmail(order) {
  if (!(await r.set(`lab:emailed:${order}`, '1', { condition: 'NX', expiration: { type: 'EX', value: 3600 } }))) return;
  emails += 1;
}
for (const order of ['4', '5', '6', '4', '5', '6']) await sendEmail(order);   // redelivered once each
show('6 deliveries of 3 orders, emails sent', emails);

// -------------------------------------------------------------------------------------
section('5. Streams keep history: replay, a second group, and trimming');
await r.xGroupCreate(S, 'analytics', '0');          // a new group starts from the beginning
const replay = await r.xReadGroup('analytics', 'a1', [{ key: S, id: '>' }], { COUNT: 100 });
show('a new group replays all orders', replay[0].messages.length);
show('length before trimming', await r.xLen(S));
await r.xTrim(S, 'MAXLEN', 2);
show('after XTRIM MAXLEN 2', await r.xLen(S));
console.log('  -> Acking does NOT delete. Without XTRIM or XADD ... MAXLEN a stream grows until memory is full.');

// -------------------------------------------------------------------------------------
section('6. Blocking reads: workers that wait without polling');
const worker = await connect();
const t = performance.now();
const waiting = worker.blPop('lab:alerts', 5);
setTimeout(() => r.rPush('lab:alerts', 'disk full'), 300);
const alert = await waiting;
show('BLPOP woke up with', `${alert.element} after ${(performance.now() - t).toFixed(0)} ms`);

await clean(r);
await Promise.all([r.close(), sub.close(), worker.close()]);
console.log('\nNext: npm run lesson:atomicity');
