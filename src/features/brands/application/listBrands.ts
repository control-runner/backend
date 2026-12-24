import type { Brand, BrandRepository } from '../domain/brand.js';

export function listBrands(repository: BrandRepository): Promise<Brand[]> {
  return repository.list();
}
