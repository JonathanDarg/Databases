# 10 · Sharding and scale

Sharding partitions collections across shards. mongos routes queries; config servers hold metadata. Measure and tune a replica set first: sharding is a modeling and operational commitment, not a general speed switch.

Choose a shard key with high cardinality, even distribution, and alignment with common queries. Monotonic keys can create hot ranges; low-cardinality keys cause imbalance. Hashed keys distribute values but weaken range locality. Compound keys can balance tenant locality and spread. Queries omitting the shard key may scatter across shards. Consider skew, chunk balancing, zones, unique-index constraints, resharding, and transaction costs.

**Practice:** for orders queried by tenant and date, compare tenant+date and hashed alternatives. Discuss hot tenants and routing. State the evidence that would justify sharding.

