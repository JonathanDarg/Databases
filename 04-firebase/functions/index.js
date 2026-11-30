// Cloud Functions: trusted server code that runs in response to events or calls.
// The Admin SDK used here BYPASSES security rules, so these functions are the gate.
//
// Locally: served by the Functions emulator (hot reload).   Deploy: firebase deploy --only functions

import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { logger, setGlobalOptions } from 'firebase-functions/v2';
import * as functionsV1 from 'firebase-functions/v1';

initializeApp();
const db = getFirestore();

// A cap on instances is a cap on the bill if traffic (or a bug) goes wild.
setGlobalOptions({ region: 'us-central1', maxInstances: 5 });

// AUTH TRIGGER (1st gen API). Same job as the handle_new_user trigger in the Supabase
// lesson, with one difference: it runs AFTER sign-up, asynchronously. The profile does
// not exist yet when sign-up returns to the client.
export const onUserCreated = functionsV1.auth.user().onCreate(async (user) => {
  await db.doc(`users/${user.uid}`).set({
    username: user.displayName ?? user.email?.split('@')[0] ?? 'anonymous',
    createdAt: FieldValue.serverTimestamp(),
  }, { merge: true });               // merge makes a retry harmless
});

// FIRESTORE TRIGGER: keep posts.likeCount in sync with the likes subcollection.
// Events are delivered AT LEAST ONCE and possibly out of order. increment(1) would double
// count on a redelivery. Recounting is idempotent: running it twice gives the same answer.
export const onLikeWritten = onDocumentWritten('posts/{postId}/likes/{uid}', async (event) => {
  const postRef = db.doc(`posts/${event.params.postId}`);
  await db.runTransaction(async (tx) => {
    const post = await tx.get(postRef);
    if (!post.exists) return;        // the post was deleted in the meantime
    const agg = await tx.get(postRef.collection('likes').count());
    tx.update(postRef, { likeCount: agg.data().count });
  });
  logger.info('recounted likes', { postId: event.params.postId });
});

// CALLABLE: the SDK sends the user's ID token and Firebase verifies it before this runs.
export const myStats = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const posts = await db.collection('posts').where('authorId', '==', request.auth.uid).count().get();
  return {
    uid: request.auth.uid,
    email: request.auth.token.email ?? null,
    isAdmin: request.auth.token.admin === true,
    posts: posts.data().count,
  };
});

// CALLABLE with authorization AND input validation. Never trust request.data.
export const setAdmin = onCall(async (request) => {
  if (request.auth?.token.admin !== true) throw new HttpsError('permission-denied', 'Admins only.');
  const { uid, admin } = request.data ?? {};
  if (typeof uid !== 'string' || typeof admin !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Expected { uid: string, admin: boolean }.');
  }
  await getAuth().setCustomUserClaims(uid, { admin });
  return { ok: true };
});

// PLAIN HTTP: webhooks and health checks. Nothing is verified for you here.
export const health = onRequest((req, res) => {
  res.json({ ok: true, method: req.method });
});
