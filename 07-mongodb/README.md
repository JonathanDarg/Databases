# 07 · MongoDB: from first document to production design

**Goal:** become comfortable designing, querying, tuning, securing, and operating MongoDB systems. The course uses MongoDB Community Server and the official Node.js driver so the database concepts stay visible instead of hidden behind an ODM.

## Start here

Requirements: Docker Desktop (or another Docker Compose implementation), Node.js 20.19+, and npm.

```powershell
cd 07-mongodb
Copy-Item .env.example .env
docker compose up -d
docker compose exec mongo mongosh --eval 'rs.initiate()'
npm install
npm run seed
npm run demo
```

The local server listens on `mongodb://localhost:27017/?replicaSet=rs0`; the replica set enables transaction and change-stream practice. This is an unauthenticated **local learning environment only**. Never expose it to a network or use it for real data. Stop it with `docker compose down`; add `-v` only when you want to erase its stored data.

Use `mongosh` directly with `docker compose exec mongo mongosh`. Set `MONGODB_URI` in `.env` to connect to Atlas or another deployment. Keep credentials out of source control.

## Course map

| # | Lesson | Outcome |
|---|---|---|
| 01 | [Foundations and architecture](lessons/01-foundations.md) | Explain document storage, BSON, deployments, and fit |
| 02 | [mongosh and CRUD](lessons/02-mongosh-crud.md) | Create, inspect, query, update, and delete safely |
| 03 | [Data modeling](lessons/03-data-modeling.md) | Embed or reference based on access patterns and growth |
| 04 | [Query language](lessons/04-query-language.md) | Compose filters, projections, sort, pagination, and updates |
| 05 | [Indexes and explain](lessons/05-indexes.md) | Build indexes that support real query shapes and read plans |
| 06 | [Aggregation](lessons/06-aggregation.md) | Transform and analyze data with pipelines |
| 07 | [Validation and schema evolution](lessons/07-validation.md) | Enforce document shape and evolve safely |
| 08 | [Atomicity and transactions](lessons/08-transactions.md) | Use single-document atomicity and multi-document transactions |
| 09 | [Replica sets and change streams](lessons/09-replication.md) | Understand failover, consistency, and event streams |
| 10 | [Sharding and scale](lessons/10-sharding.md) | Choose shard keys and reason about distributed workloads |
| 11 | [Security, backups, and operations](lessons/11-operations.md) | Operate with least privilege, monitoring, and recovery plans |
| 12 | [Production capstone](lessons/12-capstone.md) | Design and defend an end-to-end commerce data service |

## Practice files

- `src/seed.mjs` resets and loads a small bookstore dataset.
- `src/demo.mjs` shows CRUD, aggregation, indexing, and a transaction.
- `src/db.mjs` owns the reusable driver connection.
- `docker-compose.yml` starts a single-node replica set for local learning.
- `exercises/` contains prompts and review questions; suggested answers are in `exercises/solutions.md`.

## How to study

Read each lesson, run its commands, then answer the exercise without looking at the solution. Use the same bookstore workload throughout. For each schema or index decision, write down the query it serves, expected cardinality, write cost, and failure mode. The capstone asks you to connect those decisions.

## Version and references

Examples target MongoDB Server 8.0 and the official Node.js driver 6.x API. Check the compatibility table and release notes before changing major versions. MongoDB behavior and managed-service options change over time.

- [MongoDB Manual](https://www.mongodb.com/docs/manual/)
- [Node.js Driver: get started](https://www.mongodb.com/docs/drivers/node/current/get-started/)
- [Node.js Driver: CRUD](https://www.mongodb.com/docs/drivers/node/current/crud/)
- [MongoDB University](https://learn.mongodb.com/)
- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/)
- [MongoDB security checklist](https://www.mongodb.com/docs/manual/administration/security-checklist/)
