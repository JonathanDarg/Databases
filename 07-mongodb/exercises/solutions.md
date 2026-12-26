# Suggested answers and review guide

These are reasoning checks, not the only valid designs.

1. **CRUD:** `$addToSet: { tags: "practice" }` avoids duplicate entries; `$inc: { stock: 1 }` is atomic, so concurrent increments both apply.
2. **Pagination:** filter by active/genre/price/tag and sort `{price:1,_id:1}`. After `(p,id)`, continue with `price > p OR (price == p AND _id > id)`. Verify index support with explain.
3. **Index:** `{customerId:1,status:1,createdAt:-1,_id:-1}` is a reasonable start for equality filters and descending history. Confirm using realistic explain plans; other query shapes may need other indexes.
4. **Revenue:** snapshot SKU, title, price, and quantity in order lines. Join current catalog only for current product details, never for historical receipts.
5. **Validation:** require customerId, enum status, nonnegative total, and Date. If old data is dirty, deploy a permissive stage, measure violations, backfill, then enforce.
6. **Checkout:** persist order/idempotency record and update stock atomically; if the invariant spans documents, use a short transaction. Call the payment provider outside the transaction with its idempotency key and reconcile through an explicit workflow/outbox.
7. **Replication:** secondary reads may be stale. Let the driver discover topology and retry eligible work within a deadline; return a clear transient error if unavailable. Persist change-stream resume tokens only after durable event handling.
8. **Sharding:** tenant-prefixed keys help tenant-scoped routing but a huge tenant may be hot. Hashed distribution spreads writes but can make date ranges fan out. Test realistic tenant skew before choosing.

Review for correctness, query fit, bounded growth, failure semantics, and operating cost rather than matching one schema verbatim.
