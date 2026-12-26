import { ObjectId } from 'mongodb';
import { withDb } from './db.mjs';

await withDb(async (db) => {
  const books = db.collection('books');
  console.log('Technology books:', await books.find(
    { genre: 'technology', price: { $lte: 40 }, tags: 'data' },
    { projection: { title: 1, price: 1, _id: 0 } }
  ).sort({ price: 1 }).toArray());

  await books.createIndex({ genre: 1, price: 1 });
  console.log('Explain:', (await books.find({ genre: 'fiction', price: { $lt: 30 } }).explain('executionStats')).executionStats);

  const report = await db.collection('orders').aggregate([
    { $unwind: '$items' },
    { $group: { _id: '$status', orderCount: { $sum: 1 }, revenue: { $sum: { $multiply: ['$items.quantity', '$items.unitPrice'] } } } },
    { $sort: { revenue: -1 } }
  ]).toArray();
  console.log('Revenue by status:', report);

  const customer = await db.collection('customers').findOne({ email: 'alex@example.test' });
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      await db.collection('orders').insertOne({ customerId: customer._id, status: 'paid', items: [], total: 0, createdAt: new Date() }, { session });
      await db.collection('audit').insertOne({ kind: 'order-created', customerId: customer._id, at: new Date() }, { session });
    });
  } finally {
    await session.endSession();
  }
  console.log('Transaction committed for customer', new ObjectId(customer._id).toHexString());
});
