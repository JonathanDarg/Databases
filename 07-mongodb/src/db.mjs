import 'dotenv/config';
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
export const dbName = process.env.MONGODB_DB ?? 'mongodb_course';
export const client = new MongoClient(uri, { appName: 'mongodb-learning-lab' });

export async function withDb(work) {
  await client.connect();
  try {
    return await work(client.db(dbName));
  } finally {
    await client.close();
  }
}
