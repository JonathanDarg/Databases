// 03_realtime_and_offline.mjs: live listeners, optimistic writes, offline sync, presence.
//
// This is what Firebase is best at: the SDK keeps a local cache, shows your own writes
// instantly, queues them while offline, and syncs when the network returns.
//
// Run (with `npm start` running in another terminal):   npm run lesson:realtime

import {
  collection, disableNetwork, doc, enableNetwork, getDocFromServer, onSnapshot, query,
  serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore';
import {
  get, goOffline, limitToLast, onChildAdded, onDisconnect, onValue, push, query as rtdbQuery, ref,
  serverTimestamp as rtdbTimestamp, set, orderByChild,
} from 'firebase/database';
import { clearFirestore, finish, requireEmulators, section, signedInClient, sleep, waitFor } from './_firebase.mjs';

await requireEmulators();
await clearFirestore();
const ana = await signedInClient('ana');
const ben = await signedInClient('ben');
const anaPhone = await signedInClient('ana', 'ana-phone');       // same user, second device
const post = (c, name, title, isPublic = true) => ({
  authorId: c.uid, authorName: name, title, isPublic, likeCount: 0, createdAt: serverTimestamp(),
});

// -------------------------------------------------------------------------------------
section('1. onSnapshot: a query that stays live');
const events = [];
let ready;
const firstSnapshot = new Promise((r) => { ready = r; });
const stop = onSnapshot(
  query(collection(ana.db, 'posts'), where('isPublic', '==', true)),
  (snap) => {
    snap.docChanges().forEach((ch) => events.push(`${ch.type.padEnd(8)} "${ch.doc.data().title}"`));
    ready();
  },
  (err) => console.log('  listener error:', err.code),
);
await firstSnapshot;       // the first callback delivers current state, so no gap and no separate fetch
await setDoc(doc(ben.db, 'posts/p1'), post(ben, 'ben', 'ben: public'));
await setDoc(doc(ben.db, 'posts/p2'), post(ben, 'ben', 'ben: PRIVATE', false));
await updateDoc(doc(ben.db, 'posts/p1'), { title: 'ben: public (edited)' });
await waitFor(() => events.some((e) => e.includes('edited')), { what: 'edit event' });
await updateDoc(doc(ben.db, 'posts/p1'), { isPublic: false });   // leaves ana's query
await waitFor(() => events.some((e) => e.startsWith('removed')), { what: 'removed event' });
stop();
events.forEach((e) => console.log('  ana saw:', e));
console.log('  -> "removed" means it left the QUERY RESULTS (it went private), not that it was deleted.');
console.log('  -> Always keep and call the unsubscribe function. A leaked listener keeps billing reads.');
const missing = await new Promise((resolve) => {
  onSnapshot(doc(ana.db, 'posts/does-not-exist-yet'), () => resolve('got a snapshot'), (e) => resolve(e.code));
});
console.log('  listen to a post that does not exist yet:', missing);
console.log('  -> GOTCHA: the rule reads resource.data.isPublic, but a missing document has resource == null,');
console.log('     so the rule errors and denies. A denied listener is DEAD: it never retries, and without');
console.log('     an error callback (3rd argument) it dies silently.');

// -------------------------------------------------------------------------------------
section('2. Latency compensation: your own writes appear before the server confirms them');
const timeline = [];
const t0 = performance.now();
const fast = doc(ana.db, `users/${ana.uid}/private/fast`);   // this rule only checks the path, so a missing doc is fine
const stop2 = onSnapshot(fast, { includeMetadataChanges: true }, (s) => {
  if (s.exists()) {
    const d = s.data();
    timeline.push({ ms: performance.now() - t0, pending: s.metadata.hasPendingWrites, createdAt: d.createdAt });
  }
});
await sleep(300);
const tWrite = performance.now() - t0;
await setDoc(fast, { note: 'optimistic!', createdAt: serverTimestamp() });
await waitFor(() => timeline.some((t) => !t.pending), { what: 'server confirmation' });
stop2();
timeline.forEach((t) => console.log(
  `  +${(t.ms - tWrite).toFixed(0).padStart(3)} ms  hasPendingWrites=${String(t.pending).padEnd(5)}  createdAt=${t.createdAt ? 'server time' : 'null (not assigned yet!)'}`));
console.log('  -> GOTCHA: serverTimestamp() is null in the first local snapshot. UI code that calls');
console.log('     createdAt.toDate() crashes there. Use data({ serverTimestamps: "estimate" }).');

// -------------------------------------------------------------------------------------
section('3. Offline: writes queue locally and sync later');
await disableNetwork(ana.db);
let acked = false;
const offlinePath = `users/${ana.uid}/private/offline`;
const pendingWrite = setDoc(doc(ana.db, offlinePath), { title: 'written on a plane' }).then(() => { acked = true; });
let localTitle;
const stop3 = onSnapshot(doc(ana.db, offlinePath), (s) => { localTitle = s.data()?.title; });
await sleep(700);
console.log(`  offline, ana's own cache   : "${localTitle}"`);
console.log(`  has the setDoc promise resolved? ${acked}`);
const serverView = (await getDocFromServer(doc(anaPhone.db, offlinePath))).exists();
console.log(`  ana's phone, from server   : ${serverView ? 'sees it' : 'not there yet'}`);
await enableNetwork(ana.db);
await pendingWrite;
const synced = (await getDocFromServer(doc(anaPhone.db, offlinePath))).data().title;
console.log(`  back online, phone sees    : "${synced}"`);
stop3();
console.log('  -> GOTCHA: "await setDoc()" waits for the SERVER. Offline it never resolves, so don\'t');
console.log('     block your UI on it. (Persisting across restarts needs persistentLocalCache in browsers;');
console.log('     Android and iOS persist by default. Here the cache is in memory.)');

// -------------------------------------------------------------------------------------
section('4. Conflicts: last write wins, unless you use a transaction');
await setDoc(doc(ana.db, 'posts/conflict'), post(ana, 'ana', 'original'));
await disableNetwork(anaPhone.db);
const phoneWrite = updateDoc(doc(anaPhone.db, 'posts/conflict'), { title: 'edited on phone (offline, older)' });
await updateDoc(doc(ana.db, 'posts/conflict'), { title: 'edited on laptop (newer)' });
await enableNetwork(anaPhone.db);
await phoneWrite;
console.log(`  final title: "${(await getDocFromServer(doc(ana.db, 'posts/conflict'))).data().title}"`);
console.log('  -> "Last" means last to REACH the server. The older offline edit silently won.');
console.log('     Transactions detect this, but they need a connection (they fail offline).');

// -------------------------------------------------------------------------------------
section('5. Realtime Database: the other Firebase database (one big JSON tree)');
const room = `rooms/lobby-${Date.now()}/messages`;
const got = [];
onChildAdded(rtdbQuery(ref(ana.rtdb, room), orderByChild('sentAt'), limitToLast(10)), (s) => got.push(s.val().text));
for (const text of ['hi', 'anyone here?', 'lesson 5!']) {
  await push(ref(ben.rtdb, room), { uid: ben.uid, text, sentAt: rtdbTimestamp() });
}
await waitFor(() => got.length === 3, { what: 'chat messages' });
console.log('  ana received messages:', JSON.stringify(got));
const forged = await push(ref(ben.rtdb, room), { uid: ana.uid, text: 'forged', sentAt: rtdbTimestamp() })
  .then(() => 'allowed?!').catch((e) => e.code ?? e.message);
console.log('  ben sends AS ana     :', forged);
console.log('  -> Keys from push() sort by time, so the list is ordered without a timestamp index.');

// -------------------------------------------------------------------------------------
section('6. Presence: the feature Firestore does not have (onDisconnect)');
const statusRef = ref(ben.rtdb, `status/${ben.uid}`);
let seen = [];
onValue(ref(ana.rtdb, `status/${ben.uid}/state`), (s) => seen.push(s.val()));
// Registered on the SERVER first, so it fires even if ben's app crashes or loses signal
await onDisconnect(statusRef).set({ state: 'offline', lastChanged: rtdbTimestamp() });
await set(statusRef, { state: 'online', lastChanged: rtdbTimestamp() });
await waitFor(() => seen.includes('online'), { what: 'online' });
goOffline(ben.rtdb);                   // simulate ben's connection dropping
await waitFor(() => seen.at(-1) === 'offline', { what: 'offline' });
seen = seen.filter((v, i) => v && v !== seen[i - 1]);
console.log('  ana watched ben go   :', seen.slice(-2).join(' -> '), ' (ben ran no code to say goodbye)');

// -------------------------------------------------------------------------------------
section('7. Rules cascade in the Realtime Database (opposite of Firestore)');
console.log('  status/.read is allowed for signed-in users, so EVERY child below it is readable too:');
console.log('  read status/<someone>   :', await get(ref(ana.rtdb, `status/${ben.uid}`)).then(() => 'allowed').catch(() => 'denied'));
console.log('  read the root "/"       :', await get(ref(ana.rtdb, '/')).then(() => 'allowed').catch(() => 'denied'));
console.log('  -> Granting access high in the tree cannot be taken back lower down.');

console.log('\nNext: npm run lesson:modeling');
await finish();
