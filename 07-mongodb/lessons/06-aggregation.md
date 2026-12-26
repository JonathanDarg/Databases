# 06 · Aggregation framework

Pipelines pass documents through stages: $match, $project, $set, $unwind, $group, $sort, $limit, $lookup, $facet, $count, $merge, and others.

```javascript
db.orders.aggregate([
  { $match: { status: { $in: ["paid", "shipped"] } } },
  { $unwind: "$items" },
  { $group: { _id: "$items.sku", units: { $sum: "$items.quantity" },
    revenue: { $sum: { $multiply: ["$items.quantity", "$items.unitPrice"] } } } },
  { $sort: { revenue: -1 } }, { $limit: 10 }
])
```

Put selective matches early. $unwind changes cardinality: three line items become three pipeline documents. $lookup joins collections; bound it and index the foreign side. $facet runs multiple pipelines on shared input. Grouping and sorting can consume memory; inspect explain plans, expected volume, and result sizes. Aggregation output documents still have BSON limits. $merge/$out write data. For large analytics, consider workload isolation or an analytical system.

**Practice:** calculate monthly revenue by genre. Which line-item fields preserve historical truth?

