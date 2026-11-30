// 02_security_rules.test.mjs: automated tests for the security rules.
//
// Rules are the only thing between a stranger and your data, so professionals unit-test
// them like any other code. assertSucceeds/assertFails check that the emulator ALLOWED or
// DENIED an operation. Read firestore.rules side by side with this file.
//
// Run (with `npm start` running):          npm run lesson:rules
// Or with no emulators running (CI style): npm run test:ci
//
// It uses its own project ID, so it doesn't touch the data from the other lessons.

import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, setLogLevel, updateDoc, where,
} from 'firebase/firestore';
import { ref as dbRef, get as dbGet, set as dbSet, serverTimestamp as rtdbTimestamp, enableLogging } from 'firebase/database';
import { getBytes, ref as fileRef, uploadBytes } from 'firebase/storage';

setLogLevel('silent');
enableLogging(false);
const warn = console.warn;
console.warn = (...a) => (/permission_denied|PERMISSION_DENIED/.test(a.join(' ')) ? undefined : warn(...a));

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules-test',
    firestore: { rules: read('firestore.rules'), host: '127.0.0.1', port: 8080 },
    database: { rules: read('database.rules.json'), host: '127.0.0.1', port: 9000 },
    storage: { rules: read('storage.rules'), host: '127.0.0.1', port: 9199 },
  });
});
after(() => env?.cleanup());

const post = (extra = {}) => ({
  authorId: 'ana', title: 'hi', isPublic: true, likeCount: 0, createdAt: serverTimestamp(), ...extra,
});

beforeEach(async () => {
  await env.clearFirestore();
  // Arrange test data with rules switched off
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/ana'), { username: 'ana' });
    await setDoc(doc(db, 'users/ana/private/settings'), { theme: 'dark' });
    await setDoc(doc(db, 'posts/public'), post());
    await setDoc(doc(db, 'posts/secret'), post({ isPublic: false }));
    await setDoc(doc(db, 'teams/t1'), { name: 'core' });
    await setDoc(doc(db, 'teams/t1/members/ana'), { role: 'owner' });
    await setDoc(doc(db, 'teams/t1/members/ben'), { role: 'member' });
    await setDoc(doc(db, 'teams/t1/docs/d1'), { text: 'plan' });
  });
});

// Three kinds of caller
const anon = () => env.unauthenticatedContext().firestore();
const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();

describe('profiles', () => {
  test('strangers cannot read profiles; signed-in users can', async () => {
    await assertFails(getDoc(doc(anon(), 'users/ana')));
    await assertSucceeds(getDoc(doc(as('ben'), 'users/ana')));
  });
  test('private settings are owner-only, even though the parent profile is readable', async () => {
    await assertFails(getDoc(doc(as('ben'), 'users/ana/private/settings')));
    await assertSucceeds(getDoc(doc(as('ana'), 'users/ana/private/settings')));
  });
  test('owners can change username but cannot add fields like role', async () => {
    await assertSucceeds(updateDoc(doc(as('ana'), 'users/ana'), { username: 'ana2' }));
    await assertFails(updateDoc(doc(as('ana'), 'users/ana'), { role: 'admin' }));
    await assertFails(updateDoc(doc(as('ana'), 'users/ana'), { username: 'x' }));        // too short
    await assertFails(updateDoc(doc(as('ben'), 'users/ana'), { username: 'hacked' }));
  });
});

describe('posts', () => {
  test('public posts are readable by anyone; private ones by the author or an admin', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'posts/public')));
    await assertFails(getDoc(doc(as('ben'), 'posts/secret')));
    await assertSucceeds(getDoc(doc(as('ana'), 'posts/secret')));
    await assertSucceeds(getDoc(doc(as('root', { admin: true }), 'posts/secret')));     // custom claim
  });
  test('a missing post is denied, not "not found": resource is null, so the rule errors', async () => {
    await assertFails(getDoc(doc(as('ana'), 'posts/never-created')));
  });
  test('rules are not filters: an unrestricted list is denied', async () => {
    await assertFails(getDocs(collection(anon(), 'posts')));
    await assertSucceeds(getDocs(query(collection(anon(), 'posts'), where('isPublic', '==', true))));
  });
  test('create: must be yourself, with zero likes, a server timestamp, and no extra fields', async () => {
    await assertSucceeds(setDoc(doc(as('ben'), 'posts/ok'), post({ authorId: 'ben' })));
    await assertFails(setDoc(doc(anon(), 'posts/a'), post()));
    await assertFails(setDoc(doc(as('ben'), 'posts/b'), post({ authorId: 'ana' })));
    await assertFails(setDoc(doc(as('ben'), 'posts/c'), post({ authorId: 'ben', likeCount: 99 })));
    await assertFails(setDoc(doc(as('ben'), 'posts/d'), post({ authorId: 'ben', createdAt: new Date(0) })));
    await assertFails(setDoc(doc(as('ben'), 'posts/e'), post({ authorId: 'ben', featured: true })));
    await assertFails(setDoc(doc(as('ben'), 'posts/f'), post({ authorId: 'ben', title: 'x'.repeat(201) })));
  });
  test('update: author can edit the title, but never likeCount or authorId', async () => {
    await assertSucceeds(updateDoc(doc(as('ana'), 'posts/public'), { title: 'edited' }));
    await assertFails(updateDoc(doc(as('ana'), 'posts/public'), { likeCount: 1000 }));
    await assertFails(updateDoc(doc(as('ana'), 'posts/public'), { authorId: 'ben' }));
    await assertFails(updateDoc(doc(as('ben'), 'posts/public'), { title: 'mine now' }));
  });
  test('likes: one per user, only as yourself, only on posts you can see', async () => {
    await assertSucceeds(setDoc(doc(as('ben'), 'posts/public/likes/ben'), { createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as('ben'), 'posts/public/likes/ana'), { createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as('ben'), 'posts/secret/likes/ben'), { createdAt: serverTimestamp() }));
  });
  test('comments inherit visibility from the parent post', async () => {
    const comment = { authorId: 'ben', text: 'nice', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(as('ben'), 'posts/public/comments/c1'), comment));
    await assertFails(setDoc(doc(as('ben'), 'posts/secret/comments/c1'), comment));
    await assertFails(getDocs(collection(as('ben'), 'posts/secret/comments')));
  });
});

describe('teams', () => {
  test('members read and edit; only owners delete or manage members', async () => {
    await assertSucceeds(getDoc(doc(as('ben'), 'teams/t1/docs/d1')));
    await assertFails(getDoc(doc(as('eve'), 'teams/t1/docs/d1')));
    await assertFails(deleteDoc(doc(as('ben'), 'teams/t1/docs/d1')));
    await assertSucceeds(deleteDoc(doc(as('ana'), 'teams/t1/docs/d1')));
    await assertFails(setDoc(doc(as('ben'), 'teams/t1/members/ben'), { role: 'owner' }));  // self-promotion
    await assertFails(setDoc(doc(as('eve'), 'teams/t1/members/eve'), { role: 'member' }));
  });
});

describe('default deny', () => {
  test('a collection nobody wrote rules for is closed', async () => {
    await assertFails(getDoc(doc(as('ana'), 'forgotten/doc')));
    await assertFails(setDoc(doc(as('ana'), 'forgotten/doc'), { x: 1 }));
  });
});

describe('realtime database', () => {
  const rtdb = (uid) => env.authenticatedContext(uid).database();
  test('presence: you can write only your own status, and only valid values', async () => {
    await assertSucceeds(dbSet(dbRef(rtdb('ana'), 'status/ana'), { state: 'online', lastChanged: rtdbTimestamp() }));
    await assertFails(dbSet(dbRef(rtdb('ben'), 'status/ana'), { state: 'offline', lastChanged: rtdbTimestamp() }));
    await assertFails(dbSet(dbRef(rtdb('ana'), 'status/ana'), { state: 'busy', lastChanged: rtdbTimestamp() }));
  });
  test('the root is closed', async () => {
    await assertFails(dbGet(dbRef(rtdb('ana'), '/')));
  });
});

describe('storage', () => {
  const file = (uid, path) => fileRef(env.authenticatedContext(uid).storage(), path);
  const png = { contentType: 'image/png' };
  test('only images under 1 MB, only in your own folder', async () => {
    await assertSucceeds(uploadBytes(file('ana', 'avatars/ana/a.png'), new Uint8Array(100), png));
    await assertFails(uploadBytes(file('ben', 'avatars/ana/b.png'), new Uint8Array(100), png));
    await assertFails(uploadBytes(file('ana', 'avatars/ana/a.pdf'), new Uint8Array(100), { contentType: 'application/pdf' }));
    await assertFails(uploadBytes(file('ana', 'avatars/ana/big.png'), new Uint8Array(2 * 1024 * 1024), png));
    await assertFails(getBytes(fileRef(env.unauthenticatedContext().storage(), 'avatars/ana/a.png')));
  });
});
