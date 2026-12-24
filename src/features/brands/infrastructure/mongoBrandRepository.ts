import type { Collection } from 'mongodb';
import type { Brand, BrandRepository } from '../domain/brand.js';

export const BRANDS_COLLECTION = 'brands';

export type BrandDocument = Omit<Brand, 'id'> & { _id: Brand['id'] };

export function createMongoBrandRepository(
  collection: Pick<Collection<BrandDocument>, 'find'>,
): BrandRepository {
  return {
    async list() {
      const brands: Brand[] = [];
      const cursor = collection.find(
        {},
        { projection: { name: 1, protocol: 1, port: 1 } },
      );
      for await (const { _id, name, protocol, port } of cursor) {
        brands.push({ id: _id, name, protocol, port });
      }
      return brands;
    },
  };
}
