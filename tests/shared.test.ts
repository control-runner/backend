import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { loadEnv } from '../src/shared/env.js';
import { rateLimit } from '../src/shared/rateLimit.js';

describe('rateLimit', () => {
  it('AC6: bloquea la petición 61 por IP y se reinicia al minuto', async () => {
    let time = 0;
    const app = new Hono()
      .use(rateLimit(() => time))
      .get('/', (c) => c.text('ok'));
    const requestFrom = (ip: string) =>
      app.request('/', { headers: { 'x-real-ip': ip } });

    for (let i = 0; i < 60; i++) {
      expect((await requestFrom('1.1.1.1')).status).toBe(200);
    }
    const blocked = await requestFrom('1.1.1.1');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
    expect((await requestFrom('2.2.2.2')).status).toBe(200);

    time = 60_000;
    expect((await requestFrom('1.1.1.1')).status).toBe(200);
  });
});

describe('loadEnv', () => {
  const valid = {
    MONGODB_URI: 'mongodb://127.0.0.1:27017',
    MONGODB_DB: 'control_runner',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    BETTER_AUTH_URL: 'http://localhost:3000',
  };

  it('AC7: acepta configuración válida, también mongodb+srv', () => {
    expect(loadEnv(valid).CORS_ORIGINS).toEqual([]);
    const env = loadEnv({
      ...valid,
      MONGODB_URI: 'mongodb+srv://cluster.example',
      CORS_ORIGINS: 'http://a.example, https://b.example',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://a.example', 'https://b.example']);
  });

  it('AC7: nombra cada variable que falta', () => {
    expect(() => loadEnv({})).toThrow(
      'Configuración inválida: MONGODB_URI es obligatoria; MONGODB_DB es obligatoria',
    );
  });

  it('AC7: rechaza valores inválidos sin mostrarlos', () => {
    let message = '';
    try {
      loadEnv({ ...valid, MONGODB_URI: 'http://user:secret@host' });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('MONGODB_URI debe empezar con');
    expect(message).not.toContain('secret');
    expect(() => loadEnv({ ...valid, CORS_ORIGINS: '*' })).toThrow(
      'CORS_ORIGINS',
    );
  });

  it('AC7 (correo): el buzón es opcional en local y obligatorio con https', () => {
    expect(loadEnv({ ...valid, SMTP_USER: '' }).SMTP_USER).toBeUndefined();
    const https = { ...valid, BETTER_AUTH_URL: 'https://api.example' };
    expect(() => loadEnv(https)).toThrow(
      'SMTP_USER es obligatoria para enviar correos; SMTP_PASSWORD es obligatoria',
    );
    expect(() => loadEnv({ ...valid, SMTP_USER: 'a@example.com' })).toThrow(
      'SMTP_PASSWORD',
    );
    const env = loadEnv({
      ...https,
      SMTP_USER: 'a@example.com',
      SMTP_PASSWORD: 'secreta',
    });
    expect(env.SMTP_HOST).toBe('smtp.gmail.com');
  });
});
