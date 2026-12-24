import { z } from 'zod';

/** Una variable vacía en `.env` cuenta como ausente. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const envSchema = z
  .object({
    MONGODB_URI: z
      .string({ error: 'es obligatoria' })
      .regex(/^mongodb(\+srv)?:\/\/.+/, {
        error: 'debe empezar con mongodb:// o mongodb+srv://',
      }),
    MONGODB_DB: z
      .string({ error: 'es obligatoria' })
      .min(1, { error: 'es obligatoria' }),
    BETTER_AUTH_SECRET: z
      .string({ error: 'es obligatoria' })
      .min(32, { error: 'debe tener al menos 32 caracteres' }),
    BETTER_AUTH_URL: z.url({
      protocol: /^https?$/,
      error: 'debe ser la URL http(s) del backend',
    }),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z.url({
            protocol: /^https?$/,
            error: 'debe ser una lista de URLs http(s) separadas por comas',
          }),
        ),
      ),
    SMTP_HOST: optionalText.transform((value) => value ?? 'smtp.gmail.com'),
    SMTP_USER: optionalText.pipe(
      z.email({ error: 'debe ser un correo' }).optional(),
    ),
    SMTP_PASSWORD: optionalText,
  })
  .superRefine((env, ctx) => {
    const needsMailbox =
      env.BETTER_AUTH_URL.startsWith('https:') ||
      !!env.SMTP_USER ||
      !!env.SMTP_PASSWORD;
    if (!needsMailbox) return;
    for (const name of ['SMTP_USER', 'SMTP_PASSWORD'] as const) {
      if (!env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'es obligatoria para enviar correos',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `${String(issue.path[0])} ${issue.message}`,
  );
  throw new Error(`Configuración inválida: ${problems.join('; ')}`);
}
