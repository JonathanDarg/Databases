# 08 · Atomicity and transactions

A single-document update is atomic. Prefer embedding values sharing one invariant or using conditional updates with atomic operators:

```javascript
const r = await db.collection("books").updateOne(
  { _id: bookId, stock: { $gt: 0 } }, { $inc: { stock: -1 } });
if (r.modifiedCount !== 1) throw new Error("Out of stock");
```

Multi-document transactions provide ACID semantics on replica sets and sharded clusters, with overhead. In Node use a session and withTransaction. The callback can be retried: do not send email or call external services inside it. Keep it short. Use idempotency keys for APIs and an outbox/workflow for external effects.

Understand read concern, write concern, and read preference as separate choices. Majority acknowledgement supports durability goals but does not guarantee every secondary read is current. Handle transient transaction errors and unknown outcomes deliberately.

**Practice:** checkout must reserve stock, create an order, and call a payment service. Identify the transaction boundary and idempotent external steps.

