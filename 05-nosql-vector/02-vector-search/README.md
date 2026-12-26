# 05.2 · Vector Search: pgvector, Chroma, and Pinecone

> **Goal:** understand embeddings and nearest-neighbour search, know how the three databases in this
> repo's roadmap differ, and be able to **measure** whether a search is any good.

**Quick start** (from this folder, with Docker running):

```bash
npm install
npm start                     # pgvector :5434, Chroma :8001, local embedding service :8090
npm run lesson:embeddings
```
The first start builds the embedding service and downloads a 90 MB model **into Docker**. Everything runs
locally with no API keys, except Pinecone, which is cloud-only (section 7). Stop with `npm stop`.

## Contents

1. [What vector search is](#1-what-vector-search-is) · 2. [When to use it](#2-when-to-use-it-and-when-not-to) · 3. [How it works](#3-how-it-works)
4. [Exact vs approximate](#4-exact-vs-approximate-search) · 5. [pgvector](#5-pgvector) · 6. [Chroma](#6-chroma) · 7. [Pinecone](#7-pinecone)
8. [Choosing between them](#8-choosing-between-them) · 9. [RAG done properly](#9-rag-done-properly) · 10. [Production checklist](#10-production-checklist)
11. [Gotchas](#11-gotchas) · 12. [Lessons](#12-lessons) · 13. [Exercises](#13-exercises) · 14. [Further reading](#14-further-reading)

---

## 1. What vector search is

An **embedding model** turns text (or images, audio, code) into a list of numbers, so that things with similar **meaning**
land close together. A **vector database** stores those lists and finds the nearest ones quickly.

`"I want a refund"` finds *Getting your money back* with no words in common. A `LIKE` query or a full-text index can't.

```
 documents ─▶ chunk ─▶ embed ─▶ store vectors + text + metadata
 question  ───────────▶ embed ─▶ nearest neighbours ─▶ results (or a prompt for a language model)
```

---

## 2. When to use it, and when not to

| Good fit | Poor fit (use instead) |
| :--- | :--- |
| Searching by meaning | Exact ids, codes, names (B-tree or full-text) |
| Giving an AI model relevant context (RAG) | Counting, sums, reports (SQL) |
| "More like this", recommendations | Questions needing logic or relationships (SQL, graph) |
| Deduplication, clustering, image search | Small data where keyword search already works |

---

## 3. How it works

| Idea | Meaning |
| :--- | :--- |
| **Dimension** | Length of the list (384 here). Fixed by the model. |
| **Cosine** | Compares direction. The usual choice for text. |
| **Dot product** | Same ranking as cosine when vectors have length 1 |
| **L2** | Straight-line distance. Chroma's default. |
| **Similarity vs distance** | Similarity: bigger is better. **Distance: smaller is better.** |

**What embeddings get wrong** (measured in lesson 1):

| Pair | Similarity |
| :--- | ---: |
| I love this app / I hate this app | 0.80 |
| was approved / was **not** approved | 0.95 |
| Error LP-4042 / Error LP-4043 | 0.96 |
| Alice paid Bob / Bob paid Alice | 0.99 |

Also: nearest-neighbour search **always returns something**, even for "best pizza in Naples". You need a cut-off.

**Chunking:** a vector is an average of its text, and models truncate long input (256 tokens here). Split documents into
focused passages of a few hundred tokens with some overlap, and keep titles with them.

---

## 4. Exact vs approximate search

**Recall@10** is how many of the true 10 nearest you got. From lesson 3 (30,000 vectors, 128 dimensions, this machine):

| Method | ms/query | Recall@10 |
| :--- | ---: | ---: |
| Exact scan | 13.4 | 100% |
| HNSW `ef_search` 10 / **40 (default)** / 100 | 2.2 / 3.3 / 4.1 | 78% / **98%** / 100% |
| IVFFlat `probes` **1 (default)** / 5 / 20 | 1.4 / 2.0 / 3.9 | **26%** / 65% / 95% |

| | HNSW | IVFFlat |
| :--- | :--- | :--- |
| Structure | Layered graph | Clusters |
| Build | Slower, more memory | Fast, but needs data first |
| Speed/recall | Better | Lower |
| Use it | By default | Huge, mostly static data |

- **Start with exact search.** For thousands of rows (or after a selective `WHERE`) it's fast and perfect.
- The figures depend on your data. **Measure recall on your own vectors.**

### The filtering trap

With a vector index, `WHERE` runs **after** the approximate scan. A filter matching 1% of rows returned **0.4 of 10 rows**, with
no error. Fixes: `hnsw.iterative_scan`, a B-tree on the filter plus exact sort (best when selective), partial indexes, or
partitions.

---

## 5. pgvector

A PostgreSQL extension. Your vectors live next to your data.

```sql
CREATE EXTENSION vector;
CREATE TABLE docs (id bigint PRIMARY KEY, body text, embedding vector(384));
CREATE INDEX ON docs USING hnsw (embedding vector_cosine_ops);
SELECT id FROM docs ORDER BY embedding <=> '[...]' LIMIT 10;
```

| Operator | Distance | Index class |
| :--- | :--- | :--- |
| `<=>` | Cosine | `vector_cosine_ops` |
| `<->` | L2 | `vector_l2_ops` |
| `<#>` | Negative inner product | `vector_ip_ops` |
| `<+>` | L1 | `vector_l1_ops` |
| `<~>` | Hamming (bit) | `bit_hamming_ops` |

| Type | Bytes per dimension | Indexable up to |
| :--- | :--- | ---: |
| `vector` | 4 | 2,000 dimensions |
| `halfvec` | 2 | 4,000 |
| `bit` | 1/8 | 64,000 |

- The index is used only for `ORDER BY column <op> value LIMIT n` **with the matching operator**. Check with `EXPLAIN`.
- `hnsw.ef_search` also caps the rows returned.
- Build HNSW with enough `maintenance_work_mem` (and Docker `shm_size`).
- JOINs, transactions, `WHERE`, row-level security, and backups all just work. Supabase (topic 03) includes it.

---

## 6. Chroma

An open-source embedding database with a very small API. Great for prototypes and small to medium apps.

```js
const chroma = new ChromaClient({ host: '127.0.0.1', port: 8001 });
const col = await chroma.createCollection({ name: 'docs', embeddingFunction, configuration: { hnsw: { space: 'cosine' } } });
await col.add({ ids, documents, metadatas });
await col.query({ queryTexts: ['refund'], nResults: 3, where: { plan: 'pro' } });
```

- It can embed for you: pass an embedding function (here our local model) and send plain text.
- **Default distance is squared L2.** Set `space: 'cosine'` at creation; it can't be changed later.
- **`add` ignores existing ids and `update` ignores missing ones, silently.** Use `upsert`.
- The server has no authentication in this setup. Keep it on a private network (here: loopback only).
- In this image the data is stored in `/data`, mounted as a volume.

---

## 7. Pinecone

A managed, cloud-only service. You pay for storage, reads, and writes instead of running servers.

- **Pinecone Local reached [end of life](https://docs.pinecone.io/release-notes/2026) on 7 October 2026.** Pinecone recommends a separate project for tests.
- So lesson 5 has two modes. **PREVIEW** prints the requests the SDK would send and stores nothing. **REAL** needs a free key:
  ```powershell
  $env:PINECONE_API_KEY = '...'; npm run lesson:pinecone
  ```
- **SDK 9 changed a lot** (API version 2026-07): `pc.indexes.create({ schema, deployment })` replaces the older
  `createIndex({ dimension, metric, spec })`. Most tutorials show the old form.
- **Eventually consistent:** new records aren't searchable at once.
- **Namespaces** separate tenants; a query searches one.
- Starter plan at the time of writing: 5 indexes, 2 GB, AWS us-east-1 only, and requests blocked past the monthly quota. Check
  [pricing](https://www.pinecone.io/pricing/).

> The Pinecone lesson has **not been run against the real service** here, because that needs an account. Its requests were
> checked against the SDK only.

---

## 8. Choosing between them

| | pgvector | Chroma | Pinecone |
| :--- | :--- | :--- | :--- |
| Type | Postgres extension | Dedicated, open source | Managed service |
| Runs | Anywhere Postgres does | Locally, Docker, or Chroma Cloud | Cloud only |
| Joins and transactions | **Yes** | No | No |
| Filtering | SQL, mind the trap | Metadata + text contains | Metadata, during search |
| Consistency | ACID | Single node | Eventual |
| Operations | You (or your Postgres host) | You | **None** |
| Offline development | Yes | Yes | No |
| Choose it when | You already use Postgres | Prototype, notebook, small app | Very large scale, no ops team |

**Default advice:** if you have Postgres, start with pgvector. Move only when you've measured a limit. Redis (05.1), Neo4j (06.1),
and SQLite (`sqlite-vec`) can also store vectors next to existing data.

---

## 9. RAG done properly

1. **Chunk** by structure (headings, paragraphs), and keep the source and title.
2. **Retrieve.** Vector search for meaning, keyword search for exact terms.
3. **Combine** with Reciprocal Rank Fusion if it helps. In lesson 6 it did **not**: MRR was 0.85 hybrid, **0.89 vector**, 0.82 keyword.
   Keyword search was best on codes such as `ENEX`, and missed paraphrases entirely. Measure yours.
4. **Filter by permission in the query**, never in the prompt.
5. **Refuse** below a similarity threshold.
6. **Prompt** with the sources, ask for citations, and allow "I don't know".
7. **Evaluate** retrieval (hit@k, MRR) separately from answers.

**Security:** retrieved text is untrusted. A document can contain instructions (prompt injection), so don't let model output
trigger actions unchecked.

---

## 10. Production checklist

- [ ] Model name and version stored with the vectors; changing model means **re-embedding everything**
- [ ] A labelled question set, scored on every change
- [ ] Recall measured against exact search after tuning
- [ ] Filters tested for too few rows
- [ ] Tenant isolation enforced on the server
- [ ] Deletes and edits reach the vector store (and a job to reconcile)
- [ ] Personal data: embeddings can leak their source text, so protect them like the original
- [ ] Memory budgeted: an HNSW index wants to fit in RAM
- [ ] Minimum-similarity rule and an "I don't know" path

---

## 11. Gotchas

| Gotcha | Fix |
| :--- | :--- |
| Results look random | Query and documents embedded with different models |
| Scores look backwards | Distance vs similarity |
| Index ignored | Operator doesn't match, no `LIMIT`, or sorting by `1 - distance` |
| Fewer rows than `LIMIT` | Filter after ANN scan, or `ef_search` too small |
| IVFFlat recall terrible | Built on an empty table, or `probes = 1` |
| Codes and names not found | Add keyword search |
| Irrelevant answers to odd questions | Add a threshold |
| `chroma.add` didn't update | `upsert` |
| Threshold stopped working | Different distance metric or model |
| Pinecone test flaky | Eventual consistency |
| HNSW build fails in Docker | Raise `shm_size` |

---

## 12. Lessons

| # | Lesson | What you'll see | Run |
| :-: | :--- | :--- | :--- |
| 1 | [01_embeddings.mjs](lessons/01_embeddings.mjs) | Meaning as numbers, and where it fails | `npm run lesson:embeddings` |
| 2 | [02_pgvector.mjs](lessons/02_pgvector.mjs) | Vectors with SQL, joins, transactions | `npm run lesson:pgvector` |
| 3 | [03_indexes_and_recall.mjs](lessons/03_indexes_and_recall.mjs) | Speed vs recall, the filtering trap | `npm run lesson:indexes` |
| 4 | [04_chroma.mjs](lessons/04_chroma.mjs) | Collections, filters, silent no-ops | `npm run lesson:chroma` |
| 5 | [05_pinecone.mjs](lessons/05_pinecone.mjs) | The managed API (preview, or real with a key) | `npm run lesson:pinecone` |
| 6 | [06_hybrid_and_rag.mjs](lessons/06_hybrid_and_rag.mjs) | Keyword vs vector vs hybrid, scored; a RAG prompt | `npm run lesson:rag` |

---

## 13. Exercises

1. Add 5 questions of your own to [data/questions.json](data/questions.json) and rerun lesson 6. Does the ranking of methods change?
2. Change lesson 6 so a result needs at least 0.2 similarity. How do hit@3 and the pizza question change?
3. You have 400 tenants with about 2,000 vectors each. Which index design in pgvector, and why?
4. Your company switches embedding model. Write the migration plan with no downtime.
5. Choose: (a) 5,000 help articles in an existing Postgres app, (b) a weekend prototype, (c) 2 billion image vectors, (d) finding a customer by account number.

<details>
<summary><b>Answers</b></summary>

1. Open-ended. The point is that conclusions from 14 questions are fragile.
2. Irrelevant questions return nothing, which is right. Short or vague questions may lose a correct answer too, so plot
   similarity for right and wrong results before choosing the number.
3. Exact search per tenant: a B-tree on `tenant_id` narrows to 2,000 rows, which sorts in a few milliseconds with perfect recall.
   An HNSW index over everything would suffer from the filtering trap.
4. Add a second column (`embedding_v2`), write both on new data, backfill in batches, build its index, compare on the labelled set,
   switch reads behind a flag, then drop the old column. Never mix models in one column.
5. (a) pgvector. (b) Chroma. (c) Pinecone or another distributed system. (d) None: an ordinary index.
</details>

---

## 14. Further reading

[pgvector](https://github.com/pgvector/pgvector) · [Chroma docs](https://docs.trychroma.com/docs/overview/getting-started) and [collection configuration](https://docs.trychroma.com/docs/collections/configure) · [Pinecone quickstart](https://docs.pinecone.io/guides/get-started/quickstart), [2026 release notes](https://docs.pinecone.io/release-notes/2026) · [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2)

**Next lab:** [../../06-timeseries-graph/01-neo4j](../../06-timeseries-graph/01-neo4j/)
