import { z } from 'zod';
import { MAX_TVS } from '../domain/profile.js';

const tvSchema = z.object({
  id: z.string().min(1).max(64),
  brandId: z.literal('roku'),
  name: z.string().trim().min(1).max(100),
  host: z.ipv4(),
  isDefault: z.boolean(),
});

export const profileParamsSchema = z.object({ id: z.uuid() });

export const profileBodySchema = z.object({
  name: z.string().trim().min(1).max(40),
  version: z.int().min(0),
  tvs: z
    .array(tvSchema)
    .max(MAX_TVS)
    .refine(
      (tvs) =>
        new Set(tvs.map((tv) => `${tv.brandId}:${tv.id}`)).size === tvs.length,
      { error: 'TV repetida' },
    )
    .refine(
      (tvs) => {
        const defaults = tvs.filter((tv) => tv.isDefault);
        return (
          new Set(defaults.map((tv) => tv.brandId)).size === defaults.length
        );
      },
      { error: 'Solo una TV predeterminada por marca' },
    ),
});
