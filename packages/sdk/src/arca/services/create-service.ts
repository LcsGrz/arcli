import { ArcaError } from '../transport/errors.js';
import { parseXml } from '../transport/xml-reader.js';

import { runOperation, type ServicesOptions } from './create-services.js';
import type { QueryOptions, ServiceDefinition } from './operation.js';
import { readWsdl, toDefinition } from './wsdl.js';

export interface ServiceOptions extends Pick<
  ServicesOptions,
  'acceso' | 'agente' | 'alPedir' | 'cuit' | 'soloLectura'
> {
  /** Las operaciones que solo leen: se pueden cancelar y andan con `soloLectura`. Las demás se tratan como una emisión. */
  readonly consultas?: readonly string[];
  /** Si no es la que dice el WSDL. */
  readonly direccion?: string;
  /** El nombre con el que se pide el ticket, como `wslpg`. */
  readonly nombre: string;
  /** El contenido del WSDL del entorno que se usa, no su dirección. */
  readonly wsdl: string;
}

export interface ArcaService {
  /** Los campos y la respuesta son los del WSDL. La credencial la agrega el SDK. */
  readonly llamar: (operacion: string, pedido?: object, opciones?: QueryOptions) => Promise<Record<string, unknown>>;
  readonly operaciones: readonly string[];
}

function invalid(mensaje: string, causa?: unknown): ArcaError {
  return new ArcaError('ENTRADA_INVALIDA', mensaje, { causa, enviado: false });
}

function readDefinition({ consultas = [], direccion, nombre, wsdl }: ServiceOptions): ServiceDefinition {
  let parsed: ReturnType<typeof readWsdl>;

  try {
    parsed = readWsdl(parseXml(wsdl));
  } catch (error) {
    throw invalid(`No se puede leer el WSDL de ${nombre}: ${error instanceof Error ? error.message : ''}`, error);
  }

  const missing = consultas.find((name) => !Object.hasOwn(parsed.operations, name));
  const url = direccion ?? parsed.address;

  if (missing !== undefined) {
    throw invalid(`${nombre} no tiene la operación ${missing}.`);
  }

  if (url === undefined || !URL.canParse(url)) {
    throw invalid(`Falta la dirección de ${nombre}: pasala en \`direccion\`.`);
  }

  return toDefinition(parsed, {
    kindOf: (name) => (consultas.includes(name) ? 'query' : 'write'),
    name: nombre,
    url: { produccion: url, testing: url },
  });
}

/** Un servicio de ARCA que el SDK no trae, a partir de su WSDL. */
export function createService(options: ServiceOptions): ArcaService {
  const { acceso, agente, alPedir, cuit, nombre, soloLectura } = options;
  const service = readDefinition(options);
  const settings: ServicesOptions = {
    ...(acceso ? { acceso } : {}),
    ...(agente ? { agente } : {}),
    ...(alPedir ? { alPedir } : {}),
    ...(cuit === undefined ? {} : { cuit }),
    // Las dos direcciones son la misma: el entorno es el del WSDL.
    entorno: acceso?.entorno ?? 'testing',
    ...(soloLectura ? { soloLectura } : {}),
  };

  return {
    llamar: async (operacion, pedido = {}, opciones = {}) => {
      const operation = Object.hasOwn(service.operations, operacion) ? service.operations[operacion] : undefined;

      if (!operation) {
        throw invalid(`${nombre} no tiene la operación ${operacion}.`);
      }

      return runOperation(settings, service, operacion, operation, pedido, opciones);
    },
    operaciones: Object.keys(service.operations),
  };
}
