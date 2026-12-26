# 12 · Production capstone: bookstore commerce

Design catalog, accounts, checkout, order history, inventory, and reporting. Deliver a short architecture note and working local implementation.

Requirements: catalog filters by genre/price/tags with stable keyset pagination; product detail returns author/current stock; orders preserve title/SKU/price snapshots; checkout prevents overselling and duplicate retries; report revenue by month/genre; plan schema changes, backup recovery, and failover.

Deliver collection diagrams and sample BSON; a query table with frequency/latency/consistency; validators and explain-justified indexes; CRUD/aggregation and justified transaction use; failure handling for duplicate idempotency keys, timeouts, retry, and out-of-stock; topology, security roles, RPO/RTO, monitoring, and realistic load plan.

Review: What grows without bound? Which index incurs write cost? What if transaction outcome is unknown? What consistency does inventory need? What evidence would justify sharding? How will restore correctness be proven?

