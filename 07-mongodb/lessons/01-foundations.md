# 01 · Foundations and architecture

MongoDB is a document database. A database contains collections; collections contain BSON documents. BSON is a typed binary encoding with values JSON lacks, including ObjectId, dates, binary data, and 64-bit integers. Documents in a collection can differ, but professional systems deliberately govern their shape. Every document has a unique _id (generated as ObjectId if omitted); a document is limited to 16 MiB.

```javascript
{ _id: ObjectId("..."), title: "Signals and Streams",
  author: { name: "Iris Chen" }, tags: ["data", "systems"],
  publishedAt: ISODate("2025-01-03T00:00:00Z") }
```

Do not treat ObjectId as a secret or its timestamp as a precise event clock. Keep BSON types consistent: use Date for dates and a deliberate decimal representation for money.

**mongod** is the server; **mongosh** is the interactive shell. A standalone has one server and no failover. A replica set has a primary and secondaries that replicate an oplog and elect a replacement primary. A sharded cluster partitions data; mongos routes requests and config servers store metadata. Atlas is MongoDB's managed service; Community Server is self-managed. Drivers pool connections: use one long-lived MongoClient per process.

MongoDB fits nested, evolving records when dominant reads align with document-shaped data. Relational systems can be preferable when joins, constraints, or ad hoc reporting dominate. Document storage does not remove the need to model relationships and invariants.

**Practice:** describe a read through a sharded deployment. Name one fit for documents and one reason to choose relational storage.

