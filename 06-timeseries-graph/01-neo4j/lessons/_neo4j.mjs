// Shared helpers for the Neo4j lessons.
import neo4j from 'neo4j-driver';

export { neo4j };

export async function connect(config = {}) {
  const driver = neo4j.driver('bolt://127.0.0.1:7687', neo4j.auth.basic('neo4j', 'learner-password'), config);
  try { await driver.verifyConnectivity(); } catch {
    console.error('Cannot reach Neo4j on port 7687. Start it first:  npm start');
    process.exit(1);
  }
  return driver;
}

/** Run one query and return plain objects. */
export async function run(driver, query, params = {}) {
  const { records } = await driver.executeQuery(query, params, { database: 'neo4j' });
  return records.map((r) => r.toObject());
}

/** Empty the database in batches (one huge transaction would use too much memory). */
export async function wipe(driver) {
  const session = driver.session({ database: 'neo4j' });
  try {
    await session.run('MATCH (n) CALL (n) { DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS');
    for (const { name } of await run(driver, 'SHOW CONSTRAINTS YIELD name')) await run(driver, `DROP CONSTRAINT \`${name}\``);
    for (const { name } of await run(driver, "SHOW INDEXES YIELD name, type WHERE type <> 'LOOKUP' RETURN name")) await run(driver, `DROP INDEX \`${name}\``);
  } finally { await session.close(); }
}

/**
 * After a bulk load: refresh index statistics and forget cached query plans. Statistics update in
 * the background, so until then the planner may use plans made when the index was still empty.
 */
export async function settle(driver) {
  await run(driver, 'CALL db.awaitIndexes()');
  for (const { name } of await run(driver, "SHOW INDEXES YIELD name, type WHERE type = 'RANGE' RETURN name")) await run(driver, 'CALL db.resampleIndex($name)', { name });
  await new Promise((r) => setTimeout(r, 2500));      // resampling runs in the background
  await run(driver, 'CALL db.clearQueryCaches()');
}

/** Total "db hits" (units of storage work) and the operators used, from PROFILE. */
export async function profile(driver, query, params = {}) {
  const session = driver.session({ database: 'neo4j' });
  try {
    const { summary } = await session.run(`PROFILE ${query}`, params);
    let hits = 0; const ops = [];
    (function walk(p) { hits += Number(p.dbHits ?? 0); ops.push(p.operatorType.split('@')[0]); (p.children ?? []).forEach(walk); })(summary.profile);
    return { hits, ops: ops.reverse() };
  } finally { await session.close(); }
}

export const section = (t) => console.log(`\n=== ${t} ===`);
export const show = (label, value) => console.log(`  ${String(label).padEnd(50)} ${typeof value === 'string' ? value : JSON.stringify(value, (_, v) => (neo4j.isInt(v) ? v.toNumber() : v))}`);
export const time = async (fn) => { const t = performance.now(); const value = await fn(); return { ms: performance.now() - t, value }; };
