import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { MongoNetworkError, MongoServerSelectionError } from 'mongodb';
import type { BrandRepository } from './features/brands/domain/brand.js';
import { brandRoutes } from './features/brands/interface/brandRoutes.js';
import type { ProfileRepository } from './features/devices/domain/profile.js';
import {
  profileRoutes,
  type GetUserId,
} from './features/devices/interface/profileRoutes.js';
import { rateLimit } from './shared/rateLimit.js';

interface AppDependencies {
  brandRepository: BrandRepository;
  profileRepository: ProfileRepository;
  getUserId: GetUserId;
  handleAuth: (request: Request) => Promise<Response>;
  corsOrigins: string[];
}

export function createApp({
  brandRepository,
  profileRepository,
  getUserId,
  handleAuth,
  corsOrigins,
}: AppDependencies): Hono {
  const app = new Hono();

  app.use('/api/*', cors({ origin: corsOrigins }));
  app.use('/api/*', rateLimit());
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 64 * 1024,
      onError: (c) => c.json({ error: 'Petición demasiado grande' }, 413),
    }),
  );
  app.on(['GET', 'POST'], '/api/auth/*', (c) => handleAuth(c.req.raw));
  app.route('/api/brands', brandRoutes(brandRepository));
  app.route('/api/profiles', profileRoutes(profileRepository, getUserId));

  app.notFound((c) => c.json({ error: 'No encontrado' }, 404));
  app.onError((error, c) => {
    console.error(`${c.req.method} ${c.req.path}: ${error.name}`);
    const databaseDown =
      error instanceof MongoServerSelectionError ||
      error instanceof MongoNetworkError;
    return databaseDown
      ? c.json({ error: 'Servicio no disponible' }, 503)
      : c.json({ error: 'Error interno' }, 500);
  });

  return app;
}
