import type { Agent } from 'node:https';

import type { ArcaAccess, ArcaEnvironment } from '../access/access.js';
import type { Ticket } from '../access/ticket-store.js';
import { ArcaError } from '../transport/errors.js';
import { type ArcaListener, withEvents } from '../transport/events.js';
import { callSoap, type SoapRequest } from '../transport/soap.js';
import type { XmlElement } from '../transport/xml-reader.js';
import type { XmlNode } from '../transport/xml-writer.js';

import { decodeAnswer, encodeRequest } from './codec.js';
import { type ArcaServices, DEFINITIONS } from './index.js';
import type { OperationDefinition, QueryOptions, ServiceDefinition } from './operation.js';

/** Hace el pedido y devuelve el elemento de la respuesta, como `callSoap`. */
export type ArcaSender = (
  pedido: SoapRequest,
  destino: { readonly operacion: string; readonly servicio: string },
) => Promise<XmlElement>;

export interface ServicesOptions {
  /** De dónde salen los tickets. Sin él solo andan las consultas de estado (`FEDummy`, `dummy`…). */
  readonly acceso?: Pick<ArcaAccess, 'entorno' | 'ticket'>;
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada pedido, sin sus datos. Lo que haga no afecta al pedido. */
  readonly alPedir?: ArcaListener;
  /** El CUIT que factura o consulta: el del certificado, u otro que lo haya autorizado. */
  readonly cuit?: number | string;
  /** Otras direcciones, para probar contra una ARCA simulada. */
  readonly direcciones?: Partial<Record<keyof ArcaServices, string>>;
  readonly entorno: ArcaEnvironment;
  /** Reemplaza la conexión con ARCA, para las pruebas. El login no pasa por acá: es de `acceso`. */
  readonly enviar?: ArcaSender;
  /** Con `true`, lo que emite, informa o acepta algo en ARCA falla antes de salir, y no figura en los tipos. */
  readonly soloLectura?: boolean;
}

type IsQuery<Operation> = Operation extends (...parameters: infer Parameters) => unknown
  ? 'senal' extends keyof NonNullable<Parameters[1]>
    ? true
    : false
  : false;

/** Los servicios sin las operaciones que cambian algo en ARCA. */
export type ReadOnlyArcaServices = {
  readonly [Service in keyof ArcaServices]: {
    readonly [
      Operation in keyof ArcaServices[Service] as IsQuery<ArcaServices[Service][Operation]> extends true
        ? Operation
        : never
    ]: ArcaServices[Service][Operation];
  };
};

/** El servidor de los servicios de facturación en producción negocia DHE con una clave débil (ver `withoutDhe`). */
const WEAK_DHE_HOST = 'servicios1.afip.gov.ar';

function invalid(mensaje: string): ArcaError {
  return new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
}

export function readCuit(cuit: number | string): string {
  const digits = String(cuit).replace(/[-\s]/g, '');

  if (!/^\d{11}$/.test(digits)) {
    throw invalid('El CUIT tiene que tener 11 números.');
  }

  return digits;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** El pedido con la credencial donde la quiere el servicio. Una que venga en el pedido se pisa. */
function withCredential(
  service: ServiceDefinition,
  { container, ...names }: NonNullable<OperationDefinition['credential']>,
  { request, type }: { readonly request: unknown; readonly type: string },
  { cuit, sign, token }: { readonly cuit: string; readonly sign: string; readonly token: string },
): unknown {
  if (!isRecord(request)) {
    throw invalid('El pedido tiene que ser un objeto.');
  }

  const containerType = service.types[type]?.find(({ name }) => name === container)?.reference;
  const field = service.types[containerType ?? type]?.find(({ name }) => name === names.cuit);
  const values = {
    // Algunos lo piden como texto; los demás, como número.
    ...(names.cuit === undefined ? {} : { [names.cuit]: field?.type === 'string' ? cuit : Number(cuit) }),
    [names.sign]: sign,
    [names.token]: token,
  };

  if (container === undefined) {
    return { ...request, ...values };
  }

  const own = request[container];

  return { ...request, [container]: { ...(isRecord(own) ? own : {}), ...values } };
}

async function buildBody(
  { acceso, cuit: configured }: ServicesOptions,
  service: ServiceDefinition,
  { credential, input }: OperationDefinition,
  request: unknown,
  senal: AbortSignal | undefined,
): Promise<XmlNode | undefined> {
  if (!input) {
    return undefined;
  }

  if (!credential) {
    return encodeRequest(service, input, request);
  }

  if (!acceso || configured === undefined) {
    throw invalid('Para esta operación hacen falta `acceso` y `cuit`.');
  }

  const cuit = readCuit(configured);
  const build = (ticket: Pick<Ticket, 'sign' | 'token'>): XmlNode =>
    encodeRequest(
      service,
      input,
      withCredential(service, credential, { request, type: input.type }, { cuit, ...ticket }),
    );

  // Primero sin ticket: un pedido mal armado falla antes de hablar con ARCA.
  build({ sign: '', token: '' });

  const { sign, token } = await acceso.ticket(service.name, senal ? { senal } : {});

  return build({ sign, token });
}

/** Un pedido a una operación, de los servicios que trae el SDK o de otro. */
export async function runOperation(
  options: ServicesOptions,
  service: ServiceDefinition,
  name: string,
  operation: OperationDefinition,
  request: unknown,
  { plazoMs, senal }: QueryOptions,
): Promise<Record<string, unknown>> {
  const { entorno } = options;
  const { kind, onlyIn, output } = operation;

  if (kind === 'write' && options.soloLectura) {
    throw new ArcaError('SOLO_LECTURA', `${name} cambia datos en ARCA, y estás en modo solo lectura.`, {
      enviado: false,
    });
  }

  if (onlyIn && onlyIn !== entorno) {
    throw invalid(`${name} de ${service.name} existe solo en ${onlyIn}, y estás en ${entorno}.`);
  }

  if (kind === 'write' && senal !== undefined) {
    throw invalid(`${name} no se puede cancelar: ARCA podría procesarlo igual.`);
  }

  const addresses: Readonly<Record<string, string | undefined>> = options.direcciones ?? {};
  const address = addresses[service.name] ?? service.url[entorno];
  const body = await buildBody(options, service, operation, request, senal);
  const details = {
    clase: kind === 'write' ? 'escritura' : 'consulta',
    entorno,
    operacion: name,
    servicio: service.name,
  } as const;
  const call: SoapRequest = {
    action: operation.action,
    ...(body ? { body } : {}),
    endpoint: {
      soapVersion: service.soapVersion,
      url: address,
      withoutDhe: new URL(address).hostname === WEAK_DHE_HOST,
    },
    ...(options.agente ? { agent: options.agente } : {}),
    ...(plazoMs === undefined ? {} : { timeoutMs: plazoMs }),
    ...(kind === 'write' ? { kind } : { kind, ...(senal ? { signal: senal } : {}) }),
  };
  const answer = await withEvents(options.alPedir, details, async () => {
    const element = await (options.enviar
      ? options.enviar(call, { operacion: name, servicio: service.name })
      : callSoap(call));

    if (output && element.name !== output.element) {
      throw new ArcaError('RESPUESTA_ILEGIBLE', `ARCA contestó otra cosa a ${name}.`, { enviado: true });
    }

    return element;
  });

  // Un servicio que el SDK no trae puede no declarar qué contesta: se entrega lo que vino, como texto.
  return decodeAnswer(service, output?.type ?? '', answer);
}

/**
 * Los servicios de ARCA tal como son: `servicios.wsfe.FECompUltimoAutorizado({ PtoVta: 1, CbteTipo: 11 })`. La
 * credencial la agrega el SDK. Lo que ARCA rechaza viene en la respuesta (`Errors`, `Observaciones`), no como error.
 */
export function createServices(options: ServicesOptions & { readonly soloLectura: true }): ReadOnlyArcaServices;
export function createServices(options: ServicesOptions): ArcaServices;
export function createServices(options: ServicesOptions): ArcaServices {
  if (options.acceso && options.acceso.entorno !== options.entorno) {
    throw invalid(`El acceso es de ${options.acceso.entorno} y los servicios, de ${options.entorno}.`);
  }

  const entries = Object.values(DEFINITIONS).map((service) => [
    service.name,
    Object.fromEntries(
      Object.entries(service.operations).map(([name, operation]) => [
        name,
        async (request: unknown = {}, extra: QueryOptions = {}) =>
          runOperation(options, service, name, operation, request, extra),
      ]),
    ),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las operaciones y sus tipos salen del mismo WSDL
  return Object.fromEntries(entries) as ArcaServices;
}
