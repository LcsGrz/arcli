import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { ArcaError } from '../transport/errors.js';

/** Lo que da WSAA. Con el ticket se entra a ARCA como el CUIT del certificado hasta que vence. */
export interface Ticket {
  readonly sign: string;
  readonly token: string;
  /** Fecha y hora ISO. */
  readonly vence: string;
}

/**
 * Dónde quedan los tickets. ARCA no da otro hasta que pasa un rato (en testing, 10 minutos), así que conviene uno que sobreviva al programa y
 * que compartan todos los que usan el mismo certificado. `clave` sirve como nombre de archivo.
 */
export interface TicketStore {
  guardar(clave: string, ticket: Ticket): Promise<void>;
  leer(clave: string): Promise<Ticket | undefined>;
}

/** Guarda los tickets en memoria. Al reiniciar el programa hay que entrar de nuevo. */
export function memoryTickets(): TicketStore {
  const tickets = new Map<string, Ticket>();

  return {
    guardar: async (clave, ticket) => {
      tickets.set(clave, ticket);
    },
    leer: async (clave) => tickets.get(clave),
  };
}

export interface FileTicketsOptions {
  readonly carpeta: string;
  /** 32 bytes. Con ella los tickets se guardan cifrados (AES-256-GCM); cambiarla los deja sin leer. */
  readonly claveDeCifrado?: Uint8Array;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;
/** En Windows, un antivirus u otro programa que usa el archivo lo traba un momento. */
const LOCKED_ATTEMPTS = 10;
const LOCKED_PAUSE_MS = 50;

function isTicket(value: unknown): value is Ticket {
  const { sign, token, vence } = (typeof value === 'object' && value !== null ? value : {}) as Partial<
    Record<keyof Ticket, unknown>
  >;

  return typeof sign === 'string' && typeof token === 'string' && typeof vence === 'string';
}

function encrypt(text: string, key: Uint8Array): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const content = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);

  return Buffer.concat([iv, cipher.getAuthTag(), content]);
}

function decrypt(bytes: Buffer, key: Uint8Array): string {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });

  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));

  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
}

const codeOf = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : undefined);

async function whileLocked<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const code = codeOf(error);

      if (attempt >= LOCKED_ATTEMPTS || (code !== 'EACCES' && code !== 'EBUSY' && code !== 'EPERM')) {
        throw error;
      }

      await wait(LOCKED_PAUSE_MS);
    }
  }
}

/**
 * Un archivo por ticket, solo para el dueño. Escribe un temporal y lo renombra: si el programa se corta en el medio, el
 * ticket anterior queda entero.
 */
export function fileTickets({ carpeta, claveDeCifrado }: FileTicketsOptions): TicketStore {
  if (claveDeCifrado && claveDeCifrado.length !== 32) {
    throw new ArcaError('ENTRADA_INVALIDA', 'La clave de cifrado de los tickets tiene que ser de 32 bytes.', {
      enviado: false,
    });
  }

  const pathOf = (clave: string): string => join(carpeta, `${clave}.${claveDeCifrado ? 'cifrado' : 'json'}`);

  return {
    guardar: async (clave, ticket) => {
      const path = pathOf(clave);
      const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
      const text = JSON.stringify(ticket);

      await mkdir(carpeta, { mode: 0o700, recursive: true });

      try {
        await writeFile(temporary, claveDeCifrado ? encrypt(text, claveDeCifrado) : text, { flag: 'wx', mode: 0o600 });
        await whileLocked(async () => rename(temporary, path));
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);

        throw error;
      }
    },
    leer: async (clave) => {
      let bytes: Buffer;

      try {
        bytes = await whileLocked(async () => readFile(pathOf(clave)));
      } catch (error) {
        if (codeOf(error) === 'ENOENT') return undefined;

        // Está y no se puede abrir, por ejemplo porque es de otro usuario: pedir otro no lo arregla.
        throw error;
      }

      // Uno roto o cifrado con otra clave es como no tenerlo: se pide otro.
      try {
        const ticket: unknown = JSON.parse(claveDeCifrado ? decrypt(bytes, claveDeCifrado) : bytes.toString('utf8'));

        return isTicket(ticket) ? ticket : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
