// 02_traversals.cypher: the questions graphs are for.
//
// Variable-length paths, shortest paths, hierarchies, recommendations, fraud rings, and impact
// analysis. In SQL most of these are recursive CTEs.
// Run (after `npm start`):   npm run lesson:paths

MATCH (n) DETACH DELETE n;
DROP CONSTRAINT person_email IF EXISTS;

RETURN 'A. SOCIAL NETWORK' AS `===`;
UNWIND ['Ana','Ben','Cy','Dee','Eli','Fay','Gus','Hal'] AS name CREATE (:User {name: name});
UNWIND [['Ana','Ben'],['Ana','Cy'],['Ben','Dee'],['Cy','Dee'],['Dee','Eli'],['Eli','Fay'],['Gus','Hal']] AS e
MATCH (a:User {name: e[0]}), (b:User {name: e[1]}) CREATE (a)-[:FRIEND]->(b);

RETURN '1. Friends of friends who are not already friends' AS `===`;
MATCH (me:User {name: 'Ana'})-[:FRIEND]-()-[:FRIEND]-(fof)
WHERE fof <> me AND NOT (me)-[:FRIEND]-(fof)
RETURN fof.name AS suggestion, count(*) AS mutual_friends ORDER BY mutual_friends DESC;

RETURN '2. Everyone within 3 steps, and how far (variable-length)' AS `===`;
MATCH p = (me:User {name: 'Ana'})-[:FRIEND]-{1,3}(other) WHERE other <> me
RETURN other.name AS person, min(length(p)) AS steps ORDER BY steps, person;

RETURN '3. Shortest path' AS `===`;
MATCH p = ANY SHORTEST (a:User {name: 'Ana'})-[:FRIEND]-+(f:User {name: 'Fay'})
RETURN [n IN nodes(p) | n.name] AS path, length(p) AS steps;
MATCH p = ALL SHORTEST (a:User {name: 'Ana'})-[:FRIEND]-+(d:User {name: 'Dee'})
RETURN [n IN nodes(p) | n.name] AS all_shortest_paths_to_dee ORDER BY all_shortest_paths_to_dee;

RETURN '4. Who is NOT reachable from Ana? (islands)' AS `===`;
MATCH (me:User {name: 'Ana'}), (u:User) WHERE u <> me AND NOT EXISTS { (me)-[:FRIEND]-+(u) }
RETURN collect(u.name) AS unreachable;

RETURN 'B. WEIGHTED ROUTES' AS `===`;
UNWIND [['Baltimore','Washington',40],['Baltimore','Philadelphia',100],['Washington','Richmond',110],
        ['Philadelphia','New York',95],['Baltimore','New York',260],['Richmond','Raleigh',170]] AS r
MERGE (a:City {name: r[0]}) MERGE (b:City {name: r[1]}) CREATE (a)-[:ROAD {miles: r[2]}]->(b);

RETURN '5. Fewest hops is not the shortest distance' AS `===`;
MATCH p = (:City {name: 'Baltimore'})-[:ROAD]-{1,4}(:City {name: 'New York'})
RETURN [n IN nodes(p) | n.name] AS route, length(p) AS hops, reduce(d = 0, r IN relationships(p) | d + r.miles) AS miles
ORDER BY miles;
// Fine for small graphs: it lists every route. Large ones need Dijkstra (GDS or APOC plugins).

RETURN 'C. HIERARCHY' AS `===`;
UNWIND [['Grace',null],['Linus','Grace'],['Ada','Grace'],['Ken','Linus'],['Barb','Linus'],['Dennis','Ken']] AS e
MERGE (x:Employee {name: e[0]})
WITH x, e WHERE e[1] IS NOT NULL
MERGE (m:Employee {name: e[1]}) MERGE (x)-[:REPORTS_TO]->(m);

RETURN '6. Everyone under Linus, at any depth' AS `===`;
MATCH p = (e:Employee)-[:REPORTS_TO]->+(:Employee {name: 'Linus'})
RETURN e.name AS employee, length(p) AS levels_down ORDER BY levels_down, employee;

RETURN '7. The chain of command above Dennis' AS `===`;
MATCH p = (:Employee {name: 'Dennis'})-[:REPORTS_TO]->*(boss) WHERE NOT EXISTS { (boss)-[:REPORTS_TO]->() }
RETURN [n IN nodes(p) | n.name] AS chain;

RETURN '8. Detect a cycle (bad data: the CEO now reports to Dennis)' AS `===`;
MATCH (g:Employee {name: 'Grace'}), (d:Employee {name: 'Dennis'}) CREATE (g)-[:REPORTS_TO]->(d);
MATCH p = (e:Employee {name: 'Grace'})-[:REPORTS_TO]->+(e) RETURN [n IN nodes(p) | n.name] AS cycle;
MATCH (:Employee {name: 'Grace'})-[r:REPORTS_TO]->(:Employee {name: 'Dennis'}) DELETE r;

RETURN 'D. RECOMMENDATIONS' AS `===`;
UNWIND [['u1','Keyboard'],['u1','Mouse'],['u1','Monitor'],['u2','Keyboard'],['u2','Mouse'],['u2','Desk'],
        ['u3','Keyboard'],['u3','Desk'],['u3','Lamp'],['u4','Lamp'],['u4','Chair']] AS b
MERGE (c:Customer {id: b[0]}) MERGE (p:Product {name: b[1]}) MERGE (c)-[:BOUGHT]->(p);

RETURN '9. People who bought what u1 bought also bought...' AS `===`;
MATCH (me:Customer {id: 'u1'})-[:BOUGHT]->(shared)<-[:BOUGHT]-(peer)-[:BOUGHT]->(rec)
WHERE NOT EXISTS { (me)-[:BOUGHT]->(rec) }
RETURN rec.name AS recommend, count(DISTINCT peer) AS peers, count(*) AS strength, collect(DISTINCT shared.name) AS because
ORDER BY strength DESC, recommend;

RETURN 'E. FRAUD RINGS' AS `===`;
UNWIND [['acc1','phone','555-01'],['acc2','phone','555-01'],['acc2','device','D7'],['acc3','device','D7'],
        ['acc3','card','4111'],['acc4','card','4111'],['acc5','phone','555-09'],['acc6','device','D2']] AS f
MERGE (a:Account {id: f[0]}) MERGE (i:Identifier {kind: f[1], value: f[2]}) MERGE (a)-[:USES]->(i);

RETURN '10. Accounts linked by shared details, directly or through others' AS `===`;
MATCH (a:Account {id: 'acc1'})-[:USES]-+(other:Account) WHERE other <> a
RETURN a.id AS account, collect(DISTINCT other.id) AS ring;
MATCH p = ANY SHORTEST (:Account {id: 'acc1'})-[:USES]-+(:Account {id: 'acc4'})
RETURN [n IN nodes(p) | coalesce(n.id, n.kind + ':' + n.value)] AS evidence;

RETURN 'F. IMPACT ANALYSIS' AS `===`;
UNWIND [['web','api'],['mobile','api'],['api','auth'],['api','orders'],['orders','db'],['auth','db'],['reports','db']] AS d
MERGE (a:Service {name: d[0]}) MERGE (b:Service {name: d[1]}) MERGE (a)-[:DEPENDS_ON]->(b);

RETURN '11. If the database goes down, what breaks?' AS `===`;
MATCH p = (s:Service)-[:DEPENDS_ON]->+(:Service {name: 'db'})
RETURN s.name AS affected, min(length(p)) AS distance ORDER BY distance, affected;

RETURN '12. Single points of failure: most services depending on it, at any depth' AS `===`;
MATCH (s:Service) RETURN s.name AS service, COUNT { MATCH (x:Service)-[:DEPENDS_ON]->+(s) RETURN DISTINCT x } AS dependents
ORDER BY dependents DESC, service LIMIT 3;

RETURN '13. Unbounded patterns explode: count the paths, not the people' AS `===`;
MATCH p = (:User {name: 'Ana'})-[:FRIEND]-{1,6}(x) RETURN count(p) AS paths, count(DISTINCT x) AS people;
