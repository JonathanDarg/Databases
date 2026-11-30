# 04 · Firebase: Google's NoSQL Backend-as-a-Service

> **Goal:** understand what Firebase is, how Firestore differs from every SQL database in this
> repo, and how to model, secure, test, pay for, and ship a Firebase backend like a professional.
> Everything runs **locally in the Firebase emulators**: no account, no cost.

**Quick start** (from this folder; needs Node 22 and Java 21+):

```bash
npm install
npm start                      # terminal 1: starts the emulators (first run downloads them)
npm run lesson:firestore       # terminal 2
```
Then open the **Emulator UI** at <http://127.0.0.1:4000>. Stop the emulators with `Ctrl+C`. Data is
thrown away on exit unless you start with `npm run start:keep`.

## Contents

1. [What Firebase is](#1-what-firebase-is)
2. [When to use it, and when not to](#2-when-to-use-it-and-when-not-to)
3. [How it works](#3-how-it-works)
4. [Setup and how to call it](#4-setup-and-how-to-call-it)
5. [The Firestore data model](#5-the-firestore-data-model)
6. [Reading and writing](#6-reading-and-writing)
7. [Queries and indexes](#7-queries-and-indexes)
8. [Data modeling: think in screens, not tables](#8-data-modeling-think-in-screens-not-tables)
9. [Security rules](#9-security-rules)
10. [Realtime and offline](#10-realtime-and-offline)
11. [Firestore or Realtime Database?](#11-firestore-or-realtime-database)
12. [Auth](#12-auth) · [Cloud Functions](#13-cloud-functions) · [Storage](#14-cloud-storage)
15. [Cost: the thing that surprises people](#15-cost)
16. [The emulators, testing, and deployment](#16-the-emulators-testing-and-deployment)
17. [Production checklist](#17-production-checklist)
18. [Limits](#18-limits)
19. [Firebase vs Supabase vs SQL](#19-firebase-vs-supabase-vs-sql)
20. [Gotchas cheat sheet](#20-gotchas-cheat-sheet)
21. [Lessons](#21-lessons) · [Exercises](#22-exercises) · [Further reading](#23-further-reading)

---

## 1. What Firebase is

Firebase is Google's app platform. Like Supabase, it lets a web or mobile app talk **directly to
the database**, with no API server of your own, and puts the security rules next to the data.

| Product | What it does | Supabase equivalent (topic 03) |
| :--- | :--- | :--- |
| **Cloud Firestore** | NoSQL document database with live queries and offline sync | Postgres + Data API + Realtime |
| **Realtime Database** | The original database: one JSON tree, very low latency, presence | Realtime broadcast/presence |
| **Authentication** | Email, Google, Apple, phone, anonymous sign-in, and more | Auth |
| **Security Rules** | A language that allows or denies each client request | Row Level Security |
| **Cloud Functions** | Server code run by events or calls | Edge Functions + triggers |
| **Cloud Storage** | Files, guarded by rules | Storage |
| **Hosting / App Hosting** | Static sites / full-stack web apps | n/a |
| **App Check** | Verifies that requests come from your genuine app | n/a |
| Cloud Messaging, Crashlytics, Analytics, Remote Config | Push, crash reports, analytics, feature flags | n/a |

Firebase also has a relational option built on PostgreSQL, announced as Data Connect and
[being renamed SQL Connect](https://firebase.blog/posts/2026/04/Cloud-Next-2026-announcements).
This folder covers the NoSQL side, which is what people usually mean by "Firebase".

---

## 2. When to use it, and when not to

| Good fit | Why |
| :--- | :--- |
| Mobile apps, especially with poor connectivity | Offline cache and sync are built in and excellent |
| Chat, collaboration, live dashboards | Every query can be a live listener |
| Small teams and fast prototypes | No servers, and scaling is automatic |
| Apps using other Google services | Push, analytics, and crash reporting are integrated |

| Poor fit | Why | Use instead |
| :--- | :--- | :--- |
| Many-to-many data, reporting, ad-hoc queries | No joins in standard queries; you must plan queries ahead | PostgreSQL, Supabase |
| Analytics and aggregation over lots of data | You pay per document read | BigQuery (Firestore can export to it) |
| Strict relational integrity | No foreign keys, no unique constraints, no schema | PostgreSQL |
| Full-text search | Not in Standard edition queries | A search service, or Postgres full-text search |
| Must self-host or avoid lock-in | Proprietary and Google-hosted only | Supabase, plain Postgres |

---

## 3. How it works

```
 browser / phone                                              your servers
 Firebase SDK + local cache                                   Admin SDK (service account)
   │  ID token (signed JWT)                                     │
   ▼                                                            ▼
 ┌──────────────────────────── Google Cloud ────────────────────────────┐
 │  Security Rules ── checks every client request      (bypassed) ◀─────┤
 │       ▼                                                              │
 │  Firestore / Realtime Database / Storage ── events ──▶ Cloud Functions│
 └───────────────────────────────────────────────────────────────────────┘
```

- **The client SDK is a sync engine**, not a thin HTTP wrapper. It keeps a local cache, shows your
  writes immediately, queues them while offline, and holds a stream open for live queries.
- **Every query uses an index.** Cost and speed depend on the size of the **result**, not the size of
  the collection. A query for 20 documents costs the same over a thousand documents or a billion.
  That's why it scales, and also why arbitrary queries aren't allowed.
- **Firestore is strongly consistent** and supports ACID transactions (topic 01).
- **Two kinds of access.** Client SDKs are untrusted and go through rules. The Admin SDK is trusted
  and skips them, like Supabase's secret key.

### Is the API key secret?

**No.** The web config (`apiKey`, `projectId`, ...) ships in every app and only identifies the
project. Rules and App Check protect data. What **is** secret is a **service account key**: it gives
full access. Never commit one, and prefer keyless credentials on servers.

---

## 4. Setup and how to call it

| Need | Command or code |
| :--- | :--- |
| CLI | `npm i -D firebase-tools`, then `npx firebase ...` |
| New project folder | `npx firebase init` |
| Local emulators | `npx firebase emulators:start` |
| Log in / choose project | `npx firebase login`, `npx firebase use <project-id>` |

**This folder's versions.** It uses the JS SDK **12** and rules-unit-testing **5**, because version 13 of the
SDK's Firestore package and version 6 of the testing library require **Node 24.12+**. Upgrade them
together if you move to Node 24.

```js
// CLIENT: browser, React Native, ... (modular API: import only what you use)
import { initializeApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator, doc, getDoc } from 'firebase/firestore';
const db = getFirestore(initializeApp({ apiKey: '...', projectId: '...' }));
connectFirestoreEmulator(db, '127.0.0.1', 8080);          // local development only
const snap = await getDoc(doc(db, 'posts/abc'));
```
```js
// SERVER: Admin SDK, bypasses security rules
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
initializeApp();                                          // uses the environment's credentials
const snap = await getFirestore().doc('posts/abc').get();
```

Client SDKs exist for **Web, Android, iOS, Flutter, Unity, and C++**. Admin SDKs exist for **Node, Python,
Java, Go, and C#**. Anything else can use the REST API.

**Demo projects.** Project IDs starting with `demo-` (this folder uses `demo-firebase-lab`) tell the
emulators not to contact any real service, so you can't touch production by accident.

---

## 5. The Firestore data model

```
posts (collection)
 └─ abc123 (document, max 1 MiB)
     ├─ title: "Hello"            string
     ├─ tags: ["db", "nosql"]     array
     ├─ author: { name: "Ana" }   map (nested object)
     ├─ createdAt: ...            timestamp
     └─ comments (subcollection)
         └─ c1 (document) { text: "Nice!" }
```

| SQL | Firestore | The catch |
| :--- | :--- | :--- |
| Table | Collection | Created by writing the first document |
| Row | Document | No schema: two documents can have different fields |
| Column | Field | You always read the **whole document** |
| Primary key | Document ID | The **only** thing guaranteed unique |
| Foreign key | An ID stored in a field | Not enforced |
| JOIN | Second read, or copied data | See section 8 |
| `CHECK`, `NOT NULL` | Security rules | Not applied to the Admin SDK |
| `ON DELETE CASCADE` | Nothing | Deleting a document **keeps its subcollections** |

---

## 6. Reading and writing

| Operation | Code | Notes |
| :--- | :--- | :--- |
| Create, automatic ID | `addDoc(collection(db,'posts'), {...})` | Random IDs spread load evenly |
| Create or **replace** | `setDoc(ref, {...})` | **Erases fields you leave out** |
| Merge | `setDoc(ref, {...}, { merge: true })` | Creates if missing |
| Change some fields | `updateDoc(ref, { 'a.b': 1 })` | Fails if the document is missing; dots reach nested fields |
| Field operations | `increment(1)`, `arrayUnion(x)`, `arrayRemove(x)`, `serverTimestamp()`, `deleteField()` | Applied atomically on the server |
| Batch | `writeBatch(db)` | Writes only, all or nothing |
| Transaction | `runTransaction(db, async tx => ...)` | Reads first, then writes; **retries automatically** |
| Delete | `deleteDoc(ref)` | Subcollections remain; use admin `recursiveDelete()` |

**A transaction callback may run several times.** In lesson 1, five parallel transactions ran
the callback more than five times. Keep emails, charges, and other side effects out of it.

---

## 7. Queries and indexes

```js
query(collection(db, 'posts'),
  where('isPublic', '==', true), where('tags', 'array-contains', 'db'),
  orderBy('createdAt', 'desc'), startAfter(lastDoc), limit(20))
```

| You can | You can't (Standard edition queries) |
| :--- | :--- |
| `== != < <= > >=`, `in`, `not-in`, `array-contains`, `array-contains-any` | JOIN, GROUP BY, subqueries |
| `and()` / `or()`, up to 30 disjunctions | `LIKE '%text%'` or full-text search |
| Range filters on several fields (up to 10) | Cheap OFFSET: use cursors (`startAfter`) |
| `count()`, `sum()`, `average()` | Choose columns (client SDKs) |
| Collection **group** queries (every `comments` collection) | Find documents **missing** a field |

- **Single-field indexes** are automatic. **Composite indexes** are declared in
  [firestore.indexes.json](firestore.indexes.json). In production a query without its index fails
  with an error that links to create it.
- **The emulator doesn't enforce composite indexes**, so a query that works locally can fail in
  production. Test against a real project before launch.
- A document **missing** the field you filter or sort by is left out of the results.
- Indexing a **steadily increasing field** (a timestamp) limits that collection to about
  [500 writes/second](https://firebase.google.com/docs/firestore/best-practices). Exempt the field from
  indexing if you never query it.

**Enterprise edition** has a newer engine with
[pipeline operations](https://docs.cloud.google.com/firestore/docs/release-notes) that lift many of these limits,
including joins through subqueries. Parts are still in preview, so check the current status.
Everything in this folder is Standard edition.

---

## 8. Data modeling: think in screens, not tables

SQL: model the data, then write any query. Firestore: **list the screens, then shape documents so
each screen needs few reads.** Lesson 4 measured these:

| Screen | Design | Document reads |
| :--- | :--- | ---: |
| Feed of 20 posts with author names | Look up each author (N+1) | 40 |
| | Fetch distinct authors once | 28 |
| | **Author name copied into each post** | **20** |
| "300 comments" label | Read them all and count | 300 |
| | `count()` aggregation | 1 |
| | **`commentCount` stored on the post** | **0 extra** |

| Pattern | Use when |
| :--- | :--- |
| **Embed** (map/array in the document) | Small, bounded, always read together |
| **Subcollection** | Unbounded, paginated, or needs different access rules |
| **Top-level collection + id field** | You query across all parents |
| **Denormalize** (copy fields) | Read often, changed rarely. A Cloud Function updates the copies. |
| **Deterministic ID** (`group_user`, `usernames/ana`) | You need uniqueness |
| **Membership documents** | Many-to-many |
| **Sharded counter** | One document would receive many concurrent writes |
| **Private subdocument** | Some fields are private: rules can't hide single fields |

The price of copies is **fan-out**: renaming one author took 14 writes in lesson 4, and readers see
the old name until it finishes. That's the normal trade.

---

## 9. Security rules

Rules decide whether each **client** request is allowed. See [firestore.rules](firestore.rules).

```
match /posts/{postId} {
  allow read:   if resource.data.isPublic == true || request.auth.uid == resource.data.authorId;
  allow create: if request.auth != null && request.resource.data.authorId == request.auth.uid;
}
```

| Name | Meaning |
| :--- | :--- |
| `request.auth` | The verified user (`null` if signed out); `.uid`, `.token.<claim>` |
| `resource.data` | The document as it is **now** (`resource` is null if it doesn't exist) |
| `request.resource.data` | The document as it **would be** after the write |
| `request.time` | Server time. Compare with `serverTimestamp()` fields. |
| `get(path)` / `exists(path)` | Look at another document. Billed as reads; 10 per request (20 for multi-document operations). |
| `read` = `get` + `list` | `write` = `create` + `update` + `delete` |

### The five rules about rules

1. **Default deny.** No matching `allow` means no access.
2. **Allows are ORed.** One broad rule (`match /{document=**}`) defeats all the careful ones.
3. **Rules are not filters.** A query that *could* return a forbidden document is **rejected entirely**.
   Postgres RLS would quietly return only the allowed rows.
4. **They don't cascade** in Firestore: a subcollection needs its own rule. In the **Realtime Database
   they do cascade**, and can't be narrowed lower down.
5. **They're also your schema.** Validate types, sizes, and allowed keys (`keys().hasOnly`), and
   protect fields on update (`diff().affectedKeys().hasOnly`).

> **Never ship `allow read, write: if true`**, or "test mode" rules with an expiry date. Anyone can read
> your config from your app and talk to the database directly.

### Test them

[lessons/02_security_rules.test.mjs](lessons/02_security_rules.test.mjs) has 15 tests using
`@firebase/rules-unit-testing`. Run `npm run lesson:rules`, or `npm run test:ci`, which starts the
emulators itself. Then break a rule on purpose and check that a test fails.

---

## 10. Realtime and offline

```js
const stop = onSnapshot(query(...),
  (snap) => snap.docChanges().forEach((c) => console.log(c.type, c.doc.data())),
  (error) => console.error(error.code));   // always pass this
stop();                                     // always call this
```

- The first callback delivers the current state, so there is **no gap** to miss (compare lesson 3 of
  Supabase, where early changes were lost).
- **Latency compensation:** your own write appears at once (`hasPendingWrites: true`), then again
  when confirmed. `serverTimestamp()` fields are **null** the first time.
- **Offline:** writes queue and sync later. `await setDoc()` doesn't resolve until the **server** answers.
  Android and iOS persist the cache; on the web enable `persistentLocalCache`.
- **Conflicts: last write to arrive wins.** An old offline edit can overwrite a newer one (lesson 3 shows
  it). Transactions prevent that, but fail offline.
- A listener that is denied **stops for good**. Without an error callback it fails silently.

---

## 11. Firestore or Realtime Database?

| | Cloud Firestore | Realtime Database |
| :--- | :--- | :--- |
| Shape | Collections of documents | One JSON tree |
| Queries | Compound, indexed | One sort or filter at a time |
| Reading a node | Shallow: subcollections not included | Deep: everything below it |
| Billing | Mainly per **document** read/write/delete | **Bandwidth and storage** |
| Presence (`onDisconnect`) | No | **Yes** |
| Offline | Android, iOS, web | Android, iOS |
| Rules | Don't cascade | Cascade |
| Scaling | Automatic | About 200K connections per database, then shard |

**Use Firestore by default.** Add the Realtime Database for presence, cursors, or tiny values that
change many times a second, where per-operation billing would hurt. Many apps use both.

---

## 12. Auth

- Sign-in: email/password, email link, phone, anonymous, Google, Apple, GitHub, Microsoft, and more.
- The result is an **ID token**: a signed JWT that lasts **1 hour** and refreshes automatically.
- Verify tokens on your own servers with `getAuth().verifyIdToken(token)`.
- **Custom claims** (`setCustomUserClaims(uid, { admin: true })`) hold roles. Only the server can set
  them, and they take effect at the **next token refresh**. Lesson 5 shows a fresh grant being ignored
  until then, and the same applies to **revoking**. For instant revocation, check a Firestore document
  in the rules.
- Users aren't in Firestore. Keep a `users/{uid}` profile, created by a function. Unlike the Supabase
  trigger it runs **asynchronously**, so your app must handle "no profile yet".

---

## 13. Cloud Functions

[functions/index.js](functions/index.js) has one of each kind:

| Kind | Example here | Notes |
| :--- | :--- | :--- |
| Auth trigger | `onUserCreated` | 1st-gen API |
| Firestore trigger | `onLikeWritten` | Runs **at least once**, order not guaranteed |
| Callable | `myStats`, `setAdmin` | User token verified for you; validate `request.data` yourself |
| HTTP | `health` | Nothing verified for you |

- **Make triggers idempotent.** `onLikeWritten` recounts rather than adding 1, so a duplicate
  event can't corrupt the number.
- **Beware loops:** a function that writes to the document that triggers it runs forever, and bills you.
- **Cold starts are real:** the first like in lesson 5 took about 7 s, later ones about 0.2 s.
- Set **`maxInstances`**. It's also a limit on your bill.
- Secrets: `firebase functions:secrets:set NAME`, never in code.
- Deploying requires the **Blaze** plan.

---

## 14. Cloud Storage

- Rules match file paths and can check size and content type ([storage.rules](storage.rules)).
- **A download URL bypasses the rules.** `getDownloadURL()` contains a long-lived token, so anyone with the
  link can fetch the file until the token is revoked. Don't use it for sensitive files; serve those
  through `getBytes()` or short-lived signed URLs from the Admin SDK.
- Requires the **Blaze** plan ([since February 3, 2026](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) for existing projects too).

---

## 15. Cost

*Checked November 2026. Confirm at [firebase.google.com/pricing](https://firebase.google.com/pricing).*

| | Spark (free) | Blaze (pay as you go) |
| :--- | :--- | :--- |
| Firestore reads / writes / deletes | 50K / 20K / 20K **per day** | Same free amount, then billed |
| Firestore storage | 1 GiB | 1 GiB free, then billed |
| Realtime Database | 1 GB stored, 10 GB/month down, 100 connections | 200K connections per database |
| Cloud Functions, Cloud Storage | **Not available** | Free quota, then billed |

Going over a Spark quota shuts that product off for a while, and Blaze has **no automatic ceiling**.

**What creates surprise bills**
- Listeners on large collections, or listeners never unsubscribed
- Queries with no `limit()`, and reading documents just to count them
- `get()`/`exists()` in rules (each is a billed read)
- Functions that trigger themselves
- Public read rules plus a bot

**Defenses:** set **budget alerts** (they notify you; they don't stop spending by themselves), `maxInstances`,
App Check, `limit()` on every query, aggregations, and a look at the usage dashboard after every launch.

---

## 16. The emulators, testing, and deployment

| Emulator | Port | | Emulator | Port |
| :--- | :-: | --- | :--- | :-: |
| UI | 4000 | | Firestore | 8080 |
| Auth | 9099 | | Realtime Database | 9000 |
| Functions | 5001 | | Storage | 9199 |

**What the emulators don't show you**
- Composite indexes aren't enforced.
- Not all production limits are enforced (write rates, for example; see lesson 4, section 6).
- Transaction locking isn't identical.
- No quotas, billing, or App Check enforcement, and no real network latency.

```bash
npx firebase deploy --only firestore:rules,firestore:indexes
npx firebase deploy --only functions          # run `npm install` inside functions/ first
npx firebase deploy --only hosting
```

**Professional workflow:** separate projects for dev, staging, and production (`firebase use`); rules,
indexes, and functions in git; `npm run test:ci` on every pull request; deploy from CI, not from a
laptop. **Deploy new indexes before the code that needs them**, since building them takes time.

**Schema changes:** there's no `ALTER TABLE`. Old documents keep their old shape, so store a `schemaVersion`,
make code tolerate both shapes, and backfill with an Admin SDK script.

**Backups:** scheduled backups and point-in-time recovery exist for Firestore. Turn them on, and test a
restore.

---

## 17. Production checklist

- [ ] No `if true` rules and no leftover test-mode rules; rules tests run in CI
- [ ] Every create and update validates keys, types, and sizes, and protects server-owned fields
- [ ] **App Check** enforced
- [ ] Roles in custom claims or server-only documents, never in a user-editable one
- [ ] No service account keys in git or client code
- [ ] All listeners have error handlers and are unsubscribed; all queries have limits
- [ ] Composite indexes deployed and tested on a real project
- [ ] Triggers are idempotent, can't loop, and have `maxInstances`
- [ ] Budget alerts on; billing dashboard checked
- [ ] Backups on, and a restore tested
- [ ] Separate dev / staging / production projects
- [ ] Auth: authorized domains set, email enumeration protection on, unused providers off

---

## 18. Limits

Firestore Standard edition ([quotas](https://firebase.google.com/docs/firestore/quotas)):

| Limit | Value |
| :--- | :--- |
| Document size | 1 MiB |
| Subcollection depth | 100 |
| Index entries per document | 40,000 |
| Request size | 10 MiB |
| Transaction time | 270 s (60 s idle) |
| Disjunctions per query | 30 |
| `not-in` values | 10 |
| Fields with range filters | 10 |
| Composite indexes | 200 without billing, 1,000 with |
| Rule lookups | 10 per request, 20 for multi-document operations |
| New collection ramp-up | 500 ops/s, then +50% every 5 minutes |
| Writes to a single document | No fixed number, but sustained high rates cause contention |

---

## 19. Firebase vs Supabase vs SQL

| | Firebase (Firestore) | Supabase | Plain PostgreSQL |
| :--- | :--- | :--- | :--- |
| Data model | Documents, no schema | Relational | Relational |
| Joins / ad-hoc SQL | No (Standard) | Yes | Yes |
| Integrity | In rules and code | Constraints, foreign keys | Constraints, foreign keys |
| Forbidden rows | Query **rejected** | Rows **hidden** | Up to your API |
| Offline sync | **Excellent, built in** | Bring your own | n/a |
| Live queries | Built in, any query | Table changes, broadcast | Build it |
| Pricing driver | Operations | Compute and storage | Server |
| Scaling | Automatic | Resize, replicas | You |
| Portability | Low | High (it's Postgres) | High |
| Choose it for | Offline-first mobile, live collaboration | Relational apps that want a BaaS | Full control |

---

## 20. Gotchas cheat sheet

| Gotcha | Fix |
| :--- | :--- |
| `setDoc` wiped other fields | `{ merge: true }` or `updateDoc` |
| List query denied though documents are readable | Rules aren't filters: add the matching `where` |
| Reading a missing document gives `permission-denied` | The rule used `resource.data` and `resource` is null |
| Listener silently stopped | Denied listeners don't retry. Pass an error callback. |
| `createdAt` is null in the UI | Pending `serverTimestamp()`: use `{ serverTimestamps: 'estimate' }` |
| `await setDoc()` hangs | You're offline: don't block the UI on it |
| Offline edit overwrote newer data | Last write to arrive wins |
| Deleted a document, its comments remain | `recursiveDelete()` |
| Works locally, "query requires an index" in production | The emulator doesn't enforce composite indexes |
| Document missing from results | It lacks the field you filter or sort by |
| New admin claim ignored | Refresh: `getIdToken(true)` |
| Counter drifts | Trigger ran twice: make it idempotent |
| Function runs forever | It writes to its own trigger path |
| "Private" file opened by a stranger | Download URLs bypass rules |
| Hid a field in rules but users see it | Rules are per document: move it to another one |
| Emulator data disappeared | `npm run start:keep` |
| "Port taken" when starting | An earlier run was killed instead of stopped with `Ctrl+C`, leaving Java processes. Find the process with `netstat -ano` and end it. |
| `npm audit` lists problems | They come from the SDK's and CLI's own dependencies. Don't run `npm audit fix --force`: it downgrades Firebase by several major versions. Update the packages normally instead. |

---

## 21. Lessons

Start the emulators with `npm start`, then run these **in order** in a second terminal. Lessons 1, 3, 4, and 5
clear Firestore when they start, so each is repeatable.

| # | Lesson | What you'll see | Run |
| :-: | :--- | :--- | :--- |
| 0 | [firestore.rules](firestore.rules), [functions/index.js](functions/index.js) | **Read these first** | |
| 1 | [01_firestore_basics.mjs](lessons/01_firestore_basics.mjs) | Documents, the overwrite bug, batches, queries, "rules are not filters", lost updates vs transactions, orphaned subcollections | `npm run lesson:firestore` |
| 2 | [02_security_rules.test.mjs](lessons/02_security_rules.test.mjs) | 15 automated tests of the rules | `npm run lesson:rules` |
| 3 | [03_realtime_and_offline.mjs](lessons/03_realtime_and_offline.mjs) | Live listeners, instant local writes, offline sync, a conflict, presence | `npm run lesson:realtime` |
| 4 | [04_data_modeling.mjs](lessons/04_data_modeling.mjs) | Counting the reads of each design, the 1 MiB wall, uniqueness, sharding | `npm run lesson:modeling` |
| 5 | [05_auth_functions_storage.mjs](lessons/05_auth_functions_storage.mjs) | Tokens, claims that lag, triggers, cold starts, the download URL leak | `npm run lesson:backend` |

---

## 22. Exercises

1. Let users **edit their own comments**: only `text`, only the author. Write the rule and two tests.
2. Show a user's **feed of posts from people they follow**. Design it two ways and compare the cost.
3. A teammate adds `match /{document=**} { allow read: if request.auth != null; }` "to fix a bug". What breaks?
4. Limit users to **one post per minute** using only rules.
5. Your bill jumped from 50K to 5M reads a day after a release. How do you investigate?
6. Make `setAdmin` **take effect immediately**, including when access is removed.
7. Model a **shopping cart and order** so the price can't be changed by the client.
8. Firebase, Supabase, or SQLite? (a) offline field-inspection app, (b) inventory with complex
   reports, (c) a multiplayer whiteboard, (d) a single-user desktop notes app.

<details>
<summary><b>Answers</b></summary>

1. ```
   allow update: if isUser(resource.data.authorId)
                 && changedOnly(['text'])
                 && request.resource.data.text is string
                 && request.resource.data.text.size() <= 1000;
   ```
   Tests: the author succeeds; another user fails; the author changing `authorId` fails.
2. **Fan-out on read:** `where('authorId', 'in', followed)`, limited to 30 values, so chunk and merge.
   Cheap writes, expensive reads. **Fan-out on write:** a function copies each new post into
   `users/{uid}/feed`. One cheap query to read, but N writes per post. Large accounts usually mix both.
3. Rules are ORed, so it overrides everything: private posts, `users/*/private/*`, and team documents
   become readable by anyone signed in, and with anonymous sign-in that's everyone.
4. Keep `users/{uid}/private/limits { lastPostAt }` and require it to be updated in the same batch:
   use `getAfter()` to check that `lastPostAt == request.time`, and `get()` to check that the old value is
   more than `duration.value(1, 'm')` ago. The limits document needs a stricter rule than the rest
   of `private`, or the user could reset it.
5. Usage tab for reads per day; find the release diff; look for new listeners without `limit()`, listeners
   recreated on every render, missing unsubscribes, counting by reading, `get()` in rules, and traffic from
   bots (is App Check enforced?).
6. Store roles in `roles/{uid}` (server-write only) and check `get(/databases/$(database)/documents/roles/$(request.auth.uid)).data.admin == true`
   in the rules. It costs one read per request. Or keep the claim and also call `revokeRefreshTokens`,
   which still leaves existing tokens valid until they expire unless the server checks for revocation.
7. The client writes only `{ productId, qty }` to its cart. A callable function reads prices with the
   Admin SDK, checks stock in a transaction, and creates the order. Rules give clients no write access to
   `orders`.
8. (a) Firebase: offline sync. (b) Supabase or Postgres: joins and reports. (c) Firebase, with the Realtime
   Database for cursors and presence. (d) SQLite: no server needed.
</details>

---

## 23. Further reading

- [Firestore docs](https://firebase.google.com/docs/firestore) · [Best practices](https://firebase.google.com/docs/firestore/best-practices) · [Quotas](https://firebase.google.com/docs/firestore/quotas) · [Multi-field range queries](https://firebase.google.com/docs/firestore/query-data/multiple-range-fields)
- [Security rules](https://firebase.google.com/docs/rules) · [Unit tests](https://firebase.google.com/docs/rules/unit-tests) · [App Check](https://firebase.google.com/docs/app-check)
- [Emulator Suite](https://firebase.google.com/docs/emulator-suite) and [its Firestore differences](https://firebase.google.com/docs/emulator-suite/connect_firestore)
- [Firestore vs Realtime Database](https://firebase.google.com/docs/database/rtdb-vs-firestore) · [Cloud Functions](https://firebase.google.com/docs/functions) · [Pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)

**Next topic:** vector search → `05-nosql-vector/`
