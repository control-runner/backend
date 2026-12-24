import { afterEach, expect, it, spyOn } from 'bun:test';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { createMailer, printMail } from '../src/shared/mailer.js';

const PASSWORD = 'clave-del-buzon';
const mail = {
  to: 'ana@example.com',
  subject: 'Código',
  text: `Tu código es: 123456\n.\n${'ñ'.repeat(100)}`,
};
let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** Servidor SMTP simulado; `replies` cambia la respuesta de un comando. */
async function startServer(replies: Record<string, string> = {}) {
  const received: string[] = [];
  const current = createServer((socket) => {
    let inData = false;
    let pending = '';
    socket.on('error', () => undefined);
    socket.write(replies.greeting ?? '220 listo\r\n');
    socket.setEncoding('utf8').on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\r\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        received.push(line);
        if (inData) {
          if (line !== '.') continue;
          inData = false;
          socket.write('250 aceptado\r\n');
          continue;
        }
        const name = line.split(/[ :]/)[0] ?? '';
        inData = name === 'DATA' && !replies.DATA;
        const defaults: Record<string, string> = {
          EHLO: '250-servidor\r\n250-SIZE 100\r\n250 AUTH PLAIN\r\n',
          AUTH: '235 ok\r\n',
          DATA: '354 sigue\r\n',
          QUIT: '221 adiós\r\n',
        };
        socket.write(replies[name] ?? defaults[name] ?? '250 ok\r\n');
      }
    });
  });
  server = current;
  await new Promise<void>((resolve) => {
    current.listen(0, '127.0.0.1', resolve);
  });
  const { port } = current.address() as AddressInfo;
  return { received, port };
}
const mailer = (port: number, timeoutMs?: number) =>
  createMailer({
    host: '127.0.0.1',
    user: 'app@example.com',
    password: PASSWORD,
    connect: () => connect(port, '127.0.0.1'),
    timeoutMs,
  });

it('AC1: entrega el correo con su asunto y texto intactos', async () => {
  const { received, port } = await startServer();
  await mailer(port)(mail);

  expect(received.slice(0, 5)).toEqual([
    'EHLO [127.0.0.1]',
    `AUTH PLAIN ${Buffer.from(`\0app@example.com\0${PASSWORD}`).toString('base64')}`,
    'MAIL FROM:<app@example.com>',
    'RCPT TO:<ana@example.com>',
    'DATA',
  ]);
  const body = received.slice(received.indexOf('') + 1, received.indexOf('.'));
  expect(Buffer.from(body.join(''), 'base64').toString()).toBe(mail.text);
  expect(received).toContain(
    `Subject: =?UTF-8?B?${Buffer.from(mail.subject).toString('base64')}?=`,
  );
});

it('AC5: sin TLS no envía nada legible', async () => {
  const { received, port } = await startServer();
  const send = createMailer({
    host: '127.0.0.1',
    user: 'app@example.com',
    password: PASSWORD,
    connect: () => connectTls({ host: '127.0.0.1', port }),
    timeoutMs: 1000,
  });
  expect(await send(mail).catch(() => 'falló')).toBe('falló');
  expect(received.join('\n')).not.toContain('AUTH');
});

it('AC5: rechaza destinatarios que inyectan comandos', async () => {
  const { received, port } = await startServer();
  const to = 'ana@example.com>\r\nRCPT TO:<otro@example.com';
  expect(mailer(port)({ ...mail, to })).rejects.toThrow('inválido');
  expect(received).toEqual([]);
});

it('AC6: un rechazo indica paso y código, sin datos privados', async () => {
  for (const [step, code] of [
    ['AUTH', '535'],
    ['RCPT', '550'],
    ['DATA', '554'],
  ] as const) {
    const { port } = await startServer({
      [step]: `${code} rechazado ana@example.com ${PASSWORD}\r\n`,
    });
    const error = await mailer(port)(mail).catch((cause: unknown) => cause);
    expect(String(error)).toBe(`Error: SMTP: ${step} respondió ${code}`);
    server?.close();
  }
});

it('AC6: no se queda esperando a un servidor mudo o apagado', async () => {
  const { port } = await startServer({ greeting: '' });
  const outcome = (send: Promise<void>) =>
    send.then(
      () => 'enviado',
      () => 'falló',
    );
  expect(await outcome(mailer(port, 50)(mail))).toBe('falló');
  await new Promise((resolve) => server?.close(resolve));
  expect(await outcome(mailer(port)(mail))).toBe('falló');
});

it('AC7: en local muestra el código en la terminal', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await printMail(mail);
    expect(String(log.mock.calls[0]?.[0])).toContain('123456');
  } finally {
    log.mockRestore();
  }
});
