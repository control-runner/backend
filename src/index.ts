import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { createApp } from './createApp.js';
import {
  BRANDS_COLLECTION,
  createMongoBrandRepository,
  type BrandDocument,
} from './features/brands/infrastructure/mongoBrandRepository.js';
import {
  createMongoProfileRepository,
  PROFILES_COLLECTION,
  type ProfileDocument,
} from './features/devices/infrastructure/mongoProfileRepository.js';
import { createAuth } from './shared/auth.js';
import { loadEnv } from './shared/env.js';
import { createMailer, printMail } from './shared/mailer.js';
import { createMongoClient } from './shared/mongo.js';

const env = loadEnv(process.env);
const client = createMongoClient(env.MONGODB_URI);
const db = client.db(env.MONGODB_DB);

const profileRepository = createMongoProfileRepository(
  db.collection<ProfileDocument>(PROFILES_COLLECTION),
);
const auth = createAuth({
  database: mongodbAdapter(db, { client }),
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  corsOrigins: env.CORS_ORIGINS,
  deleteUserData: (userId) => profileRepository.removeAll(userId),
  sendMail:
    env.SMTP_USER && env.SMTP_PASSWORD
      ? createMailer({
          host: env.SMTP_HOST,
          user: env.SMTP_USER,
          password: env.SMTP_PASSWORD,
        })
      : printMail,
});

export default createApp({
  brandRepository: createMongoBrandRepository(
    db.collection<BrandDocument>(BRANDS_COLLECTION),
  ),
  profileRepository,
  getUserId: async (headers) =>
    (await auth.api.getSession({ headers }))?.user.id ?? null,
  handleAuth: (request) => auth.handler(request),
  corsOrigins: env.CORS_ORIGINS,
});
