// 01_firestore_basics.mjs: documents, collections, writes, queries, transactions.
//
// Firestore is a NoSQL document database. There are no tables, no JOINs, and no schema:
// COLLECTIONS contain DOCUMENTS (JSON-like, max 1 MiB), and documents can have SUBCOLLECTIONS.
//
// Run (with `npm start` running in another terminal):   npm run lesson:firestore

import {
  addDoc, arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc,
  getAggregateFromServer, getDoc, getDocs, getCountFromServer, limit, or, orderBy, query,
  runTransaction, serverTimestamp, setDoc, startAfter, sum, average, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { admin, clearFirestore, finish, requireEmulators, section, signedInClient, attempt } from './_firebase.mjs';

await requireEmulators();
await clearFirestore();
const ana = await signedInClient('ana');
const { db, uid } = ana;
const newPost = (title, extra = {}) => ({
  authorId: uid, authorName: 'ana', title, tags: [], isPublic: true, likeCount: 0,
  createdAt: serverTimestamp(), ...extra,
});

// -------------------------------------------------------------------------------------
section('1. Documents and paths');
const postRef = await addDoc(collection(db, 'posts'), newPost('Hello Firestore'));   // auto ID
console.log(`  addDoc created      : ${postRef.path}`);
await setDoc(doc(db, 'posts', 'my-own-id'), newPost('I chose my ID'));                // your ID
console.log('  setDoc created      : posts/my-own-id');
await setDoc(doc(db, `users/${uid}/private/settings`), { theme: 'dark', langs: ['en'] });
console.log('  subcollection doc   : users/<uid>/private/settings');
console.log('  -> Paths alternate collection/document/collection/document. The parent document does');
console.log('     NOT have to exist, and deleting a parent does NOT delete its subcollections.');

// -------------------------------------------------------------------------------------
section('2. Reading one document');
const snap = await getDoc(postRef);
console.log(`  exists=${snap.exists()} id=${snap.id.slice(0, 6)}... title="${snap.data().title}"`);
console.log(`  createdAt           : ${snap.data().createdAt.toDate().toISOString()} (set by the server clock)`);
console.log('  -> You always read (and pay for) the WHOLE document. There is no SELECT title.');

// -------------------------------------------------------------------------------------
section('3. set vs set+merge vs update: the classic data-loss bug');
const settings = doc(db, `users/${uid}/private/settings`);
await setDoc(settings, { theme: 'light' });
console.log('  setDoc({theme})              ->', JSON.stringify((await getDoc(settings)).data()), ' <- langs is GONE (full overwrite)');
await setDoc(settings, { langs: ['en'] }, { merge: true });
console.log('  setDoc({langs}, {merge:true})->', JSON.stringify((await getDoc(settings)).data()));
await updateDoc(settings, {
  langs: arrayUnion('fr'), 'notify.email': true,     // dot path = update one nested field
});
console.log('  updateDoc(arrayUnion, dots)  ->', JSON.stringify((await getDoc(settings)).data()));
await updateDoc(settings, { langs: arrayRemove('en'), theme: deleteField() });
console.log('  updateDoc(remove, delete)    ->', JSON.stringify((await getDoc(settings)).data()));
try { await updateDoc(doc(db, `users/${uid}/private/nope`), { a: 1 }); }
catch (e) { console.log(`  updateDoc on a missing doc   -> ${e.code}`); }

// -------------------------------------------------------------------------------------
section('4. Batch: several writes, all or nothing (atomicity from lesson 01)');
const batch = writeBatch(db);
[['Go basics', ['go']], ['Rust basics', ['rust']], ['SQL joins', ['sql', 'db']],
  ['Firestore modeling', ['db', 'nosql']], ['Private draft', ['db']]].forEach(([title, tags], i) =>
  batch.set(doc(db, `posts/seed-${i}`), newPost(title, { tags, isPublic: title !== 'Private draft' })));
await batch.commit();
console.log('  5 posts written atomically');
const bad = writeBatch(db);
bad.set(doc(db, 'posts/good'), newPost('fine'));
bad.set(doc(db, 'posts/bad'), newPost('fake likes', { likeCount: 999 }));     // rules reject this
await attempt('batch with one invalid write', () => bad.commit());
console.log(`  was the valid half kept?     ${(await admin().db.doc('posts/good').get()).exists ? 'yes' : 'no, the whole batch failed'}`);

// -------------------------------------------------------------------------------------
section('5. Queries');
const posts = collection(db, 'posts');
const titles = (qs) => qs.docs.map((d) => d.data().title).join(' | ');
const pub = where('isPublic', '==', true);
console.log('  public, newest 3    :', titles(await getDocs(query(posts, pub, orderBy('createdAt', 'desc'), limit(3)))));
console.log("  tag contains 'db'   :", titles(await getDocs(query(posts, pub, where('tags', 'array-contains', 'db')))));
console.log("  tags any of [go,sql]:", titles(await getDocs(query(posts, pub, where('tags', 'array-contains-any', ['go', 'sql'])))));
console.log('  title prefix "Fire" :', titles(await getDocs(query(posts, pub, where('title', '>=', 'Fire'), where('title', '<', 'Fire')))));
console.log('  my posts            :', titles(await getDocs(query(posts, where('authorId', '==', uid)))));
console.log('  -> No LIKE %text%, no JOIN, no GROUP BY in these queries. Prefix match is the closest to LIKE.');
console.log("  -> A document missing the field you filter or sort on is silently left OUT of the results.");

// -------------------------------------------------------------------------------------
section('6. Rules are not filters (the big difference from Supabase RLS)');
await attempt('getDocs(all posts)                        ', () => getDocs(posts));
await attempt('getDocs(posts where isPublic == true)     ', () => getDocs(query(posts, pub)));
await attempt('getDocs(posts where authorId == me)       ', () => getDocs(query(posts, where('authorId', '==', uid))));
await attempt('getDocs(isPublic == true OR authorId == me)', () => getDocs(query(posts, or(pub, where('authorId', '==', uid)))));
console.log('  -> Postgres would return just the allowed rows. Firestore rejects any query that COULD');
console.log('     match a forbidden document. Your query must state the same limits as your rules.');

// -------------------------------------------------------------------------------------
section('7. Cursor pagination (there is no cheap OFFSET)');
let last; let page = 1;
while (page <= 3) {
  const q = query(posts, pub, orderBy('title'), ...(last ? [startAfter(last)] : []), limit(2));
  const res = await getDocs(q);
  if (res.empty) break;
  console.log(`  page ${page}: ${titles(res)}`);
  last = res.docs.at(-1); page += 1;
}

// -------------------------------------------------------------------------------------
section('8. Aggregations run on the server: count, sum, average');
const n = await getCountFromServer(query(posts, pub));
const agg = await getAggregateFromServer(query(posts, pub), { likes: sum('likeCount'), avg: average('likeCount') });
console.log(`  count=${n.data().count} sum(likes)=${agg.data().likes} avg(likes)=${agg.data().avg}`);
console.log('  -> Billed at one read per up to 1,000 index entries, far cheaper than fetching every doc.');

// -------------------------------------------------------------------------------------
section('9. Transactions: read, then write, retried automatically on conflict');
const { db: adb } = admin();        // the admin SDK, so rules stay out of the way here
const counter = adb.doc('demo/counter');
await counter.set({ n: 0 });
const naive = async () => { const s = await counter.get(); await counter.update({ n: s.data().n + 1 }); };
await Promise.all(Array.from({ length: 10 }, naive));
console.log(`  10 parallel read-then-update       : n = ${(await counter.get()).data().n}   <- lost updates (lesson 01, Lab 4)`);
await counter.set({ n: 0 });
let tries = 0;
await Promise.all(Array.from({ length: 5 }, () => adb.runTransaction(async (tx) => {
  tries += 1;
  const s = await tx.get(counter);
  tx.update(counter, { n: s.data().n + 1 });
}, { maxAttempts: 20 })));
console.log(`  5 parallel transactions            : n = ${(await counter.get()).data().n}   (the callback ran ${tries} times)`);
console.log('  -> The callback can run more than once. Never send email or charge a card inside it.');

// A client-side transaction, with a business rule
await setDoc(doc(db, `users/${uid}/private/wallet`), { coins: 100 });
const spend = (amount) => runTransaction(db, async (tx) => {
  const ref = doc(db, `users/${uid}/private/wallet`);
  const coins = (await tx.get(ref)).data().coins;
  if (coins < amount) throw new Error(`only ${coins} coins`);
  tx.update(ref, { coins: coins - amount });
});
await attempt('spend 70 of 100 coins', () => spend(70));
await attempt('spend 70 more       ', () => spend(70));

// -------------------------------------------------------------------------------------
section('10. Deleting a document leaves its subcollections behind');
await adb.doc('posts/seed-0/comments/c1').set({ authorId: uid, text: 'orphan me', createdAt: new Date() });
await deleteDoc(doc(db, 'posts/seed-0'));
const orphan = await adb.collectionGroup('comments').get();
console.log(`  posts/seed-0 deleted. Comments still stored under it: ${orphan.size}`);
console.log('  -> Found with a collectionGroup() query, which searches every collection with that name.');
await adb.recursiveDelete(adb.doc('posts/seed-0'));
console.log(`  after admin recursiveDelete(): ${(await adb.collectionGroup('comments').get()).size}`);

console.log('\nBrowse the data: http://127.0.0.1:4000/firestore\nNext: npm run lesson:rules');
await finish();
