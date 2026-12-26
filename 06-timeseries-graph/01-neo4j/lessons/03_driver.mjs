// 03_driver.mjs: calling Neo4j from an application, and the mistakes people make.
// Run (after `npm start`):   npm run lesson:driver

import { connect, neo4j, run, section, show, time, wipe } from './_neo4j.mjs';

const driver = await connect();          // ONE driver per application: it holds the connection pool
await wipe(driver);

// -------------------------------------------------------------------------------------
section('1. executeQuery: the simple way (a retried transaction)');
const { summary } = await driver.executeQuery(
  'CREATE (p:Person {name: $name, joined: date($joined)})', { name: 'Ana', joined: '2026-01-15' }, { database: 'neo4j' });
show('nodes created', summary.counters.updates().nodesCreated);
const [row] = await run(driver, 'MATCH (p:Person {name: $name}) RETURN p, p.joined AS joined', { name: 'Ana' });
show('node labels / properties', `${row.p.labels} / ${row.p.properties.name}`);
show('a date comes back as a driver type', `${row.joined.constructor.name}: ${row.joined.toString()}`);

// -------------------------------------------------------------------------------------
section('2. Integers are 64-bit: the classic JavaScript surprise');
await run(driver, 'MATCH (p:Person) SET p.visits = 5');
const [{ v }] = await run(driver, 'MATCH (p:Person) RETURN p.visits AS v');
show('typeof an integer property', `${typeof v} ${JSON.stringify(v)}`);
let sum; try { sum = String(v + 1); } catch (e) { sum = `${e.constructor.name}: ${e.message}`; }
show('v + 1 gives', sum);
show('correct: v.toNumber() + 1', v.toNumber() + 1);
const plain = await connect({ disableLosslessIntegers: true });
show('with disableLosslessIntegers', (await run(plain, 'MATCH (p:Person) RETURN p.visits AS v'))[0].v + 1);
await plain.close();
await run(driver, 'MATCH (p:Person) SET p.score = $n', { n: 10 });
show('JS number 10 is stored as', (await run(driver, 'MATCH (p:Person) RETURN valueType(p.score) AS t'))[0].t);
await run(driver, 'MATCH (p:Person) SET p.score = $n', { n: neo4j.int(10) });
show('neo4j.int(10) is stored as', (await run(driver, 'MATCH (p:Person) RETURN valueType(p.score) AS t'))[0].t);

// -------------------------------------------------------------------------------------
section('3. Cypher injection');
await run(driver, "CREATE (:Person {name: 'Ben', secret: 'salary 90000'})");
const evil = "nobody' OR true RETURN p.name AS name, p.secret AS secret //";
const bad = await run(driver, `MATCH (p:Person) WHERE p.name = '${evil}' RETURN p.name AS name`);
show('string concatenation leaks', bad.filter((r) => r.secret));
show('with a parameter', await run(driver, 'MATCH (p:Person) WHERE p.name = $n RETURN p.name AS name', { n: evil }));
show('labels cannot be parameters, but dynamic labels can', (await run(driver, 'MATCH (p:$($label)) RETURN count(p) AS n', { label: 'Person' }))[0].n);

// -------------------------------------------------------------------------------------
section('4. Managed transactions: all or nothing, with automatic retry');
await run(driver, "CREATE (:Account {id: 'a', balance: 100}), (:Account {id: 'b', balance: 0})");
const transfer = async (amount) => {
  const session = driver.session({ database: 'neo4j' });
  try {
    return await session.executeWrite(async (tx) => {
      await tx.run("MATCH (a:Account {id: 'b'}) SET a.balance = a.balance + $amount", { amount });
      const r = await tx.run("MATCH (a:Account {id: 'a'}) SET a.balance = a.balance - $amount RETURN a.balance AS left", { amount });
      const left = r.records[0].get('left');
      if (left < 0) throw new Error(`insufficient funds (${left})`);
      return `ok, ${left} left`;
    });
  } finally { await session.close(); }      // always close sessions
};
show('transfer 70', await transfer(70));
show('transfer 70 again', await transfer(70).catch((e) => e.message));
show('balances', (await run(driver, 'MATCH (a:Account) RETURN a.id AS id, a.balance AS b ORDER BY id')).map((r) => `${r.id}=${r.b}`));

// -------------------------------------------------------------------------------------
section('5. MERGE is not safe under concurrency without a constraint');
const race = () => Promise.all(Array.from({ length: 20 }, () => run(driver, "MERGE (:City {name: 'Baltimore'})").catch((e) => e.code)));
await race();
show('20 parallel MERGEs, no constraint: nodes', (await run(driver, 'MATCH (c:City) RETURN count(c) AS n'))[0].n);
await run(driver, 'MATCH (c:City) DELETE c');
await run(driver, 'CREATE CONSTRAINT city_name FOR (c:City) REQUIRE c.name IS UNIQUE');
await race();
show('same, with a uniqueness constraint: nodes', (await run(driver, 'MATCH (c:City) RETURN count(c) AS n'))[0].n);

// -------------------------------------------------------------------------------------
section('6. Loading data: batches with UNWIND');
await run(driver, 'CREATE CONSTRAINT item_id FOR (i:Item) REQUIRE i.id IS UNIQUE');
const rows = Array.from({ length: 10_000 }, (_, i) => ({ id: i, name: `item ${i}` }));
const slow = await time(async () => { for (const r of rows.slice(0, 300)) await run(driver, 'MERGE (i:Item {id: $id}) SET i.name = $name', { id: neo4j.int(r.id), name: r.name }); });
await run(driver, 'MATCH (i:Item) DELETE i');
const fast = await time(async () => {
  for (let i = 0; i < rows.length; i += 2500) {
    await run(driver, 'UNWIND $rows AS r MERGE (i:Item {id: toInteger(r.id)}) SET i.name = r.name', { rows: rows.slice(i, i + 2500) });
  }
});
show('one query per row', `${Math.round(300 / slow.ms * 1000).toLocaleString()} rows/s`);
show('UNWIND in batches of 2,500', `${Math.round(rows.length / fast.ms * 1000).toLocaleString()} rows/s`);

// -------------------------------------------------------------------------------------
section('7. Query text matters: parameters let Neo4j reuse the plan');
const literal = await time(async () => { for (let i = 0; i < 200; i++) await run(driver, `MATCH (i:Item {id: ${i}}) RETURN i.name`); });
const param = await time(async () => { for (let i = 0; i < 200; i++) await run(driver, 'MATCH (i:Item {id: $id}) RETURN i.name', { id: neo4j.int(i) }); });
show('200 lookups', `literals ${literal.ms.toFixed(0)} ms, parameters ${param.ms.toFixed(0)} ms`);

await wipe(driver);
await driver.close();
console.log('\nNext: npm run lesson:performance');
