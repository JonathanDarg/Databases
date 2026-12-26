// Shared helpers for the Redis lessons.
import { createClient } from 'redis';

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6380';

/** Connect, or exit with a useful message. */
export async function connect(url = REDIS_URL) {
  const client = createClient({ url, socket: { reconnectStrategy: false, connectTimeout: 3000 } });
  client.on('error', () => {});          // without an error listener, Node crashes on a lost connection
  try { await client.connect(); } catch {
    console.error(`Cannot reach Redis at ${url}. Start it first:  npm start`);
    process.exit(1);
  }
  return client;
}

/** Delete this lab's keys only (prefix "lab:"), using SCAN so it never blocks the server. */
export async function clean(client, pattern = 'lab:*') {
  for await (const keys of client.scanIterator({ MATCH: pattern, COUNT: 500 })) {
    if (keys.length) await client.unlink(keys);
  }
}

export const section = (t) => console.log(`\n=== ${t} ===`);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const show = (label, value) => console.log(`  ${label.padEnd(46)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
