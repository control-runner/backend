import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { MongoNetworkError, type Collection } from 'mongodb';
import { createApp } from '../src/createApp.js';
import type { Brand } from '../src/features/brands/domain/brand.js';
import {
  createMongoBrandRepository,
  type BrandDocument,
} from '../src/features/brands/infrastructure/mongoBrandRepository.js';
import {
  createMongoProfileRepository,
  type ProfileDocument,
} from '../src/features/devices/infrastructure/mongoProfileRepository.js';
import { seedBrands } from '../src/features/brands/infrastructure/seedBrands.js';

const ROKU: Brand = {
  id: 'roku',
  name: 'Roku',
  protocol: 'roku-ecp',
  port: 8060,
};
const ALLOWED_ORIGIN = 'http://localhost:8081';

function appWith(list: () => Promise<Brand[]>) {
  return createApp({
    brandRepository: { list },
    profileRepository: createMongoProfileRepository(
      {} as Collection<ProfileDocument>,
    ),
    getUserId: () => Promise.resolve(null),
    handleAuth: () => Promise.resolve(new Response()),
    corsOrigins: [ALLOWED_ORIGIN],
  });
}

function appWithDocuments(documents: object[]) {
  const find = mock(() => documents);
  const collection = { find } as unknown as Collection<BrandDocument>;
  const repository = createMongoBrandRepository(collection);
  return { app: appWith(() => repository.list()), find };
}

afterEach(() => {
  mock.restore();
});

describe('GET /api/brands', () => {
  it('AC1: devuelve Roku solo con id, nombre, protocolo y puerto', async () => {
    const { id, ...fields } = ROKU;
    const { app, find } = appWithDocuments([
      { _id: id, ...fields, internal: 'no exponer' },
    ]);

    const response = await app.request('/api/brands');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ brands: [ROKU] });
    expect(find).toHaveBeenCalledWith(
      {},
      { projection: { name: 1, protocol: 1, port: 1 } },
    );
  });

  it('AC2: devuelve una lista vacía si el catálogo está vacío', async () => {
    const response = await appWithDocuments([]).app.request('/api/brands');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ brands: [] });
  });

  it('AC3: responde 503 genérico sin filtrar la URI si Mongo no responde', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    const app = appWith(() =>
      Promise.reject(new MongoNetworkError('mongodb://user:secret@host')),
    );

    const response = await app.request('/api/brands');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Servicio no disponible' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
  });

  it('edge: responde 500 genérico ante un error inesperado', async () => {
    spyOn(console, 'error').mockImplementation(() => {});
    const app = appWith(() => Promise.reject(new Error('detalle interno')));

    const response = await app.request('/api/brands');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Error interno' });
  });

  it('AC5: permite CORS solo a los orígenes configurados', async () => {
    const app = appWith(() => Promise.resolve([]));
    const allowedOriginFor = async (origin: string) =>
      (
        await app.request('/api/brands', { headers: { Origin: origin } })
      ).headers.get('Access-Control-Allow-Origin');

    expect(await allowedOriginFor(ALLOWED_ORIGIN)).toBe(ALLOWED_ORIGIN);
    expect(await allowedOriginFor('https://otro.example')).toBeNull();
  });

  it('AC6: el límite de peticiones está activo en la API', async () => {
    const app = appWith(() => Promise.resolve([]));
    for (let i = 0; i < 60; i++) {
      expect((await app.request('/api/brands')).status).toBe(200);
    }
    expect((await app.request('/api/brands')).status).toBe(429);
  });
});

describe('seedBrands', () => {
  it('AC4: hace upsert de Roku por _id, sin insertar duplicados', async () => {
    const bulkWrite = mock(() => Promise.resolve());
    const { id, ...fields } = ROKU;

    const total = await seedBrands({
      bulkWrite,
    } as unknown as Collection<BrandDocument>);

    expect(total).toBe(1);
    expect(bulkWrite).toHaveBeenCalledWith([
      {
        updateOne: {
          filter: { _id: id },
          update: { $set: fields },
          upsert: true,
        },
      },
    ]);
  });
});
