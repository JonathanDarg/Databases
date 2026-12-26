import { withDb } from './db.mjs';

await withDb(async (db) => {
  await db.dropDatabase();
  const authors = db.collection('authors');
  const books = db.collection('books');
  const orders = db.collection('orders');
  const customers = db.collection('customers');

  const authorDocs = [
    { name: 'Mina Patel', country: 'US' },
    { name: 'Jon Bell', country: 'CA' },
    { name: 'Iris Chen', country: 'US' }
  ];
  const authorResult = await authors.insertMany(authorDocs);
  const ids = Object.values(authorResult.insertedIds);
  await books.insertMany([
    { title: 'Practical Data Design', authorId: ids[0], genre: 'technology', tags: ['data', 'design'], price: 38.5, stock: 12, publishedAt: new Date('2024-02-10'), active: true },
    { title: 'The Quiet Index', authorId: ids[1], genre: 'fiction', tags: ['mystery'], price: 24, stock: 5, publishedAt: new Date('2023-09-14'), active: true },
    { title: 'Signals and Streams', authorId: ids[2], genre: 'technology', tags: ['data', 'systems'], price: 42, stock: 8, publishedAt: new Date('2025-01-03'), active: true },
    { title: 'Paper Moons', authorId: ids[1], genre: 'fiction', tags: ['literary'], price: 19.95, stock: 0, publishedAt: new Date('2022-05-26'), active: false }
  ]);
  const customerResult = await customers.insertMany([
    { name: 'Alex Rivera', email: 'alex@example.test', tier: 'gold', createdAt: new Date('2025-01-01') },
    { name: 'Sam Okafor', email: 'sam@example.test', tier: 'standard', createdAt: new Date('2025-02-15') }
  ]);
  const customerIds = Object.values(customerResult.insertedIds);
  await orders.insertMany([
    { customerId: customerIds[0], status: 'paid', items: [{ sku: 'book-data-design', title: 'Practical Data Design', quantity: 1, unitPrice: 38.5 }], total: 38.5, createdAt: new Date('2025-03-01') },
    { customerId: customerIds[1], status: 'shipped', items: [{ sku: 'book-quiet-index', title: 'The Quiet Index', quantity: 2, unitPrice: 24 }], total: 48, createdAt: new Date('2025-03-02') }
  ]);
  console.log('Seeded bookstore database:', db.databaseName);
});
