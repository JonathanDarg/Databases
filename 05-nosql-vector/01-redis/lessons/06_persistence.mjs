// 06_persistence.mjs: what survives a crash? (the durability lesson, for Redis)
//
// Starts four THROWAWAY Redis containers with different settings, writes to each, kills them
// with SIGKILL (no clean shutdown), restarts them, and counts what is left. Your lab server
// is not touched, and the containers are removed at the end.
//
// Run (Docker must be running):   npm run lesson:persistence

import { execFileSync } from 'node:child_process';
import { createClient } from 'redis';
import { section, show, sleep } from './_redis.mjs';

const IMAGE = 'redis:8.12';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const started = [];

async function client(name) {
  const port = docker('port', name, '6379/tcp').split('\n')[0].split(':').pop();
  for (let i = 0; i < 60; i++) {
    const c = createClient({ url: `redis://127.0.0.1:${port}`, socket: { reconnectStrategy: false } });
    c.on('error', () => {});
    try { await c.connect(); await c.ping(); return c; } catch { c.destroy?.(); await sleep(200); }
  }
  throw new Error(`${name} did not start`);
}

async function crashTest(label, args) {
  const name = `redis-persist-${started.length}-${process.pid}`;
  docker('run', '-d', '--name', name, '-p', '127.0.0.1::6379', IMAGE, 'redis-server', ...args);
  started.push(name);
  let c = await client(name);
  for (let i = 1; i <= 1000; i++) await c.set(`early:${i}`, 'v');
  await sleep(1500);                                   // long enough for the "every second" fsync
  for (let i = 1; i <= 200; i++) await c.set(`late:${i}`, 'v');
  docker('kill', '--signal', 'KILL', name);            // crash, immediately after the last write
  c.destroy?.();
  docker('start', name);
  c = await client(name);
  const count = async (p) => { let n = 0; for await (const k of c.scanIterator({ MATCH: `${p}:*`, COUNT: 1000 })) n += k.length; return n; };
  show(label, `early ${String(await count('early')).padStart(4)}/1000   last-moment ${String(await count('late')).padStart(3)}/200`);
  await c.close();
}

try {
  section('Keys surviving a SIGKILL of the Redis process');
  await crashTest('no persistence (save "", AOF off)', ['--save', '', '--appendonly', 'no']);
  await crashTest('RDB snapshots only (the default)', ['--appendonly', 'no']);
  await crashTest('AOF, fsync every second', ['--save', '', '--appendonly', 'yes', '--appendfsync', 'everysec']);
  await crashTest('AOF, fsync every write', ['--save', '', '--appendonly', 'yes', '--appendfsync', 'always']);
  console.log(`
  -> With the DEFAULT settings a crash loses everything since the last snapshot. The first snapshot
     rule needs an hour after 1 change, 5 minutes after 100, or 1 minute after 10,000.
  -> "everysec" looks perfect here because killing the PROCESS doesn't lose data already handed to
     the operating system. Losing POWER can lose about the last second. This test can't show that.
  -> "always" survives power loss too, and is much slower.`);

  section('What "always" costs');
  for (const [label, mode] of [['everysec', 'everysec'], ['always', 'always']]) {
    const name = `redis-persist-${started.length}-${process.pid}`;
    docker('run', '-d', '--name', name, '-p', '127.0.0.1::6379', IMAGE, 'redis-server', '--save', '', '--appendonly', 'yes', '--appendfsync', mode);
    started.push(name);
    const out = (await (async () => { const c = await client(name); await c.close(); return docker('exec', name, 'redis-benchmark', '-t', 'set', '-n', '20000', '-c', '1', '-q'); })())
      .split(/[\r\n]+/).filter((l) => /requests per second/.test(l)).pop();
    show(`1 client, appendfsync ${label}`, out.replace(/^SET: /, ''));
  }
} finally {
  for (const n of started) { try { docker('rm', '-f', '-v', n); } catch { /* already gone */ } }
}
console.log('\nNext: npm run lesson:search');
