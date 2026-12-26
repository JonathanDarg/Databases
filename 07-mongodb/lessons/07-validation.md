# 07 · Validation and schema evolution

Flexible storage is not ungoverned storage. JSON Schema validation can require fields, BSON types, ranges, and enums. Validate at the application boundary too, for useful errors and defense in depth.

```javascript
db.createCollection("inventory", { validator: { $jsonSchema: {
  bsonType: "object", required: ["sku", "stock", "updatedAt"],
  properties: { sku: { bsonType: "string", minLength: 1 },
    stock: { bsonType: ["int", "long"], minimum: 0 },
    updatedAt: { bsonType: "date" } }
} }, validationLevel: "strict", validationAction: "error" })
```

strict checks inserts and updates; moderate relaxes checks on already-invalid legacy documents. warn logs invalid writes rather than rejecting. Administrators can bypass validation, so authorization matters.

Evolve schemas with expand/migrate/contract: deploy readers that understand old and new shapes; begin writing the new shape; backfill in resumable batches; measure and verify; then remove compatibility. Keep migrations idempotent and test against a copy. Version fields help when formats truly differ.

**Practice:** define an order validator. Decide whether dirty legacy data calls for a staged rollout.

