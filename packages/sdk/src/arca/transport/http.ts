import type { IncomingMessage } from 'node:http';
import { type Agent, request as httpsRequest } from 'node:https';

import { ArcaError } from './errors.js';
import { splitMultipart } from './multipart.js';

export interface HttpRequest {
  /** Para salir por un proxy. Sin él, cada pedido abre su conexión. */
  readonly agent?: Agent | undefined;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Corta la espera y la conexión. Quien llama se encarga de no pasarla en una emisión. */
  readonly signal?: AbortSignal | undefined;
  /** Para el pedido entero, no por inactividad: una respuesta que gotea también vence. */
  readonly timeoutMs: number;
  readonly url: string;
  readonly withoutDhe: boolean;
}

export interface HttpAnswer {
  /** Las partes que acompañan al XML, por su identificador. */
  readonly attachments: ReadonlyMap<string, Buffer>;
  readonly body: string;
  /** La hora del servidor, si la mandó. */
  readonly date: string | undefined;
  readonly status: number;
}

/** La tabla más grande de ARCA no llega a 1 MB. */
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;

/**
 * wsfe y wsfex de producción prefieren DHE con una clave de 1024 bits, que OpenSSL rechaza donde usa SECLEVEL=2
 * (Debian y otras). Sin DHE negocian otra suite. Va en cada conexión y no en `tls.DEFAULT_CIPHERS`, que es de todo el
 * proceso de quien usa el SDK.
 */
const CIPHERS_WITHOUT_DHE = 'DEFAULT:!DHE';

/**
 * Nunca falla por el texto: un byte mal codificado en una observación no puede tapar el CAE que viene al lado.
 */
function decodeBody(body: Buffer, contentType: string): string {
  const declared =
    /charset="?([\w-]+)/i.exec(contentType)?.[1] ??
    /^<\?xml[^>]*encoding=["']([\w-]+)/.exec(body.toString('latin1', 0, 200))?.[1];

  try {
    return new TextDecoder(declared ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** Un `POST` a ARCA. No reintenta ni sigue redirecciones. */
export async function postXml(options: HttpRequest): Promise<HttpAnswer> {
  const { agent = false, body, headers, signal, timeoutMs, url, withoutDhe } = options;

  if (!url.startsWith('https://')) {
    throw new ArcaError('ENTRADA_INVALIDA', 'La dirección del servicio tiene que empezar con https://.', {
      enviado: false,
    });
  }

  if (signal?.aborted) {
    throw new ArcaError('CONSULTA_CANCELADA', 'Se canceló la consulta a ARCA.', {
      causa: signal.reason,
      enviado: false,
    });
  }

  return new Promise<HttpAnswer>((resolve, reject) => {
    // Solo es falso si vimos que la conexión no terminó de abrirse: ante la duda, el pedido pudo llegar.
    let sent = true;
    let status: number | undefined;

    const request = httpsRequest(url, {
      // Sin conexiones compartidas: wscdc y wsfe viven en el mismo servidor, y por una que abrió wsfe ARCA le contesta
      // a wscdc una página de error.
      agent,
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      method: 'POST',
      ...(withoutDhe ? { ciphers: CIPHERS_WITHOUT_DHE } : {}),
    });

    const settle = (finish: () => void): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      finish();
    };
    // Lo primero que pasa gana: lo que llega después de cortar, como el error de la conexión, no cambia el resultado.
    const fail = (codigo: ConstructorParameters<typeof ArcaError>[0], mensaje: string, causa?: unknown): void => {
      settle(() => {
        reject(new ArcaError(codigo, mensaje, { causa, enviado: sent, estadoHttp: status }));
      });
      request.destroy();
    };
    const cancel = (): void => {
      fail('CONSULTA_CANCELADA', 'Se canceló la consulta a ARCA.', signal?.reason);
    };
    const timer = setTimeout(() => {
      fail('PLAZO_VENCIDO', `ARCA no contestó en ${timeoutMs / 1000} segundos.`);
    }, timeoutMs);

    signal?.addEventListener('abort', cancel, { once: true });

    const readAnswer = (answer: IncomingMessage): void => {
      const chunks: Buffer[] = [];
      let size = 0;

      status = answer.statusCode;
      answer.on('data', (chunk: Buffer) => {
        size += chunk.length;

        if (size > MAX_ANSWER_BYTES) {
          fail('RESPUESTA_ILEGIBLE', 'La respuesta de ARCA es demasiado grande.');
        } else {
          chunks.push(chunk);
        }
      });
      answer.on('error', (error) => {
        fail('SIN_CONEXION', 'Se cortó la conexión mientras ARCA contestaba.', error);
      });
      answer.on('end', () => {
        settle(() => {
          const contentType = answer.headers['content-type'] ?? '';
          const content = Buffer.concat(chunks);
          const { attachments, root } = splitMultipart(content, contentType) ?? {
            attachments: new Map<string, Buffer>(),
            root: { body: content, contentType },
          };

          resolve({
            attachments,
            body: decodeBody(root.body, root.contentType),
            date: answer.headers.date,
            status: status ?? 0,
          });
        });
      });
    };

    request.on('socket', (socket) => {
      if (socket.connecting) {
        sent = false;
        // Hasta acá Node guarda el pedido; desde acá lo manda.
        socket.once('secureConnect', () => {
          sent = true;
        });
      }
    });
    request.on('response', readAnswer);
    request.on('error', (error) => {
      fail('SIN_CONEXION', sent ? 'Se cortó la conexión con ARCA.' : 'No se pudo conectar con ARCA.', error);
    });
    request.end(body);
  });
}
