# 11 · Security, backups, and operations

**Security:** enable authentication and TLS; restrict network access; use least-privilege application/migration/operator roles; keep secrets in a secret manager; rotate credentials; validate untrusted input and allowlist filters; patch supported versions; encrypt backups and disks. The course container is unauthenticated and local only.

**Reliability:** monitor availability, elections, replication lag, connection pools, latency, disk/IOPS, cache pressure, slow queries, index size, and backup success. Set timeouts and pools from measurements. Bound requests, cursors, batches, and document growth. Use explain and realistic load tests.

**Recovery:** define RPO (acceptable data loss) and RTO (recovery time). Use consistent snapshots or point-in-time recovery appropriate to those targets. Replication does not protect from accidental deletion. Restore drills must validate data, indexes, permissions, and cutover. Keep migrations repeatable and observable; separate environment credentials/data.

**Practice:** outline a latency incident runbook: signals, containment, evidence, recovery, and follow-up.

