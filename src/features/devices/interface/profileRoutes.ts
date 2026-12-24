import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { saveProfile } from '../application/saveProfile.js';
import type { ProfileRepository } from '../domain/profile.js';
import { profileBodySchema, profileParamsSchema } from './profileSchema.js';

/** Id del usuario de la sesión, o null si no hay una válida. */
export type GetUserId = (headers: Headers) => Promise<string | null>;

export function profileRoutes(
  repository: ProfileRepository,
  getUserId: GetUserId,
) {
  const requireUser = createMiddleware<{ Variables: { userId: string } }>(
    async (c, next) => {
      const userId = await getUserId(c.req.raw.headers);
      if (!userId) return c.json({ error: 'Inicia sesión' }, 401);
      c.set('userId', userId);
      await next();
    },
  );
  const validParams = zValidator('param', profileParamsSchema, (result, c) => {
    if (!result.success) return c.json({ error: 'Datos inválidos' }, 400);
  });
  const validBody = zValidator('json', profileBodySchema, (result, c) => {
    if (!result.success) return c.json({ error: 'Datos inválidos' }, 400);
  });

  return new Hono<{ Variables: { userId: string } }>()
    .use(requireUser)
    .get('/', async (c) =>
      c.json({ profiles: await repository.list(c.get('userId')) }),
    )
    .put('/:id', validParams, validBody, async (c) => {
      const result = await saveProfile(repository, c.get('userId'), {
        id: c.req.valid('param').id,
        ...c.req.valid('json'),
      });
      switch (result.status) {
        case 'saved':
          return c.json({ version: result.version });
        case 'conflict':
          return c.json({ error: 'El perfil cambió en otro dispositivo' }, 409);
        case 'limit':
          return c.json({ error: 'Llegaste al máximo de perfiles' }, 422);
        case 'not-found':
          return c.json({ error: 'No encontrado' }, 404);
      }
    })
    .delete('/:id', validParams, async (c) =>
      (await repository.remove(c.get('userId'), c.req.valid('param').id))
        ? c.body(null, 204)
        : c.json({ error: 'No encontrado' }, 404),
    );
}
