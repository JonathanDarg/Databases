// 01_cypher_basics.cypher: nodes, relationships, and the Cypher query language.
//
// A graph has NODES (things, with labels and properties) joined by RELATIONSHIPS (with a type,
// a direction, and properties). Cypher draws the pattern you want:  (a:Person)-[:KNOWS]->(b)
//
// Run (after `npm start`):   npm run lesson:cypher
// Or paste pieces into the Browser at http://localhost:7474  (neo4j / learner-password)
// Errors below marked EXPECTED are part of the lesson.

// Start clean: this lab only. DETACH also deletes the relationships.
MATCH (n) DETACH DELETE n;
DROP CONSTRAINT person_email IF EXISTS;
DROP INDEX person_name IF EXISTS;

RETURN '1. CREATE nodes and relationships' AS `===`;
CREATE (ana:Person {name: 'Ana', email: 'ana@example.com', born: 1995})
CREATE (ben:Person {name: 'Ben', email: 'ben@example.com', born: 1990})
CREATE (cy:Person  {name: 'Cy',  email: 'cy@example.com'})
CREATE (acme:Company {name: 'Acme'}), (globex:Company {name: 'Globex'})
CREATE (sql:Skill {name: 'SQL'}), (graphs:Skill {name: 'Graphs'}), (redis:Skill {name: 'Redis'})
CREATE (ana)-[:WORKS_AT {since: 2021, role: 'Engineer'}]->(acme),
       (ben)-[:WORKS_AT {since: 2018, role: 'Manager'}]->(acme),
       (cy)-[:WORKS_AT  {since: 2023, role: 'Analyst'}]->(globex),
       (ana)-[:KNOWS {since: 2019}]->(ben), (ben)-[:KNOWS {since: 2020}]->(cy),
       (ana)-[:HAS_SKILL {level: 5}]->(sql), (ana)-[:HAS_SKILL {level: 3}]->(graphs),
       (ben)-[:HAS_SKILL {level: 4}]->(sql), (cy)-[:HAS_SKILL {level: 2}]->(redis)
RETURN count(*) AS done;

RETURN '2. MATCH: draw the pattern, get the rows' AS `===`;
MATCH (p:Person)-[w:WORKS_AT]->(c:Company)
RETURN p.name AS person, w.role AS role, c.name AS company ORDER BY person;

RETURN '3. Multi-hop patterns replace JOINs: colleagues of Ana and their skills' AS `===`;
MATCH (:Person {name: 'Ana'})-[:WORKS_AT]->(c)<-[:WORKS_AT]-(colleague)-[:HAS_SKILL]->(s)
RETURN colleague.name AS colleague, c.name AS company, s.name AS skill;

RETURN '4. Direction matters, unless you leave the arrow off' AS `===`;
MATCH (p:Person {name: 'Ben'})-[:KNOWS]->(x) RETURN 'Ben ->' AS direction, collect(x.name) AS people
UNION ALL
MATCH (p:Person {name: 'Ben'})<-[:KNOWS]-(x) RETURN 'Ben <-' AS direction, collect(x.name) AS people
UNION ALL
MATCH (p:Person {name: 'Ben'})-[:KNOWS]-(x)  RETURN 'Ben - ' AS direction, collect(x.name) AS people;

RETURN '5. WHERE, and NULL for missing properties (there is no fixed schema)' AS `===`;
MATCH (p:Person) WHERE p.born < 1994 OR p.born IS NULL
RETURN p.name AS name, p.born AS born ORDER BY name;

RETURN '6. OPTIONAL MATCH is LEFT JOIN' AS `===`;
MATCH (p:Person)
OPTIONAL MATCH (p)-[:HAS_SKILL]->(s:Skill {name: 'Graphs'})
RETURN p.name AS name, s.name AS graphs ORDER BY name;

RETURN '7. Aggregation: grouping is automatic (no GROUP BY)' AS `===`;
MATCH (c:Company)<-[:WORKS_AT]-(p:Person)
RETURN c.name AS company, count(p) AS staff, collect(p.name) AS names ORDER BY staff DESC;

RETURN '8. WITH: pipe results to the next step (like a CTE, or HAVING)' AS `===`;
MATCH (p:Person)-[:HAS_SKILL]->(s)
WITH p, count(s) AS skills WHERE skills > 1
MATCH (p)-[:WORKS_AT]->(c)
RETURN p.name AS name, skills, c.name AS company;

RETURN '9. Finding what is ABSENT' AS `===`;
MATCH (p:Person) WHERE NOT EXISTS { (p)-[:KNOWS]->() }
RETURN p.name AS knows_nobody_outgoing;
MATCH (s:Skill)
RETURN s.name AS skill, COUNT { (s)<-[:HAS_SKILL]-() } AS people ORDER BY people DESC, skill;

RETURN '10. MERGE = find or create. Without care it makes duplicates' AS `===`;
MERGE (p:Person {name: 'Ana'}) RETURN 'matched the existing Ana' AS result, count(*) AS n;
MERGE (p:Person {name: 'Ana', city: 'Baltimore'}) RETURN 'the WHOLE pattern must match, so a 2nd Ana was created' AS result;
MATCH (p:Person {name: 'Ana'}) RETURN count(p) AS anas;
MATCH (p:Person {name: 'Ana', city: 'Baltimore'}) DETACH DELETE p;
// Right: MERGE on the unique key only, then SET the rest
MERGE (p:Person {email: 'ana@example.com'})
  ON CREATE SET p.created = date()
  ON MATCH  SET p.city = 'Baltimore'
RETURN p.name AS name, p.city AS city, p.created AS created;

RETURN '11. A constraint is what actually prevents duplicates' AS `===`;
CREATE CONSTRAINT person_email FOR (p:Person) REQUIRE p.email IS UNIQUE;
CREATE (:Person {name: 'Impostor', email: 'ana@example.com'});   // EXPECTED error
// Community Edition: uniqueness only. "Must exist" is an Enterprise feature:
CREATE CONSTRAINT person_name FOR (p:Person) REQUIRE p.name IS NOT NULL;   // EXPECTED error

RETURN '12. Update and delete' AS `===`;
MATCH (p:Person {name: 'Cy'}) SET p.born = 1999, p:Contractor REMOVE p.email
RETURN p.name AS name, labels(p) AS labels, p.born AS born;
MATCH (p:Person {name: 'Cy'}) DELETE p;                          // EXPECTED error: it still has relationships
MATCH (p:Person {name: 'Cy'}) DETACH DELETE p;
MATCH (p:Person) RETURN collect(p.name) AS people_left;

RETURN '13. UNWIND: a list becomes rows (how drivers load data in bulk)' AS `===`;
UNWIND [{name: 'Dee', email: 'dee@example.com', knows: 'Ana'}, {name: 'Eli', email: 'eli@example.com', knows: 'Ben'}] AS row
MERGE (p:Person {email: row.email}) SET p.name = row.name
WITH p, row MATCH (k:Person {name: row.knows}) MERGE (p)-[:KNOWS]->(k)
RETURN p.name AS added, k.name AS knows;

RETURN '14. What is in this database?' AS `===`;
MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS nodes ORDER BY label;
MATCH ()-[r]->() RETURN type(r) AS relationship, count(*) AS total ORDER BY relationship;
SHOW CONSTRAINTS YIELD name, type, labelsOrTypes, properties;
