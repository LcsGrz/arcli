import { createHash, type KeyObject } from 'node:crypto';
import type { Agent } from 'node:https';
import { setTimeout as wait } from 'node:timers/promises';

import { ArcaError, type ArcaErrorCode } from '../transport/errors.js';
import { type ArcaListener, withEvents } from '../transport/events.js';
import { callSoap } from '../transport/soap.js';
import { parseXml, type XmlElement } from '../transport/xml-reader.js';
import { writeXml } from '../transport/xml-writer.js';

import { assertNotExpired, type Credential, readCredential, signCms } from './credential.js';
import { memoryTickets, type Ticket, type TicketStore } from './ticket-store.js';

export type ArcaEnvironment = 'produccion' | 'testing';

export interface AccessOptions {
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada login en ARCA. Con un ticket guardado no hay login. */
  readonly alPedir?: ArcaListener;
  /** El `.crt` que dio ARCA, en PEM. */
  readonly certificado: string;
  /** La clave privada con la que se pidió el certificado, en PEM. Solo firma: no sale de este programa. */
  readonly clave: KeyObject | string;
  readonly entorno: ArcaEnvironment;
  /** Por defecto, en memoria: se pierden al terminar el programa, y ARCA no da otro enseguida. */
  readonly tickets?: TicketStore;
  /** Otra dirección de WSAA, para probar contra una ARCA simulada. */
  readonly urlLogin?: string;
}

const LOGIN_URL: Readonly<Record<ArcaEnvironment, string>> = {
  produccion: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
  testing: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
};
const LOGIN_NAMESPACE = 'http://wsaa.view.sua.dvadac.desein.afip.gov';
const LOGIN_TIMEOUT_MS = 60_000;
const MINUTE_MS = 60_000;
/** Lo que dura el pedido hacia cada lado de ahora: cubre un reloj corrido por minutos. */
const REQUEST_WINDOW_MS = 10 * MINUTE_MS;
/** Con menos que esto se pide otro: el ticket tiene que durar lo que tarda una emisión. */
const RENEW_BEFORE_MS = 5 * MINUTE_MS;
/** Cuánto se espera a que otro programa termine de guardar el ticket que ARCA le acaba de dar. */
const OTHER_PROCESS = { attempts: 10, pauseMs: 300 } as const;
const SERVICE_NAME = /^[\w-]{1,64}$/;

/** Los errores de WSAA (manual de WSAA, "Códigos de error") que tienen un código propio. */
const LOGIN_FAULTS: Readonly<Record<string, readonly [codigo: ArcaErrorCode, mensaje: string]>> = {
  'cms.cert.expired': ['CERTIFICADO_VENCIDO', 'El certificado de ARCA venció: hay que sacar uno nuevo.'],
  'cms.cert.untrusted': [
    'CERTIFICADO_INVALIDO',
    'ARCA no reconoce el certificado en este entorno: los de testing y los de producción son distintos.',
  ],
  'coe.notAuthorized': [
    'SERVICIO_NO_AUTORIZADO',
    'El certificado no está autorizado a usar este servicio: hay que autorizarlo en ARCA.',
  ],
};
const ALREADY_AUTHENTICATED = 'coe.alreadyAuthenticated';
const WRONG_CLOCK = new Set(['xml.expirationTime.expired', 'xml.expirationTime.invalid', 'xml.generationTime.invalid']);

/** `ns1:coe.notAuthorized` → `coe.notAuthorized`. */
const faultCode = (error: unknown): string | undefined =>
  error instanceof ArcaError ? error.falla?.codigo.replace(/^.*:/, '') : undefined;

function find(element: XmlElement, name: string): string | undefined {
  for (const child of element.children) {
    const found = child.name === name ? child.text.trim() : find(child, name);

    if (found) {
      return found;
    }
  }

  return undefined;
}

/** La respuesta de `loginCms` es un XML adentro de un texto. */
function readTicket(answer: XmlElement): Ticket {
  const unreadable = new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó el login sin un ticket que se pueda leer.', {
    enviado: false,
  });
  let response: XmlElement;

  try {
    response = parseXml(find(answer, 'loginCmsReturn') ?? '');
  } catch {
    throw unreadable;
  }

  const sign = find(response, 'sign');
  const token = find(response, 'token');
  const expiration = Date.parse(find(response, 'expirationTime') ?? '');

  if (!sign || !token || Number.isNaN(expiration)) {
    throw unreadable;
  }

  return { sign, token, vence: new Date(expiration).toISOString() };
}

/** Los pedidos a WSAA en curso en todo el programa, aunque sean de dos `ArcaAccess` distintos. */
const requestsInFlight = new Map<string, Promise<Ticket>>();

/** Los tickets de quienes no pasan dónde guardarlos: los comparten todos los `ArcaAccess` que entran por la misma dirección. */
const defaultTickets = new Map<string, TicketStore>();

function sharedTickets(url: string): TicketStore {
  const store = defaultTickets.get(url) ?? memoryTickets();

  defaultTickets.set(url, store);

  return store;
}

/** El login en WSAA: un ticket por certificado, servicio y entorno. */
export class ArcaAccess {
  private readonly credential: Credential;
  /** De WSAA menos el de esta máquina. */
  private clockOffsetMs = 0;
  private readonly inFlight = new Map<string, Promise<Ticket>>();
  /** El último de cada servicio: sirve aunque no se haya podido guardar. */
  private readonly latest = new Map<string, Ticket>();
  private readonly store: TicketStore;

  public constructor(private readonly options: AccessOptions) {
    this.credential = readCredential(options.certificado, options.clave);
    this.store = options.tickets ?? sharedTickets(this.url);
  }

  /**
   * El ticket vigente del servicio, o uno nuevo. Los pedidos simultáneos comparten el login. Con `senal` se deja de
   * esperar, pero el login sigue y guarda su ticket: cortado, ARCA lo daría por entregado sin que nadie lo tenga.
   *
   * Sus errores llevan `enviado: false`: todavía no se le pidió nada al servicio.
   */
  public async ticket(servicio: string, { senal }: { readonly senal?: AbortSignal } = {}): Promise<Ticket> {
    if (!SERVICE_NAME.test(servicio)) {
      throw new ArcaError('ENTRADA_INVALIDA', 'El nombre del servicio no es válido.', { enviado: false });
    }

    let login = this.inFlight.get(servicio);

    if (!login) {
      login = this.obtain(servicio).finally(() => this.inFlight.delete(servicio));
      this.inFlight.set(servicio, login);
    }

    return senal ? abandonable(login, senal) : login;
  }

  public get entorno(): ArcaEnvironment {
    return this.options.entorno;
  }

  private now(): number {
    return Date.now() + this.clockOffsetMs;
  }

  /** Por el nombre del certificado y no por sus bytes: para ARCA, uno renovado sigue siendo el mismo. */
  private storeKey(servicio: string): string {
    const owner = createHash('sha256').update(this.credential.certificate.subject).digest('hex').slice(0, 16);

    return `${this.options.entorno}-${servicio}-${owner}`;
  }

  private async stored(servicio: string, minimumMs: number): Promise<Ticket | undefined> {
    const lasts = (ticket: Ticket | undefined): ticket is Ticket =>
      ticket !== undefined && Date.parse(ticket.vence) - this.now() > minimumMs;
    const latest = this.latest.get(servicio);

    if (lasts(latest)) {
      return latest;
    }

    let saved: Ticket | undefined;

    try {
      saved = await this.store.leer(this.storeKey(servicio));
    } catch (error) {
      // No se pide otro: si había uno vigente, ARCA no lo daría.
      throw new ArcaError('TICKETS_SIN_LEER', 'No se pudieron leer los tickets guardados.', {
        causa: error,
        enviado: false,
      });
    }

    if (!lasts(saved)) {
      return undefined;
    }

    // Queda a mano: una emisión larga no depende de volver a leerlo.
    this.latest.set(servicio, saved);

    return saved;
  }

  private async obtain(servicio: string): Promise<Ticket> {
    const current = await this.stored(servicio, RENEW_BEFORE_MS);

    if (current) {
      return current;
    }

    let ticket: Ticket;

    try {
      ticket = await this.requestShared(servicio);
    } catch (error) {
      if (faultCode(error) !== ALREADY_AUTHENTICATED) {
        throw error;
      }

      return this.fromOtherProcess(servicio);
    }

    this.latest.set(servicio, ticket);

    try {
      await this.store.guardar(this.storeKey(servicio), ticket);
    } catch {
      // El ticket sirve igual y ARCA no da otro enseguida: fallar acá dejaría sin poder entrar.
      process.emitWarning(
        `No se pudo guardar el ticket de ${servicio}. Este programa lo sigue usando; otro puede tener que esperar unos minutos para entrar.`,
        { code: 'ARCLI_TICKET_SIN_GUARDAR' },
      );
    }

    return ticket;
  }

  /** Hay un ticket vigente: lo sacó otro programa, que quizás todavía lo está guardando, o al nuestro le queda poco. */
  private async fromOtherProcess(servicio: string): Promise<Ticket> {
    for (let attempt = 1; attempt <= OTHER_PROCESS.attempts; attempt += 1) {
      const ticket = await this.stored(servicio, 0);

      if (ticket) {
        return ticket;
      }

      await wait(OTHER_PROCESS.pauseMs);
    }

    throw new ArcaError(
      'TICKET_EN_USO',
      'ARCA ya entregó un ticket para este certificado y servicio, y no está guardado acá. Usá el mismo lugar de tickets que el programa que lo pidió, o esperá unos minutos: ARCA no da otro enseguida.',
      { enviado: false },
    );
  }

  private async requestShared(servicio: string): Promise<Ticket> {
    const key = `${this.url}|${this.storeKey(servicio)}`;
    let request = requestsInFlight.get(key);

    if (!request) {
      request = withEvents(
        this.options.alPedir,
        { clase: 'login', entorno: this.entorno, operacion: 'loginCms', servicio },
        async () => this.request(servicio),
      ).finally(() => requestsInFlight.delete(key));
      requestsInFlight.set(key, request);
    }

    return request;
  }

  private get url(): string {
    return this.options.urlLogin ?? LOGIN_URL[this.options.entorno];
  }

  /** Si ARCA rechaza la hora, toma la de su respuesta y prueba una vez más. Un login repetido no hace daño. */
  private async request(servicio: string): Promise<Ticket> {
    let serverTime: number | undefined;
    const login = async (): Promise<Ticket> =>
      this.login(servicio, (date) => {
        serverTime = date.getTime();
      });

    try {
      return await login();
    } catch (error) {
      if (serverTime === undefined || !WRONG_CLOCK.has(faultCode(error) ?? '')) {
        throw error;
      }

      this.clockOffsetMs = serverTime - Date.now();

      return login();
    }
  }

  private async login(servicio: string, onServerDate: (date: Date) => void): Promise<Ticket> {
    const now = this.now();

    assertNotExpired(this.credential, new Date(now));

    const request = writeXml({
      attributes: { version: '1.0' },
      children: [
        {
          children: [
            { name: 'uniqueId', text: String(Math.floor(now / 1000)) },
            { name: 'generationTime', text: new Date(now - REQUEST_WINDOW_MS).toISOString() },
            { name: 'expirationTime', text: new Date(now + REQUEST_WINDOW_MS).toISOString() },
          ],
          name: 'header',
        },
        { name: 'service', text: servicio },
      ],
      name: 'loginTicketRequest',
    });

    try {
      const answer = await callSoap({
        action: '',
        body: {
          attributes: { 'xmlns:wsaa': LOGIN_NAMESPACE },
          children: [{ name: 'wsaa:in0', text: signCms(request, this.credential, new Date(now)).toString('base64') }],
          name: 'wsaa:loginCms',
        },
        endpoint: { soapVersion: '1.1', url: this.url },
        kind: 'write',
        onServerDate,
        timeoutMs: LOGIN_TIMEOUT_MS,
        ...(this.options.agente ? { agent: this.options.agente } : {}),
      });

      return readTicket(answer);
    } catch (error) {
      throw toLoginError(error);
    }
  }
}

function toLoginError(error: unknown): unknown {
  if (!(error instanceof ArcaError)) {
    return error;
  }

  const code = faultCode(error) ?? '';
  const [codigo, mensaje] = Object.hasOwn(LOGIN_FAULTS, code)
    ? (LOGIN_FAULTS[code] ?? [error.codigo, error.message])
    : [error.codigo, error.message];

  return new ArcaError(codigo, mensaje, {
    causa: error.cause,
    enviado: false,
    estadoHttp: error.estadoHttp,
    ...(error.falla ? { falla: error.falla } : {}),
  });
}

async function abandonable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const leave = (): void => {
      reject(
        new ArcaError('CONSULTA_CANCELADA', 'Se canceló la consulta a ARCA.', {
          causa: signal.reason,
          enviado: false,
        }),
      );
    };

    if (signal.aborted) {
      leave();
    }

    signal.addEventListener('abort', leave, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', leave);
    });
  });
}
