import { MongoServerError, type Collection } from 'mongodb';
import type { Profile, ProfileRepository } from '../domain/profile.js';

export const PROFILES_COLLECTION = 'profiles';

export type ProfileDocument = Omit<Profile, 'id'> & {
  _id: Profile['id'];
  userId: string;
};

const DUPLICATE_KEY = 11000;

export function createMongoProfileRepository(
  collection: Collection<ProfileDocument>,
): ProfileRepository {
  async function conflictOrNotFound(userId: string, id: string) {
    const own = await collection.findOne(
      { _id: id, userId },
      { projection: { _id: 1 } },
    );
    return { status: own ? 'conflict' : 'not-found' } as const;
  }

  return {
    async list(userId) {
      const profiles: Profile[] = [];
      const cursor = collection.find(
        { userId },
        { projection: { name: 1, tvs: 1, version: 1 }, sort: { name: 1 } },
      );
      for await (const { _id, name, tvs, version } of cursor) {
        profiles.push({ id: _id, name, tvs, version });
      }
      return profiles;
    },

    count: (userId) => collection.countDocuments({ userId }),

    async create(userId, { id, name, tvs }) {
      try {
        await collection.insertOne({ _id: id, userId, name, tvs, version: 1 });
        return { status: 'saved', version: 1 };
      } catch (error) {
        if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
          return conflictOrNotFound(userId, id);
        }
        throw error;
      }
    },

    async update(userId, { id, name, tvs, version }) {
      const { matchedCount } = await collection.updateOne(
        { _id: id, userId, version },
        { $set: { name, tvs }, $inc: { version: 1 } },
      );
      return matchedCount === 1
        ? { status: 'saved', version: version + 1 }
        : conflictOrNotFound(userId, id);
    },

    async remove(userId, id) {
      const { deletedCount } = await collection.deleteOne({ _id: id, userId });
      return deletedCount === 1;
    },

    async removeAll(userId) {
      await collection.deleteMany({ userId });
    },
  };
}
