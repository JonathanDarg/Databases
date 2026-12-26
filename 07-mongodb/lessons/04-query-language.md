# 04 · Query language

Filters use equality and operators $gt, $gte, $lt, $lte, $ne, $in, $nin, $and, $or, $nor, $not. Arrays support membership and $elemMatch when several predicates must match one embedded element.

```javascript
db.books.find({
  active: true, price: { $gte: 20, $lt: 50 },
  tags: { $in: ["data", "systems"] }
}, { title: 1, price: 1, _id: 0 }).sort({ price: 1, _id: 1 }).limit(20)
```

Projection limits returned fields but does not make an unindexed filter efficient. _id is included by default. Use stable unique tie-breakers for pagination. Deep skip is costly; use keyset pagination, remembering (sortField,_id) and querying after it.

Use exact BSON types: a string date is not Date. Use Date objects, ObjectId, and decimal-safe money (Decimal128 or integer minor units). Never pass raw user-supplied MongoDB operators as filters; construct allowlisted filters to prevent operator injection. Broad regex and negative predicates often scan too much; use appropriate search capabilities.

**Practice:** query active technology books in a price range with tag data, sorted by (price,_id). Write the continuation predicate after a last result.

