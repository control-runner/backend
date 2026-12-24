import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from 'bun:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { MongoServerError, type Collection } from 'mongodb';
import { createApp } from '../src/createApp.js';
import type { ProfileTv } from '../src/features/devices/domain/profile.js';
import {
  createMongoProfileRepository,
  type ProfileDocument,
} from '../src/features/devices/infrastructure/mongoProfileRepository.js';
import { createAuth } from '../src/shared/auth.js';
import type { Mail } from '../src/shared/mailer.js';

const PASSWORD = 'clave-segura-1';
const HOME_ID = '0b8f6a52-6f0e-4f0a-9f0c-2a1d5f1c7e01';
const tv = (id: string, isDefault = false): ProfileTv => ({
  id,
  brandId: 'roku',
  name: `TV ${id}`,
  host: '192.168.1.20',
  isDefault,
});

/** Tareas que la app deja tras responder, recibidas como lo hace Vercel. */
const background: Promise<unknown>[] = [];
const VERCEL_CONTEXT = Symbol.for('@vercel/request-context');
const globals = globalThis as Record<symbol, unknown>;
beforeAll(() => {
  globals[VERCEL_CONTEXT] = {
    get: () => ({
      waitUntil: (task: Promise<unknown>) => void background.push(task),
    }),
  };
});
afterAll(() => {
  Reflect.deleteProperty(globals, VERCEL_CONTEXT);
});

/** Colección en memoria: solo igualdad, que es lo único que usa el repositorio. */
function fakeCollection(documents: Map<string, ProfileDocument>) {
  const matching = (filter: Partial<ProfileDocument>) =>
    [...documents.values()].filter((doc) =>
      Object.entries(filter).every(
        ([key, value]) => doc[key as keyof ProfileDocument] === value,
      ),
    );
  const deleteAll = (found: ProfileDocument[]) => {
    for (const { _id } of found) documents.delete(_id);
    return Promise.resolve({ deletedCount: found.length });
  };
  return {
    find: matching,
    findOne: (filter: object) => Promise.resolve(matching(filter)[0] ?? null),
    countDocuments: (filter: object) =>
      Promise.resolve(matching(filter).length),
    insertOne: (doc: ProfileDocument) => {
      if (documents.has(doc._id)) {
        return Promise.reject(new MongoServerError({ code: 11000 }));
      }
      documents.set(doc._id, doc);
      return Promise.resolve();
    },
    updateOne: (filter: object, { $set }: { $set: object }) => {
      const doc = matching(filter)[0];
      if (doc) {
        documents.set(doc._id, { ...doc, ...$set, version: doc.version + 1 });
      }
      return Promise.resolve({ matchedCount: doc ? 1 : 0 });
    },
    deleteOne: (filter: object) => deleteAll(matching(filter).slice(0, 1)),
    deleteMany: (filter: object) => deleteAll(matching(filter)),
  } as unknown as Collection<ProfileDocument>;
}

function setUp() {
  const profiles = new Map<string, ProfileDocument>();
  const authDb: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
  };
  const profileRepository = createMongoProfileRepository(
    fakeCollection(profiles),
  );
  const mails: Mail[] = [];
  const mailbox = { down: false };
  const auth = createAuth({
    database: memoryAdapter(authDb),
    secret: 'x'.repeat(32),
    baseURL: 'http://localhost:3000',
    corsOrigins: [],
    deleteUserData: (userId) => profileRepository.removeAll(userId),
    sendMail: (mail) => {
      if (mailbox.down) {
        return Promise.reject(new Error('SMTP: AUTH respondió 535'));
      }
      mails.push(mail);
      return Promise.resolve();
    },
  });
  const app = createApp({
    brandRepository: { list: () => Promise.resolve([]) },
    profileRepository,
    getUserId: async (headers) =>
      (await auth.api.getSession({ headers }))?.user.id ?? null,
    handleAuth: (request) => auth.handler(request),
    corsOrigins: [],
  });

  let nextIp = 1;
  async function request(
    method: string,
    path: string,
    { body, cookie, ip }: { body?: unknown; cookie?: string; ip?: string } = {},
  ) {
    const response = await app.request(`http://localhost:3000/api${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        'x-real-ip': ip ?? `10.0.0.${nextIp++}`,
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    while (background.length > 0) await background.shift();
    return response;
  }
  const signIn = (email: string, password: string, ip?: string) =>
    request('POST', '/auth/sign-in/email', { body: { email, password }, ip });

  const register = (email: string, password = PASSWORD) =>
    request('POST', '/auth/sign-up/email', {
      body: { email, password, name: 'Ana' },
    });
  const lastCode = () => /\b\d{6}\b/.exec(mails.at(-1)?.text ?? '')?.[0] ?? '';
  const otp = (path: string, body: object) =>
    request('POST', `/auth/email-otp/${path}`, { body });

  async function signUp(email: string) {
    expect((await register(email)).status).toBe(200);
    const verified = await otp('verify-email', { email, otp: lastCode() });
    expect(verified.status).toBe(200);
    const response = await signIn(email, PASSWORD);
    expect(response.status).toBe(200);
    return response.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
  }
  const save = (
    cookie: string,
    { id = HOME_ID, ...body }: Record<string, unknown> = {},
  ) =>
    request('PUT', `/profiles/${String(id)}`, {
      cookie,
      body: { name: 'Casa', version: 0, tvs: [], ...body },
    });

  return {
    authDb,
    profiles,
    mails,
    mailbox,
    request,
    register,
    lastCode,
    otp,
    signIn,
    signUp,
    save,
  };
}

let api: ReturnType<typeof setUp>;
beforeEach(() => {
  api = setUp();
});
afterEach(() => {
  setSystemTime();
});

describe('cuentas', () => {
  it('AC1: registra e inicia sesión con correo y contraseña', async () => {
    await api.signUp('ana@example.com');
    const response = await api.signIn('ana@example.com', PASSWORD);
    expect(response.status).toBe(200);
    expect(JSON.stringify(api.authDb)).not.toContain(PASSWORD);
  });

  it('AC1: rechaza contraseñas de menos de 8 caracteres', async () => {
    const response = await api.request('POST', '/auth/sign-up/email', {
      body: { email: 'ana@example.com', password: '1234567', name: 'Ana' },
    });
    expect(response.status).toBe(400);
    expect(api.authDb.user).toEqual([]);
  });

  it('AC1: un inicio fallido no revela si el correo existe', async () => {
    await api.signUp('ana@example.com');
    const wrongPassword = await api.signIn('ana@example.com', 'otra-clave-1');
    const unknownEmail = await api.signIn('nadie@example.com', 'otra-clave-1');

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(await wrongPassword.text()).toBe(await unknownEmail.text());
  });

  it('AC6: eliminar la cuenta exige la contraseña correcta y borra todo', async () => {
    const ana = await api.signUp('ana@example.com');
    const luis = await api.signUp('luis@example.com');
    await api.save(ana);
    await api.save(luis, { id: crypto.randomUUID() });
    const remove = (body: object) =>
      api.request('POST', '/auth/delete-user', { cookie: ana, body });

    expect((await remove({})).status).toBe(400);
    expect((await remove({ password: 'incorrecta-1' })).status).toBe(400);
    expect(api.authDb.user).toHaveLength(2);
    expect(api.profiles.size).toBe(2);

    expect((await remove({ password: PASSWORD })).status).toBe(200);
    expect(api.authDb.user).toHaveLength(1);
    expect(api.authDb.session).toHaveLength(1);
    expect(api.authDb.account).toHaveLength(1);
    expect(api.profiles.size).toBe(1);
    expect(
      (await api.request('GET', '/profiles', { cookie: ana })).status,
    ).toBe(401);
  });

  it('AC7: limita los intentos repetidos desde una IP y no a las demás', async () => {
    await api.signUp('ana@example.com');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const response = await api.signIn(
        'ana@example.com',
        'otra-clave-1',
        '10.9.9.9',
      );
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(api.authDb.rateLimit?.length).toBeGreaterThan(0);
    expect((await api.signIn('ana@example.com', PASSWORD)).status).toBe(200);
  });
});

describe('códigos por correo', () => {
  const email = 'ana@example.com';
  const later = (ms: number) => setSystemTime(new Date(Date.now() + ms));
  const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

  it('AC1: sin confirmar el correo no se puede entrar', async () => {
    const response = await api.register(email);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(api.mails).toHaveLength(1);
    expect(api.mails[0]).toMatchObject({
      to: email,
      subject: 'Código para confirmar tu correo',
    });

    const blocked = await api.signIn(email, PASSWORD);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(api.authDb.session).toEqual([]);

    await api.otp('verify-email', { email, otp: api.lastCode() });
    expect((await api.signIn(email, PASSWORD)).status).toBe(200);
  });

  it('AC2: el código caduca a los 10 minutos', async () => {
    await api.register(email);
    later(10 * 60_000 + 1000);
    const response = await api.otp('verify-email', {
      email,
      otp: api.lastCode(),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'OTP_EXPIRED' });
  });

  it('AC2: el código sirve una sola vez', async () => {
    await api.register(email);
    const body = { email, otp: api.lastCode() };
    expect((await api.otp('verify-email', body)).status).toBe(200);
    expect((await api.otp('verify-email', body)).status).toBe(400);
  });

  it('AC2: tres fallos anulan el código y se puede pedir otro', async () => {
    await api.register(email);
    const code = api.lastCode();
    for (let i = 0; i < 3; i++) {
      await api.otp('verify-email', { email, otp: wrong(code) });
    }
    const exhausted = await api.otp('verify-email', { email, otp: code });
    expect(exhausted.status).toBe(403);

    later(61_000);
    const type = 'email-verification';
    await api.otp('send-verification-otp', { email, type });
    expect(api.mails).toHaveLength(2);
    const renewed = await api.otp('verify-email', {
      email,
      otp: api.lastCode(),
    });
    expect(renewed.status).toBe(200);
  });

  it('AC2: envía como máximo un código por minuto y correo, aunque cambie la IP', async () => {
    await api.register(email);
    const code = api.lastCode();
    const type = 'email-verification';
    for (const address of [email, 'ANA@example.com']) {
      const repeated = await api.otp('send-verification-otp', {
        email: address,
        type,
      });
      expect(await repeated.json()).toEqual({ success: true });
    }
    expect(api.mails).toHaveLength(1);
    expect((await api.otp('verify-email', { email, otp: code })).status).toBe(
      200,
    );
  });

  it('AC3: cambia la contraseña con el código y cierra las sesiones', async () => {
    const cookie = await api.signUp(email);
    await api.otp('request-password-reset', { email });
    expect(api.mails.at(-1)?.subject).toBe('Código para cambiar tu contraseña');
    const code = api.lastCode();
    const reset = (otp: string, password: string) =>
      api.otp('reset-password', { email, otp, password });

    expect((await reset(wrong(code), 'clave-nueva-2')).status).toBe(400);
    expect((await reset(code, 'corta')).status).toBe(400);
    expect((await api.signIn(email, PASSWORD)).status).toBe(200);

    expect((await reset(code, 'clave-nueva-2')).status).toBe(200);
    expect((await api.request('GET', '/profiles', { cookie })).status).toBe(
      401,
    );
    expect((await api.signIn(email, PASSWORD)).status).toBe(401);
    expect((await api.signIn(email, 'clave-nueva-2')).status).toBe(200);
  });

  it('AC4: la respuesta no revela si el correo tiene cuenta', async () => {
    await api.signUp(email);
    later(61_000);
    const unknown = 'nadie@example.com';
    const sent = api.mails.length;
    const type = 'email-verification';
    for (const [path, extra] of [
      ['request-password-reset', {}],
      ['send-verification-otp', { type }],
    ] as const) {
      const known = await api.otp(path, { email, ...extra });
      const missing = await api.otp(path, { email: unknown, ...extra });
      expect(missing.status).toBe(known.status);
      expect(await missing.text()).toBe(await known.text());
    }
    expect(api.mails.slice(sent).map(({ to }) => to)).toEqual([email, email]);

    const repeated = await api.register(email);
    const fresh = await api.register(unknown);
    expect(repeated.status).toBe(fresh.status);
    expect(await repeated.text()).toBe(await fresh.text());
  });

  it('AC4: no hay acceso con código en lugar de contraseña', async () => {
    await api.signUp(email);
    const sent = api.mails.length;
    const requested = await api.otp('send-verification-otp', {
      email,
      type: 'sign-in',
    });
    expect(requested.status).toBe(400);
    const response = await api.request('POST', '/auth/sign-in/email-otp', {
      body: { email, otp: '123456' },
    });
    expect(response.status).toBe(404);
    expect(api.mails).toHaveLength(sent);
  });

  it('AC5: el código no se guarda legible', async () => {
    await api.register(email);
    expect(api.authDb.verification).toHaveLength(1);
    const { value } = api.authDb.verification?.[0] as { value: string };
    expect(value).not.toContain(api.lastCode());
    expect(value).toMatch(/^[\w-]{43}:0$/);
  });

  it('AC6: si el correo falla, la cuenta queda creada y se puede reenviar', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      api.mailbox.down = true;
      expect((await api.register(email)).status).toBe(200);
      expect(log.mock.calls).toEqual([
        ['Correo no enviado: SMTP: AUTH respondió 535'],
      ]);
    } finally {
      log.mockRestore();
    }

    api.mailbox.down = false;
    later(61_000);
    const type = 'email-verification';
    await api.otp('send-verification-otp', { email, type });
    const verified = await api.otp('verify-email', {
      email,
      otp: api.lastCode(),
    });
    expect(verified.status).toBe(200);
  });
});

describe('perfiles', () => {
  it('AC2: responde 401 sin sesión o con una falsa', async () => {
    expect((await api.request('GET', '/profiles')).status).toBe(401);
    expect((await api.save('better-auth.session_token=falsa')).status).toBe(
      401,
    );
    expect((await api.request('DELETE', `/profiles/${HOME_ID}`)).status).toBe(
      401,
    );
    expect(api.profiles.size).toBe(0);
  });

  it('AC3: un usuario no ve, cambia ni borra perfiles ajenos', async () => {
    const ana = await api.signUp('ana@example.com');
    const luis = await api.signUp('luis@example.com');
    await api.save(ana, { tvs: [tv('a')] });

    const seen = await api.request('GET', '/profiles', { cookie: luis });
    expect(await seen.json()).toEqual({ profiles: [] });
    expect((await api.save(luis, { version: 0 })).status).toBe(404);
    expect((await api.save(luis, { version: 1 })).status).toBe(404);
    expect(
      (await api.request('DELETE', `/profiles/${HOME_ID}`, { cookie: luis }))
        .status,
    ).toBe(404);

    const own = await api.request('GET', '/profiles', { cookie: ana });
    expect(await own.json()).toEqual({
      profiles: [{ id: HOME_ID, name: 'Casa', tvs: [tv('a')], version: 1 }],
    });
  });

  it('AC4: crea, cambia y elimina perfiles con sus teles', async () => {
    const cookie = await api.signUp('ana@example.com');
    const created = await api.save(cookie, { tvs: [tv('a', true), tv('b')] });
    expect(await created.json()).toEqual({ version: 1 });
    const updated = await api.save(cookie, { name: 'Oficina', version: 1 });
    expect(await updated.json()).toEqual({ version: 2 });
    expect(api.profiles.get(HOME_ID)).toMatchObject({
      name: 'Oficina',
      tvs: [],
    });

    const removed = await api.request('DELETE', `/profiles/${HOME_ID}`, {
      cookie,
    });
    expect(removed.status).toBe(204);
    expect(api.profiles.size).toBe(0);
  });

  it('AC4: rechaza el perfil número 11', async () => {
    const cookie = await api.signUp('ana@example.com');
    for (let i = 0; i < 10; i++) {
      const response = await api.save(cookie, { id: crypto.randomUUID() });
      expect(response.status).toBe(200);
    }
    const extra = await api.save(cookie, { id: crypto.randomUUID() });
    expect(extra.status).toBe(422);
    expect(api.profiles.size).toBe(10);
  });

  it('AC4: rechaza datos inválidos', async () => {
    const cookie = await api.signUp('ana@example.com');
    const invalid: Record<string, unknown>[] = [
      { id: 'no-es-uuid' },
      { name: '  ' },
      { version: -1 },
      { tvs: [tv('a', true), tv('b', true)] },
      { tvs: [tv('a'), tv('a')] },
      { tvs: [{ ...tv('a'), host: 'example.com' }] },
      { tvs: Array.from({ length: 51 }, (_, i) => tv(String(i))) },
    ];
    for (const body of invalid) {
      expect((await api.save(cookie, body)).status).toBe(400);
    }
    expect((await api.save(cookie, { name: 'x'.repeat(70_000) })).status).toBe(
      413,
    );
    expect(api.profiles.size).toBe(0);
  });

  it('AC5: una versión vieja recibe 409 y no pisa el cambio del otro teléfono', async () => {
    const cookie = await api.signUp('ana@example.com');
    await api.save(cookie);
    await api.save(cookie, { name: 'Desde teléfono A', version: 1 });

    const stale = await api.save(cookie, {
      name: 'Desde teléfono B',
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect((await api.save(cookie)).status).toBe(409);
    expect(api.profiles.get(HOME_ID)?.name).toBe('Desde teléfono A');
  });
});
