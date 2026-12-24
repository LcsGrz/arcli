import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import { createSecureContext, TLSSocket } from 'node:tls';

export interface TestSmtpServer {
  close(): Promise<void>;
  /** Todo lo que recibió, en orden; lo que llegó antes de cifrar, con `sin cifrar: ` adelante. */
  readonly lines: readonly string[];
  readonly port: number;
}

interface TestSmtpOptions {
  readonly certificate: { readonly cert: string; readonly key: string };
  /** Cifrado desde el primer byte, como el 465. */
  readonly directTls?: boolean;
  /** Lo que contesta a un comando, en lugar de lo de siempre. `null`, no contesta; `corta`, cierra la conexión. */
  readonly replies?: Readonly<Record<string, string | null>>;
  readonly starttls?: boolean;
}

/** Un servidor de email mínimo en 127.0.0.1: acepta todo, salvo lo que diga `replies`. No manda nada a ningún lado. */
export async function startSmtpServer(options: TestSmtpOptions): Promise<TestSmtpServer> {
  const { certificate, directTls = false, replies = {}, starttls = true } = options;
  const lines: string[] = [];
  const sockets = new Set<Socket>();
  const secureContext = createSecureContext({ cert: certificate.cert, key: certificate.key });

  function secure(socket: Socket): TLSSocket {
    return new TLSSocket(socket, { isServer: true, secureContext });
  }

  function talk(socket: Socket, encrypted: boolean): void {
    let pending = '';
    let inData = false;

    const send = (command: string, reply: string) => {
      const answer = command in replies ? replies[command] : reply;

      if (answer === 'corta') {
        socket.destroy();
      } else if (answer) {
        socket.write(`${answer}\r\n`);
      }
    };

    const onLine = (line: string) => {
      lines.push(encrypted ? line : `sin cifrar: ${line}`);

      if (inData) {
        if (line === '.') {
          inData = false;
          send('FIN', '250 listo');
        }

        return;
      }

      const command = line.split(' ')[0]?.toUpperCase() ?? '';

      switch (command) {
        case 'EHLO':
          return send(
            command,
            ['250-prueba', ...(starttls && !encrypted ? ['250-STARTTLS'] : []), '250 AUTH PLAIN'].join('\r\n'),
          );
        case 'STARTTLS':
          send(command, '220 dale');
          socket.removeAllListeners('data');

          return talk(secure(socket), true);
        case 'AUTH':
          return send(command, '235 aceptado');
        case 'DATA':
          inData = true;

          return send(command, '354 dale');
        case 'QUIT':
          return send(command, '221 chau');
        default:
          return send(command, '250 ok');
      }
    };

    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      pending += chunk.toString();

      const complete = pending.split('\r\n');

      pending = complete.pop() ?? '';
      complete.forEach(onLine);
    });
  }

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);

    const conversation = directTls ? secure(socket) : socket;

    talk(conversation, directTls);

    if (replies['SALUDO'] !== null) {
      conversation.write('220 prueba\r\n');
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }

        server.close(() => resolve());
      }),
    lines,
    port: (server.address() as AddressInfo).port,
  };
}
