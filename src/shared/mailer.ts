import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export type SendMail = (mail: Mail) => Promise<void>;

interface MailerOptions {
  host: string;
  user: string;
  password: string;
  connect?: () => Socket;
  timeoutMs?: number;
}

const base64 = (text: string) => Buffer.from(text).toString('base64');

function buildMessage(from: string, { to, subject, text }: Mail) {
  return [
    `From: Control Runner <${from}>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${base64(subject)}?=`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${from.split('@')[1]}>`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(base64(text).match(/.{1,76}/g) ?? []),
    '.',
  ].join('\r\n');
}

/**
 * Cliente SMTP mínimo sobre TLS. Sus errores llevan solo el paso y el código:
 * la respuesta del servidor puede incluir correos.
 */
export function createMailer({
  host,
  user,
  password,
  connect = () => connectTls({ host, port: 465, servername: host }),
  timeoutMs = 15_000,
}: MailerOptions): SendMail {
  return async (mail) => {
    if (/[\s<>]/.test(mail.to)) throw new Error('SMTP: destinatario inválido');

    const socket = connect().setEncoding('utf8');
    const timer = setTimeout(
      () => socket.destroy(new Error('SMTP: sin respuesta a tiempo')),
      timeoutMs,
    );
    const chunks = socket[Symbol.asyncIterator]() as AsyncIterator<string>;
    let received = '';

    async function expectCode(step: string, expected: string) {
      let reply = /^(\d{3}) .*\r?\n/m.exec(received);
      while (!reply) {
        const chunk = await chunks.next();
        if (chunk.done) throw new Error(`SMTP: conexión cerrada en ${step}`);
        received += chunk.value;
        reply = /^(\d{3}) .*\r?\n/m.exec(received);
      }
      received = received.slice(reply.index + reply[0].length);
      if (reply[1] !== expected) {
        throw new Error(`SMTP: ${step} respondió ${reply[1]}`);
      }
    }
    function command(step: string, line: string, expected: string) {
      socket.write(`${line}\r\n`);
      return expectCode(step, expected);
    }

    try {
      await expectCode('conexión', '220');
      await command('EHLO', 'EHLO [127.0.0.1]', '250');
      await command(
        'AUTH',
        `AUTH PLAIN ${base64(`\0${user}\0${password}`)}`,
        '235',
      );
      await command('MAIL', `MAIL FROM:<${user}>`, '250');
      await command('RCPT', `RCPT TO:<${mail.to}>`, '250');
      await command('DATA', 'DATA', '354');
      await command('mensaje', buildMessage(user, mail), '250');
      socket.end('QUIT\r\n');
    } finally {
      clearTimeout(timer);
      socket.destroySoon();
    }
  };
}

/** Solo para desarrollo: muestra el correo en la terminal. */
export const printMail: SendMail = ({ to, subject, text }) => {
  console.log(`\n[Correo de prueba] ${to}\n${subject}\n${text}\n`);
  return Promise.resolve();
};
