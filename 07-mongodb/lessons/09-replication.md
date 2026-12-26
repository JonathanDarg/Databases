# 09 · Replica sets and change streams

Replica sets replicate primary operations through an oplog. Elections can briefly interrupt writes; drivers discover topology and applications must tolerate transient failures. Write concern controls acknowledgement; read concern controls visibility; read preference chooses nodes. Secondary reads can be stale. The course's single-node replica set enables APIs but gives no redundancy.

Change streams deliver committed changes from a replica set or sharded cluster and use resume tokens. Persist a token only after durable event handling; make consumers idempotent. Plan for expired oplog history and re-sync. Streams do not guarantee a durable event architecture without retention and recovery design.

**Practice:** What might secondaryPreferred return after a write? What happens during election? What must a stream consumer persist?

