import { createHmac } from 'node:crypto';
import { expo } from '@better-auth/expo';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins/email-otp';
import type { SendMail } from './mailer.js';

const CODE_MINUTES = 10;
const RESEND_MS = 60_000;
const RESET_PATH = '/email-otp/request-password-reset';
const RESEND_PATH = '/email-otp/send-verification-otp';

interface AuthDependencies {
  database: BetterAuthOptions['database'];
  secret: string;
  baseURL: string;
  corsOrigins: string[];
  deleteUserData: (userId: string) => Promise<void>;
  sendMail: SendMail;
}

/** En Vercel mantiene viva la función hasta terminar; en local no hace falta. */
function runInBackground(task: Promise<unknown>) {
  const vercel = (globalThis as Record<symbol, unknown>)[
    Symbol.for('@vercel/request-context')
  ] as
    | {
        get?: () =>
          { waitUntil?: (task: Promise<unknown>) => void } | undefined;
      }
    | undefined;
  vercel?.get?.()?.waitUntil?.(task);
}

export function createAuth({
  database,
  secret,
  baseURL,
  corsOrigins,
  deleteUserData,
  sendMail,
}: AuthDependencies) {
  const isLocal = baseURL.startsWith('http://');

  function sendCode(email: string, code: string, isReset: boolean) {
    const purpose = isReset ? 'cambiar tu contraseña' : 'confirmar tu correo';
    return sendMail({
      to: email,
      subject: `Código para ${purpose}`,
      text: `Tu código de Control Runner para ${purpose} es: ${code}\n\nCaduca en ${CODE_MINUTES} minutos. Si no lo pediste, ignora este mensaje.`,
    }).catch((error: unknown) => {
      console.error(
        `Correo no enviado: ${error instanceof Error ? error.message : 'error'}`,
      );
    });
  }

  return betterAuth({
    database,
    secret,
    baseURL,
    trustedOrigins: [
      'controlrunner://',
      ...corsOrigins,
      ...(isLocal ? ['exp://', 'exp://**'] : []),
    ],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
    },
    disabledPaths: ['/sign-in/email-otp', '/forget-password/email-otp'],
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: (user) => deleteUserData(user.id),
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const { password, email, type } = (ctx.body ?? {}) as Record<
          string,
          unknown
        >;
        if (ctx.path === '/delete-user' && !password) {
          throw new APIError('BAD_REQUEST', {
            message: 'La contraseña es obligatoria',
          });
        }
        if (ctx.path !== RESET_PATH && ctx.path !== RESEND_PATH) return;
        if (ctx.path === RESEND_PATH && type !== 'email-verification') {
          throw new APIError('BAD_REQUEST', { message: 'Tipo inválido' });
        }
        if (typeof email !== 'string') return;
        const purpose =
          ctx.path === RESET_PATH ? 'forget-password' : 'email-verification';
        const last = await ctx.context.internalAdapter.findVerificationValue(
          `${purpose}-otp-${email.toLowerCase()}`,
        );
        if (last && Date.now() - last.createdAt.getTime() < RESEND_MS) {
          return ctx.json({ success: true });
        }
      }),
      after: createAuthMiddleware((ctx) => {
        const isSignUp =
          ctx.path === '/sign-up/email' &&
          !(ctx.context.returned instanceof APIError);
        return Promise.resolve(
          isSignUp ? ctx.json({ token: null }) : undefined,
        );
      }),
    },
    rateLimit: { enabled: true, storage: 'database' },
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-real-ip'] },
      backgroundTasks: { handler: runInBackground },
    },
    telemetry: { enabled: false },
    plugins: [
      expo(),
      emailOTP({
        expiresIn: CODE_MINUTES * 60,
        allowedAttempts: 3,
        disableSignUp: true,
        overrideDefaultEmailVerification: true,
        storeOTP: {
          hash: (code) =>
            Promise.resolve(
              createHmac('sha256', secret).update(code).digest('base64url'),
            ),
        },
        sendVerificationOTP: ({ email, otp, type }) =>
          sendCode(email, otp, type === 'forget-password'),
      }),
    ],
  });
}
