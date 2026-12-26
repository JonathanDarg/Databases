# 05 · Indexes and explain

Indexes avoid scanning every document at the cost of storage and write work. Index actual filter/sort shapes. MongoDB creates a unique _id index automatically.

```javascript
db.books.createIndex({ genre: 1, price: 1 })
db.books.find({ genre: "fiction", price: { $lt: 30 } }).sort({ price: 1 }).explain("executionStats")
db.books.getIndexes()
```

Read winningPlan, totalDocsExamined, totalKeysExamined, and nReturned. COLLSCAN is not automatically wrong on a tiny collection; compare examined work with returned work on representative data. Compound index order matters: equality commonly precedes sort/range (ESR is a starting point). {a:1,b:1} supports prefixes starting with a, not b alone. Covered queries can avoid document fetches but indexes cost RAM, disk, and write work.

Know unique, partial, TTL (asynchronous expiration), multikey, text/search, geospatial, and wildcard indexes. Unique optional fields need care with missing/null values. Avoid indexing every field; create indexes through controlled deployment and check for duplicate data first.

**Practice:** propose an index for customerId + status sorted by createdAt descending and _id descending. Verify with explain.

