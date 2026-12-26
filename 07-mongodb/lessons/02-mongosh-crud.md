# 02 · mongosh and CRUD

Start the local server, then run:

```javascript
show dbs
use mongodb_course
db.books.findOne()
db.books.insertOne({ title: "Field Notes", genre: "technology", price: 15, tags: ["learning"] })
db.books.find({ genre: "technology" }, { title: 1, price: 1 }).sort({ price: 1 }).limit(5)
db.books.updateOne({ title: "Field Notes" }, { $inc: { stock: 1 }, $set: { active: true } })
db.books.deleteOne({ title: "Field Notes" })
```

insertMany accepts multiple docs. find returns a cursor; apply sort/limit before materializing it. updateOne changes one match; updateMany changes every match. replaceOne replaces all fields except _id and can remove data accidentally. Upserts insert when no match. Inspect filters and matched counts before destructive operations.

Useful operators: $set, $unset, $inc, $min, $max, $currentDate, $push, $addToSet, $pull, and $setOnInsert. Atomic operators avoid application-side read/modify/write races. In Node, await driver operations and handle duplicate-key, network, timeout, and validation errors. Reuse a MongoClient per process.

**Practice:** insert a book with two tags, add a third tag without duplicates, and increment stock. Explain concurrent increments.

