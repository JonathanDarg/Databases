// 04_performance.mjs: reading PROFILE, and what makes Cypher slow.
//
// "db hits" count storage operations. They are a better guide than milliseconds on a laptop.
// Run (after `npm start`):   npm run lesson:performance

import { connect, profile, run, section, settle, show, wipe } from './_neo4j.mjs';

const driver = await connect({ disableLosslessIntegers: true });
await wipe(driver);
const cost = async (label, query, params) => {
  const { hits, ops } = await profile(driver, query, params);
  show(label, `${hits.toLocaleString().padStart(10)} db hits   ${ops.slice(0, 4).join(' > ')}`);
  return hits;
};

// ---- data: 20,000 users, 60,000 follows, 50 products, 40,000 purchases, one celebrity ----
await run(driver, 'CREATE CONSTRAINT user_id FOR (u:User) REQUIRE u.id IS UNIQUE');
await run(driver, 'CREATE CONSTRAINT product_id FOR (p:Product) REQUIRE p.id IS UNIQUE');
const s = driver.session({ database: 'neo4j' });
await s.run("UNWIND range(0, 19999) AS i CALL (i) { CREATE (:User {id: i, email: 'u' + i + '@example.com', country: ['US','DE','IN','BR'][i % 4]}) } IN TRANSACTIONS OF 5000 ROWS");
await s.run('UNWIND range(0, 49) AS i CREATE (:Product {id: i, name: "P" + i})');
await s.run('UNWIND range(0, 59999) AS i CALL (i) { MATCH (a:User {id: i % 20000}), (b:User {id: (i * 7919 + i / 20000 * 13) % 20000}) WHERE a <> b CREATE (a)-[:FOLLOWS]->(b) } IN TRANSACTIONS OF 5000 ROWS');
await s.run('UNWIND range(0, 39999) AS i CALL (i) { MATCH (u:User {id: i % 20000}), (p:Product {id: (i * 31 + i / 20000) % 50}) CREATE (u)-[:BOUGHT {at: i}]->(p) } IN TRANSACTIONS OF 5000 ROWS');
await s.run('MATCH (c:User {id: 1}), (u:User) WHERE u.id > 1 CALL (c, u) { CREATE (u)-[:FOLLOWS]->(c) } IN TRANSACTIONS OF 5000 ROWS');
await s.close();

// -------------------------------------------------------------------------------------
section('0. Right after a bulk load, statistics can be stale');
const FOLLOWERS = 'MATCH (u:User {id: 500})-[:FOLLOWS]->(x) RETURN count(x)';
await cost('lookup by a UNIQUE id, just after loading', FOLLOWERS);
await settle(driver);
await cost('same, after resampling + clearing cached plans', FOLLOWERS);
console.log('  -> If the first line shows NodeIndexScan over every user, the planner was still working from statistics');
console.log('     taken when the index was empty. Resample after big imports (see settle() in _neo4j.mjs).');

// -------------------------------------------------------------------------------------
section('1. Finding the starting point: use an index');
await cost('email, no index', 'MATCH (u:User {email: $e}) RETURN u.id', { e: 'u777@example.com' });
await run(driver, 'CREATE INDEX user_email FOR (u:User) ON (u.email)');
await run(driver, 'CALL db.awaitIndexes()');
await cost('email, with an index', 'MATCH (u:User {email: $e}) RETURN u.id', { e: 'u777@example.com' });
await cost('forgot the label: index cannot be used', 'MATCH (u {email: $e}) RETURN u.id', { e: 'u777@example.com' });
await cost('function on the property: index not used', 'MATCH (u:User) WHERE toLower(u.email) = $e RETURN u.id', { e: 'u777@example.com' });
console.log('  -> Indexes find where to START. After that, each hop follows direct pointers.');

// -------------------------------------------------------------------------------------
section('2. The cost of a traversal depends on the neighbourhood, not the database');
await cost('people user 500 follows (1 hop)', 'MATCH (:User {id: 500})-[:FOLLOWS]->(x) RETURN count(x)');
await cost('2 hops', 'MATCH (:User {id: 500})-[:FOLLOWS]->()-[:FOLLOWS]->(x) RETURN count(x)');
await cost('3 hops', 'MATCH (:User {id: 500})-[:FOLLOWS]->()-[:FOLLOWS]->()-[:FOLLOWS]->(x) RETURN count(x)');

// -------------------------------------------------------------------------------------
section('3. Supernodes: everyone follows user 1');
await cost('who shares a followed account with user 500', 'MATCH (:User {id: 500})-[:FOLLOWS]->(x)<-[:FOLLOWS]-(peer) RETURN count(DISTINCT peer)');
await cost('same, skipping accounts with > 1,000 followers', 'MATCH (:User {id: 500})-[:FOLLOWS]->(x) WHERE COUNT { (x)<-[:FOLLOWS]-() } <= 1000 MATCH (x)<-[:FOLLOWS]-(peer) RETURN count(DISTINCT peer)');
console.log('  -> One celebrity node turns a cheap query into a scan of everybody. Filter by degree, or model around it.');

// -------------------------------------------------------------------------------------
section('4. Accidental cartesian products');
await cost('two unconnected patterns', "MATCH (a:User {country: 'US'}), (p:Product) RETURN count(*)");
await cost('connected, as intended', "MATCH (a:User {country: 'US'})-[:BOUGHT]->(p:Product) RETURN count(*)");

// -------------------------------------------------------------------------------------
section('5. Row explosion: aggregate early');
await cost('two OPTIONAL MATCHes multiply rows', 'MATCH (p:Product {id: 1}) OPTIONAL MATCH (p)<-[:BOUGHT]-(b) OPTIONAL MATCH (p)<-[:BOUGHT]-(c) RETURN count(DISTINCT b), count(DISTINCT c)');
await cost('COUNT subqueries do not', 'MATCH (p:Product {id: 1}) RETURN COUNT { (p)<-[:BOUGHT]-() }, COUNT { (p)<-[:BOUGHT]-(:User) }');

// -------------------------------------------------------------------------------------
section('6. Degree lookups are nearly free');
await cost('count relationships by matching them', 'MATCH (p:Product {id: 1})<-[r:BOUGHT]-(u:User) RETURN count(u)');
await cost('COUNT { } of a bare relationship', 'MATCH (p:Product {id: 1}) RETURN COUNT { (p)<-[:BOUGHT]-() }');
console.log('  -> Each node stores its degree per relationship type, so no relationships are read.');

// -------------------------------------------------------------------------------------
section('7. Vector and full-text indexes live in the graph too');
await run(driver, 'CREATE FULLTEXT INDEX product_text FOR (p:Product) ON EACH [p.name]');
await run(driver, 'CREATE VECTOR INDEX product_vec FOR (p:Product) ON p.embedding OPTIONS {indexConfig: {`vector.dimensions`: 3, `vector.similarity_function`: "cosine"}}');
await run(driver, 'MATCH (p:Product) SET p.embedding = [toFloat(p.id % 7) + 0.1, toFloat(p.id % 5) + 0.1, toFloat(p.id % 3) + 0.1]');
await run(driver, 'CALL db.awaitIndexes()');
const similar = await run(driver, `
  MATCH (me:Product {id: 8})
  CALL db.index.vector.queryNodes('product_vec', 4, me.embedding) YIELD node, score
  WHERE node <> me
  RETURN node.name AS product, round(score, 3) AS score, COUNT { (node)<-[:BOUGHT]-() } AS buyers LIMIT 3`);
show('similar products + how many bought them', similar.map((x) => `${x.product} (${x.score}, ${x.buyers})`));
console.log('  -> "GraphRAG": find nodes by meaning, then follow relationships for context.');

await wipe(driver);
await driver.close();
console.log('\nNext: npm run lesson:graph-vs-sql');
