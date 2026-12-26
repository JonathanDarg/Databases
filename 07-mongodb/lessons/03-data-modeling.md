# 03 · Data modeling: design from queries

Start with important reads/writes, frequency, cardinality, growth, consistency rules, and retention. Draw representative documents and query filters before choosing collections.

**Embed** bounded data read and updated with its parent: address snapshots on an order, small settings, or order lines. A single-document write is atomic. **Reference** data that is large, unbounded, independently updated, shared by many parents, or queried on its own. MongoDB does not enforce foreign keys or cascade deletes; application logic owns lifecycle and consistency.

Avoid unbounded arrays (all comments, all events, all followers). They grow toward the 16 MiB limit and make writes/indexes expensive. Use a separate collection, bounded recent subset, or bucket pattern. Common patterns include subset (recent items embedded, full history separate), computed (maintain read-heavy totals with reconciliation), outlier (isolate rare huge records), bucket (bounded time/count windows), and polymorphic (related variants sharing query patterns).

For commerce, snapshot SKU, title, price, and quantity in an order so historical receipts do not change with the catalog. Keep mutable customer profile separately. MongoDB can use $lookup, but it is not a reason to normalize every document.

**Practice:** model posts and comments. State bounds, embedding/reference choices, and deletion behavior for a user.

