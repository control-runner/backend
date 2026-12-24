import type { Collection } from 'mongodb';
import type { Brand } from '../domain/brand.js';
import type { BrandDocument } from './mongoBrandRepository.js';

const BRAND_CATALOG: Brand[] = [
  { id: 'roku', name: 'Roku', protocol: 'roku-ecp', port: 8060 },
];

export async function seedBrands(
  collection: Pick<Collection<BrandDocument>, 'bulkWrite'>,
): Promise<number> {
  await collection.bulkWrite(
    BRAND_CATALOG.map(({ id, ...fields }) => ({
      updateOne: {
        filter: { _id: id },
        update: { $set: fields },
        upsert: true,
      },
    })),
  );
  return BRAND_CATALOG.length;
}
