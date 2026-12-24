import { Hono } from 'hono';
import { listBrands } from '../application/listBrands.js';
import type { BrandRepository } from '../domain/brand.js';

export function brandRoutes(repository: BrandRepository): Hono {
  return new Hono().get('/', async (c) =>
    c.json({ brands: await listBrands(repository) }),
  );
}
