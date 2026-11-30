// Shared helpers: connect to the local emulators and create clients.
//
// A Firebase web config is NOT a secret. Every web app ships it, and the apiKey only
// identifies the project. Security rules (plus App Check in production) protect the data.
// What IS secret: service account keys, which the Admin SDK uses and which bypass rules.

// These must be set before the Admin SDK is used. They point it at the emulators.
process.env.GCLOUD_PROJECT = 'demo-firebase-lab';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9199';

import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword, updateProfile } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, setLogLevel } from 'firebase/firestore';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { getApps as getAdminApps, initializeApp as initAdmin } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

setLogLevel('silent');   // we print the errors we expect ourselves

export const PROJECT_ID = 'demo-firebase-lab';
export const DEMO_PASSWORD = 'local-demo-password-123';

const firebaseConfig = {
  apiKey: 'demo-not-a-real-key',
  projectId: PROJECT_ID,
  databaseURL: `http://127.0.0.1:9000?ns=${PROJECT_ID}-default-rtdb`,
  storageBucket: `${PROJECT_ID}.firebasestorage.app`,
};

const apps = [];

/** A client, as a browser or phone would have. Each name is an independent "device". */
export function makeClient(name) {
  const app = initializeApp(firebaseConfig, name);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const rtdb = getDatabase(app);
  connectDatabaseEmulator(rtdb, '127.0.0.1', 9000);
  const storage = getStorage(app);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  return { app, auth, db, rtdb, storage, functions };
}

/** A client signed in as a demo user, creating the account on first use. */
export async function signedInClient(username, deviceName = username) {
  const client = makeClient(deviceName);
  const email = `${username}@example.com`;
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(client.auth, email, DEMO_PASSWORD);
    await updateProfile(cred.user, { displayName: username });
  } catch (e) {
    if (e.code !== 'auth/email-already-in-use') throw e;
    cred = await signInWithEmailAndPassword(client.auth, email, DEMO_PASSWORD);
  }
  return { ...client, user: cred.user, uid: cred.user.uid };
}

/** The Admin SDK: trusted server access. Bypasses every security rule. */
export function admin() {
  if (!getAdminApps().length) initAdmin({ projectId: PROJECT_ID });
  return { db: getAdminFirestore(), auth: getAdminAuth() };
}

/** Exit early with a useful message if the emulators aren't up. */
export async function requireEmulators() {
  for (const [name, port] of [['Auth', 9099], ['Firestore', 8080]]) {
    try { await fetch(`http://127.0.0.1:${port}/`); } catch {
      console.error(`The ${name} emulator is not running. In another terminal run:  npm start`);
      process.exit(1);
    }
  }
}

/** Delete all Firestore data in the emulator (emulator-only endpoint). */
export async function clearFirestore() {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
}

export async function attempt(label, fn) {
  try {
    const result = await fn();
    console.log(`  ALLOWED  ${label}`);
    return result;
  } catch (e) {
    console.log(`  DENIED   ${label}  [${e.code ?? e.message}]`);
    return undefined;
  }
}

/** Poll until fn() is truthy. Used where something happens asynchronously. */
export async function waitFor(fn, { timeout = 15000, every = 150, what = 'condition' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return { value, ms: Date.now() - start };
    await sleep(every);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export const section = (title) => console.log(`\n=== ${title} ===`);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Close every client so the script can exit. */
export async function finish() {
  await Promise.all(apps.map((a) => deleteApp(a).catch(() => {})));
  process.exit(0);
}
