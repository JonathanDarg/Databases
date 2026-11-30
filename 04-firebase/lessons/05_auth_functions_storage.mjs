// 05_auth_functions_storage.mjs: the rest of the platform.
//
//   Auth       : ID tokens, custom claims (roles), and when new claims take effect
//   Functions  : auth trigger, Firestore trigger, callable functions
//   Storage    : files guarded by rules, and download URLs that BYPASS those rules
//   Admin SDK  : trusted server access that skips every rule
//
// Run (with `npm start` running in another terminal):   npm run lesson:backend

import { createUserWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { deleteObject, getBytes, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  admin, attempt, clearFirestore, DEMO_PASSWORD, finish, makeClient, PROJECT_ID, requireEmulators,
  section, signedInClient, waitFor,
} from './_firebase.mjs';

await requireEmulators();
await clearFirestore();
const { db: adb, auth: aauth } = admin();

// -------------------------------------------------------------------------------------
section('1. Sign-up, and the auth trigger that runs AFTER it');
const newbie = makeClient('newbie');
const cred = await createUserWithEmailAndPassword(newbie.auth, `user${Date.now()}@example.com`, DEMO_PASSWORD);
const profile = doc(newbie.db, `users/${cred.user.uid}`);
console.log(`  signed up uid            : ${cred.user.uid}`);
const immediately = (await getDoc(profile)).exists();
console.log(`  profile exists right away?: ${immediately}   (the local emulator is quick; production does not guarantee it)`);
await updateProfile(cred.user, { displayName: 'newbie' });
await waitFor(async () => (await getDoc(profile)).exists(), { what: 'profile from onUserCreated', timeout: 40000 });
console.log('  profile                  :', JSON.stringify({ username: (await getDoc(profile)).data().username }));
console.log('  -> Unlike the Supabase trigger (same transaction as sign-up), this runs asynchronously, so your');
console.log('     app must handle "no profile yet". It also got the user as they were AT sign-up, so the');
console.log('     username is not "newbie": that was set afterwards by updateProfile.');

// -------------------------------------------------------------------------------------
section('2. The ID token: what rules see as request.auth');
const ana = await signedInClient('ana');
const ben = await signedInClient('ben');
const token = await ana.user.getIdTokenResult(true);
console.log(`  uid=${token.claims.user_id}  email=${token.claims.email}  provider=${token.signInProvider}`);
console.log(`  issuer=${token.claims.iss}`);
console.log(`  lifetime: ${Math.round((new Date(token.expirationTime) - new Date(token.issuedAtTime)) / 60000)} min, then the SDK refreshes it automatically`);

// -------------------------------------------------------------------------------------
section('3. Roles with custom claims (the equivalent of Supabase app_metadata)');
await aauth.setCustomUserClaims(ana.uid, null);                 // reset from any previous run
await ana.user.getIdToken(true);
await setDoc(doc(ben.db, 'posts/ben-private'), {
  authorId: ben.uid, authorName: 'ben', title: 'private', isPublic: false, likeCount: 0, createdAt: serverTimestamp(),
});
const readPrivate = () => getDoc(doc(ana.db, 'posts/ben-private'));
await attempt("ana reads ben's private post (no claim)             ", readPrivate);
await aauth.setCustomUserClaims(ana.uid, { admin: true });      // server-side only
await attempt('...after the server granted admin, same old token   ', readPrivate);
await ana.user.getIdToken(true);                                // force a refresh
await attempt('...after refreshing the token                       ', readPrivate);
console.log('  -> Claims are baked into the token. A grant, and a REVOKE, takes effect at the next refresh');
console.log('     (up to 1 hour). For instant revocation, check a Firestore document in the rules instead.');

// -------------------------------------------------------------------------------------
section('4. Callable functions: verified auth, validated input');
const call = (c, name, data) => httpsCallable(c.functions, name)(data).then((r) => r.data);
console.log('  ana.myStats()   :', JSON.stringify(await call(ana, 'myStats')));
await attempt('anonymous myStats()                  ', () => call(makeClient('anon'), 'myStats'));
await attempt('ben (not admin) setAdmin(himself)    ', () => call(ben, 'setAdmin', { uid: ben.uid, admin: true }));
await attempt('ana (admin) setAdmin with bad input  ', () => call(ana, 'setAdmin', { uid: 42 }));
await attempt('ana (admin) setAdmin(ana, false)     ', () => call(ana, 'setAdmin', { uid: ana.uid, admin: false }));
await ana.user.getIdToken(true);
const http = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/us-central1/health`);
console.log(`  plain HTTP function: ${http.status}`, JSON.stringify(await http.json()));

// -------------------------------------------------------------------------------------
section('5. Firestore trigger: a counter that clients cannot forge');
const postRef = doc(ben.db, 'posts/likeable');
await setDoc(postRef, {
  authorId: ben.uid, authorName: 'ben', title: 'like me', isPublic: true, likeCount: 0, createdAt: serverTimestamp(),
});
const likeCount = async () => (await getDoc(postRef)).data().likeCount;
for (const c of [ana, ben]) await setDoc(doc(c.db, `posts/likeable/likes/${c.uid}`), { createdAt: serverTimestamp() });
const up = await waitFor(async () => (await likeCount()) === 2, { what: 'likeCount 2', timeout: 40000 });
console.log(`  two likes  -> likeCount=${await likeCount()} after ~${up.ms} ms`);
console.log('  -> The first run after `npm start` can take several seconds: a COLD START. Run it again to compare.');
await attempt('ana likes the same post again (an update)', () => setDoc(doc(ana.db, `posts/likeable/likes/${ana.uid}`), { createdAt: serverTimestamp() }));
await deleteDoc(doc(ana.db, `posts/likeable/likes/${ana.uid}`));
await waitFor(async () => (await likeCount()) === 1, { what: 'likeCount 1', timeout: 40000 });
console.log(`  one unlike -> likeCount=${await likeCount()}`);
console.log('  -> Triggers fire at least once, maybe out of order. onLikeWritten RECOUNTS instead of adding 1,');
console.log('     so a duplicate delivery cannot corrupt the number.');

// -------------------------------------------------------------------------------------
section('6. Storage');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const path = `avatars/${ana.uid}/me.png`;
const image = { contentType: 'image/png' };
await attempt('ana uploads to her own folder        ', () => uploadBytes(ref(ana.storage, path), png, image));
await attempt("ben uploads into ana's folder        ", () => uploadBytes(ref(ben.storage, path), png, image));
await attempt('ana uploads a PDF                    ', () => uploadBytes(ref(ana.storage, `avatars/${ana.uid}/x.pdf`), png, { contentType: 'application/pdf' }));
await attempt('ana uploads 2 MB                     ', () => uploadBytes(ref(ana.storage, `avatars/${ana.uid}/big.png`), new Uint8Array(2 * 1024 * 1024), image));
await attempt('signed-out visitor reads it via SDK  ', () => getBytes(ref(makeClient('anon2').storage, path)));
const url = await getDownloadURL(ref(ana.storage, path));
const viaUrl = await fetch(url);
console.log(`  anyone with the download URL         : HTTP ${viaUrl.status}, ${(await viaUrl.arrayBuffer()).byteLength} bytes`);
console.log('  -> GOTCHA: a download URL contains a long-lived token and BYPASSES rules. It does not expire');
console.log('     like a Supabase signed URL. Treat it as a public link until you revoke the token.');
await deleteObject(ref(ana.storage, path));

// -------------------------------------------------------------------------------------
section('7. The Admin SDK bypasses every rule');
const all = await adb.collection('posts').get();
console.log(`  admin reads all posts with no filter : ${all.size} (including private ones)`);
await adb.doc('anything/i/want/here').set({ by: 'admin' });
console.log('  admin writes to a path with no rule  : ok');
console.log('  -> Service account keys give this power to whoever holds them. Never commit one; prefer');
console.log('     keyless credentials (Application Default Credentials) on servers.');

await Promise.all([signOut(ana.auth), signOut(ben.auth), signOut(newbie.auth)]);
console.log('\nDone! Look around the Emulator UI: http://127.0.0.1:4000');
await finish();
