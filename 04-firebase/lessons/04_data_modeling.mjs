// 04_data_modeling.mjs: how to design data when there are no JOINs and you pay per read.
//
// In SQL you model the DATA (normalize), then write any query you like.
// In Firestore you model the QUERIES (the screens of your app), and duplicate data so that
// each screen loads with few document reads. This lesson counts the reads for each design.
//
// Run (with `npm start` running in another terminal):   npm run lesson:modeling
// It uses the Admin SDK: the subject here is modeling, so rules stay out of the way.

import { FieldValue } from 'firebase-admin/firestore';
import { admin, clearFirestore, finish, requireEmulators, section } from './_firebase.mjs';

await requireEmulators();
await clearFirestore();
const { db } = admin();

// A read counter. Firestore bills one read per document RETURNED (an empty result bills one).
let reads = 0;
const getDocs = async (q) => { const s = await q.get(); reads += Math.max(1, s.size); return s; };
const getOne = async (r) => { const s = await r.get(); reads += 1; return s; };
async function measure(label, fn) {
  reads = 0;
  const t0 = performance.now();
  await fn();
  console.log(`  ${label.padEnd(58)} ${String(reads).padStart(5)} reads  ${(performance.now() - t0).toFixed(0).padStart(5)} ms`);
  return reads;
}

// ---- seed: 8 authors, 100 posts, 300 comments on one popular post -------------------
const AUTHORS = 8; const POSTS = 100; const COMMENTS = 300;
let batch = db.batch(); let ops = 0;
const write = async (ref, data) => { batch.set(ref, data); if (++ops % 400 === 0) { await batch.commit(); batch = db.batch(); } };
for (let a = 0; a < AUTHORS; a++) await write(db.doc(`authors/a${a}`), { name: `Author ${a}`, avatar: `a${a}.png` });
for (let p = 0; p < POSTS; p++) {
  const a = p % AUTHORS;
  await write(db.doc(`normalizedPosts/p${p}`), { authorId: `a${a}`, title: `Post ${p}`, n: p });
  await write(db.doc(`denormPosts/p${p}`), { authorId: `a${a}`, author: { name: `Author ${a}`, avatar: `a${a}.png` }, title: `Post ${p}`, n: p, commentCount: p === 0 ? COMMENTS : 0 });
}
for (let c = 0; c < COMMENTS; c++) await write(db.doc(`denormPosts/p0/comments/c${c}`), { text: `comment ${c}`, n: c });
await batch.commit();

// -------------------------------------------------------------------------------------
section('1. Feed of 20 posts with author names: normalized vs denormalized');
const feed = (col) => db.collection(col).orderBy('n', 'desc').limit(20);
await measure('SQL style: 20 posts, then look up each author (N+1)', async () => {
  const posts = await getDocs(feed('normalizedPosts'));
  for (const p of posts.docs) await getOne(db.doc(`authors/${p.data().authorId}`));
});
await measure('better: posts, then distinct authors in one getAll()', async () => {
  const posts = await getDocs(feed('normalizedPosts'));
  const ids = [...new Set(posts.docs.map((p) => p.data().authorId))];
  reads += (await db.getAll(...ids.map((id) => db.doc(`authors/${id}`)))).length;
});
await measure('Firestore style: author name copied into each post', () => getDocs(feed('denormPosts')));
console.log('  -> A feed is read thousands of times per name change, so paying on write is cheaper.');

// -------------------------------------------------------------------------------------
section('2. The price of copies: an author renames themselves (fan-out update)');
let writes = 0;
await measure('find every copied post and update it', async () => {
  const copies = await getDocs(db.collection('denormPosts').where('authorId', '==', 'a3'));
  const b = db.batch();
  copies.forEach((d) => b.update(d.ref, { 'author.name': 'Author 3 (renamed)' }));
  b.update(db.doc('authors/a3'), { name: 'Author 3 (renamed)' });
  await b.commit();
  writes = copies.size + 1;
});
console.log(`  plus ${writes} writes. In real apps a Cloud Function does this fan-out in the background,`);
console.log('  and until it finishes readers see the old name (eventual consistency, by choice).');

// -------------------------------------------------------------------------------------
section('3. Showing "300 comments" on a post');
await measure('read every comment and count them in the app', () => getDocs(db.collection('denormPosts/p0/comments')));
await measure('count() aggregation (1 read per up to 1,000 index entries)', async () => {
  await db.collection('denormPosts/p0/comments').count().get(); reads += 1;
});
await measure('commentCount field already on the post document', () => getOne(db.doc('denormPosts/p0')));
console.log('  -> With 20 posts on screen the stored counter costs nothing extra: it came with the post.');

// -------------------------------------------------------------------------------------
section('4. Embed or subcollection?');
const big = { title: 'embedded', comments: [] };
let tooBig;
for (let n = 1000; !tooBig && n <= 30000; n += 1000) {
  big.comments = Array.from({ length: n }, (_, i) => ({ by: 'someone', text: `comment number ${i} with some text` }));
  try { await db.doc('demo/embedded').set(big); } catch (e) { tooBig = { n, msg: e.message.split('.')[0].slice(0, 110) }; }
}
console.log(`  embedding comments in an array fails near ${tooBig?.n.toLocaleString()} items: ${tooBig?.msg}`);
console.log(`  Embed   : small, bounded, always read together (address, tags, settings)
  Subcoll.: unbounded, paginated, or with different access rules (comments, messages)
  Top-level collection + id field: needs querying across all parents (or use a collectionGroup)`);

// -------------------------------------------------------------------------------------
section('5. Many-to-many: membership documents instead of a join table');
await db.doc('groups/g1').set({ name: 'Databases club', memberIds: ['u1', 'u2'] });
await db.doc('groups/g2').set({ name: 'Chess club', memberIds: ['u2'] });
const mine = await db.collection('groups').where('memberIds', 'array-contains', 'u1').get();
console.log("  small groups: array on the parent + array-contains ->", mine.docs.map((d) => d.data().name).join(', '));
for (const [g, u, role] of [['g1', 'u1', 'owner'], ['g1', 'u2', 'member'], ['g2', 'u2', 'owner']]) {
  await db.doc(`memberships/${g}_${u}`).set({ groupId: g, userId: u, role });
}
const ms = await db.collection('memberships').where('userId', '==', 'u2').get();
console.log('  large groups: memberships/{group_user} docs       ->', ms.docs.map((d) => `${d.data().groupId}:${d.data().role}`).join(', '));
console.log('  -> The deterministic ID (group_user) makes duplicates impossible: a UNIQUE constraint.');

// -------------------------------------------------------------------------------------
section('6. Hot documents: sharded counters');
const SHARDS = 10;
const single = db.doc('demo/singleCounter'); await single.set({ n: 0 });
const shard = (i) => db.doc(`demo/shardedCounter/shards/${i}`);
for (let i = 0; i < SHARDS; i++) await shard(i).set({ n: 0 });
const hits = 200;
const run = async (pick) => { const t = performance.now(); await Promise.all(Array.from({ length: hits }, (_, i) => pick(i).update({ n: FieldValue.increment(1) }))); return performance.now() - t; };
const t1 = await run(() => single);
const t2 = await run((i) => shard(i % SHARDS));
const total = (await db.collection('demo/shardedCounter/shards').get()).docs.reduce((s, d) => s + d.data().n, 0);
console.log(`  one document, ${hits} increments   : n=${(await single.get()).data().n}  (${t1.toFixed(0)} ms here)`);
console.log(`  ${SHARDS} shards,     ${hits} increments   : n=${total}  (${t2.toFixed(0)} ms here)  reading the total costs ${SHARDS} reads`);
console.log('  -> increment() is atomic, so both totals are right. Shards exist because in PRODUCTION one');
console.log('     document only sustains a low rate of writes. The emulator has no such limit, so these');
console.log('     timings do NOT show the benefit. This is a case the emulator cannot teach you.');

// -------------------------------------------------------------------------------------
section('7. Unique usernames without a UNIQUE constraint');
const claim = (username, uid) => db.runTransaction(async (tx) => {
  const ref = db.doc(`usernames/${username.toLowerCase()}`);
  if ((await tx.get(ref)).exists) throw new Error('taken');
  tx.create(ref, { uid });
});
for (const [name, uid] of [['Ana', 'u1'], ['ana', 'u2'], ['Ben', 'u2']]) {
  console.log(`  ${uid} claims "${name}":`, await claim(name, uid).then(() => 'ok').catch((e) => e.message));
}
console.log('  -> Document IDs are the only thing Firestore keeps unique, so make the value the ID.');

console.log('\nNext: npm run lesson:backend');
await finish();
