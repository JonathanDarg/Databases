// Shared helpers: data, embeddings, database connections.
import { readFileSync } from 'node:fs';
import pg from 'pg';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
export const articles = load('articles.json');
export const questions = load('questions.json');
/** The text we embed: title + body, because titles carry a lot of meaning. */
export const textOf = (a) => `${a.title}. ${a.text}`;

/** Turn texts into 384-number vectors using the local embedding service. */
export async function embed(texts) {
  let res;
  try {
    res = await fetch('http://127.0.0.1:8090/embed', { method: 'POST', body: JSON.stringify({ texts }) });
  } catch {
    console.error('The embedding service is not running. Start it first:  npm start');
    process.exit(1);
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.vectors;
}

export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
export const norm = (a) => Math.sqrt(dot(a, a));
/** Cosine similarity: 1 = same direction, 0 = unrelated. */
export const cosine = (a, b) => dot(a, b) / (norm(a) * norm(b));

export async function connectPg() {
  const client = new pg.Client({ host: '127.0.0.1', port: 5434, user: 'learner', password: 'learner', database: 'vectors' });
  try { await client.connect(); } catch {
    console.error('Cannot reach pgvector on port 5434. Start it first:  npm start');
    process.exit(1);
  }
  return client;
}
/** pgvector accepts vectors as text: '[1,2,3]' */
export const toSql = (v) => `[${v.join(',')}]`;

/** Load the articles table used by several lessons (safe to run repeatedly). */
export async function loadArticles(client) {
  await client.query('CREATE EXTENSION IF NOT EXISTS vector');
  await client.query('DROP TABLE IF EXISTS feedback, articles');
  await client.query(`
    CREATE TABLE articles (
      id        text PRIMARY KEY,
      title     text NOT NULL,
      body      text NOT NULL,
      category  text NOT NULL,
      plan      text NOT NULL,
      year      int  NOT NULL,
      embedding vector(384) NOT NULL,                 -- the dimension is part of the type
      fts       tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || body)) STORED
    )`);
  const vectors = await embed(articles.map(textOf));
  for (const [i, a] of articles.entries()) {
    await client.query(
      'INSERT INTO articles (id, title, body, category, plan, year, embedding) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [a.id, a.title, a.text, a.category, a.plan, a.year, toSql(vectors[i])]);
  }
  return vectors;
}

export const section = (t) => console.log(`\n=== ${t} ===`);
export const show = (label, value) => console.log(`  ${String(label).padEnd(44)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
