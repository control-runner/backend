import {
  BRANDS_COLLECTION,
  type BrandDocument,
} from './features/brands/infrastructure/mongoBrandRepository.js';
import { seedBrands } from './features/brands/infrastructure/seedBrands.js';
import {
  PROFILES_COLLECTION,
  type ProfileDocument,
} from './features/devices/infrastructure/mongoProfileRepository.js';
import { loadEnv } from './shared/env.js';
import { createMongoClient } from './shared/mongo.js';

const env = loadEnv(process.env);
const client = createMongoClient(env.MONGODB_URI);
try {
  const db = client.db(env.MONGODB_DB);
  const total = await seedBrands(
    db.collection<BrandDocument>(BRANDS_COLLECTION),
  );
  await db
    .collection<ProfileDocument>(PROFILES_COLLECTION)
    .createIndex({ userId: 1 });
  console.log(`Catálogo listo en ${env.MONGODB_DB}: ${total} marca(s)`);
} finally {
  await client.close();
}
