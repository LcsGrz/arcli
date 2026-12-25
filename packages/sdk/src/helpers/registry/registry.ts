import type { ReadOnlyArcaServices } from '../../arca/services/create-services.js';
import type { Answer, QueryOptions } from '../../arca/services/operation.js';
import type { persona } from '../../arca/services/ws_sr_constancia_inscripcion/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { CondicionIva } from '../invoices/types.js';
import { isCuit } from '../validation/shape.js';

/** Lo que dice la constancia de inscripción. Un dato que ARCA no mandó, falta. */
export interface Persona {
  readonly actividades: readonly { readonly codigo: number; readonly descripcion: string }[];
  /** Problemas que informa la constancia, con las palabras de ARCA: por ejemplo, un domicilio sin confirmar. */
  readonly avisos: readonly string[];
  /** Falta si con sus impuestos no alcanza para saberla. No quiere decir que sea consumidor final. */
  readonly condicionIva?: CondicionIva;
  readonly cuit: string;
  readonly domicilio?: {
    readonly codigoPostal?: string;
    readonly direccion?: string;
    readonly localidad?: string;
    readonly provincia?: string;
  };
  /** Como lo dice ARCA: `ACTIVO`, `INACTIVO`. */
  readonly estado?: string;
  /** La razón social, o el apellido y el nombre. */
  readonly nombre?: string;
}

export interface Padron {
  /** Los datos de un CUIT, o `undefined` si no está en el padrón. */
  readonly consultar: (cuit: number | string, opciones?: QueryOptions) => Promise<Persona | undefined>;
  /** Los de varios, en el orden en que se pidieron. `persona` falta si ARCA no la devolvió. */
  readonly consultarVarios: (
    cuits: readonly (number | string)[],
    opciones?: QueryOptions,
  ) => Promise<readonly { readonly cuit: string; readonly persona?: Persona }[]>;
  /** Los CUIT o CUIL de un DNI: puede haber más de uno, o ninguno. Usa `ws_sr_padron_a13`. */
  readonly cuitsPorDni: (dni: number | string, opciones?: QueryOptions) => Promise<readonly string[]>;
}

const TAXES = { exempt: 32, iva: 30, monotributo: 20 } as const;
/** Lo que admite ARCA por pedido. */
const MAX_PER_REQUEST = 250;

type RawPersona = Answer<persona>;

const unreadable = (mensaje: string): ArcaError => new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { enviado: true });

function readCuit(cuit: number | string): string {
  const digits = String(cuit).replace(/[-.\s]/g, '');

  if (!isCuit(digits)) {
    throw new ArcaError('ENTRADA_INVALIDA', 'El CUIT no es válido.', { enviado: false });
  }

  return digits;
}

const present = <T extends object>(values: { readonly [Key in keyof T]: T[Key] | undefined }): Partial<T> =>
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- solo saca los que faltan
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== '')) as Partial<T>;

/** Con los impuestos activos. Sin ninguno que lo diga no se supone. */
function ivaConditionOf({ datosMonotributo, datosRegimenGeneral }: RawPersona): CondicionIva | undefined {
  const taxes = [...(datosRegimenGeneral?.impuesto ?? []), ...(datosMonotributo?.impuesto ?? [])];
  const has = (id: number): boolean =>
    taxes.some(({ estadoImpuesto = 'AC', idImpuesto }) => idImpuesto === id && estadoImpuesto === 'AC');

  if (datosMonotributo || has(TAXES.monotributo)) return 'monotributo';
  if (has(TAXES.iva)) return 'responsable inscripto';

  return has(TAXES.exempt) ? 'exento' : undefined;
}

function toPersona(cuit: string, raw: RawPersona): Persona {
  const { datosGenerales: general, datosMonotributo, datosRegimenGeneral, errorConstancia } = raw;
  const fullName = (source: { readonly apellido?: string | undefined; readonly nombre?: string | undefined } = {}) =>
    [source.apellido, source.nombre].filter(Boolean).join(' ');
  const { codPostal, descripcionProvincia, direccion, localidad } = general?.domicilioFiscal ?? {};
  // ARCA repite las mismas en los dos regímenes.
  const activities = new Map(
    [...(datosRegimenGeneral?.actividad ?? []), ...(datosMonotributo?.actividad ?? [])].flatMap(
      ({ descripcionActividad = '', idActividad }) =>
        idActividad === undefined ? [] : [[idActividad, descripcionActividad] as const],
    ),
  );

  return {
    actividades: [...activities].map(([codigo, descripcion]) => ({ codigo, descripcion })),
    avisos: errorConstancia?.error ?? [],
    cuit,
    ...present<Pick<Persona, 'condicionIva' | 'domicilio' | 'estado' | 'nombre'>>({
      condicionIva: ivaConditionOf(raw),
      domicilio: general?.domicilioFiscal
        ? present<NonNullable<Persona['domicilio']>>({
            codigoPostal: codPostal,
            direccion,
            localidad,
            provincia: descripcionProvincia,
          })
        : undefined,
      estado: general?.estadoClave,
      nombre: general?.razonSocial || fullName(general) || fullName(errorConstancia),
    }),
  };
}

/** El padrón contesta con un error SOAP cuando no encuentra a alguien. */
const isNotFound = (error: unknown): boolean =>
  error instanceof ArcaError && error.codigo === 'ERROR_SOAP' && /no existe/i.test(error.falla?.mensaje ?? '');

export function createRegistry({
  ws_sr_constancia_inscripcion: constancia,
  ws_sr_padron_a13: a13,
}: Pick<ReadOnlyArcaServices, 'ws_sr_constancia_inscripcion' | 'ws_sr_padron_a13'>): Padron {
  return {
    consultar: async (cuit, opciones = {}) => {
      const digits = readCuit(cuit);

      try {
        const { personaReturn } = await constancia.getPersona_v2({ idPersona: Number(digits) }, opciones);

        if (!personaReturn) {
          throw unreadable('El padrón contestó sin la persona ni un error.');
        }

        return toPersona(digits, personaReturn);
      } catch (error) {
        if (isNotFound(error)) return undefined;

        throw error;
      }
    },
    consultarVarios: async (cuits, opciones = {}) => {
      const digits = cuits.map(readCuit);
      const unique = [...new Set(digits)];
      const found = new Map<string, Persona>();

      for (let start = 0; start < unique.length; start += MAX_PER_REQUEST) {
        const { personaListReturn } = await constancia.getPersonaList_v2(
          { idPersona: unique.slice(start, start + MAX_PER_REQUEST).map(Number) },
          opciones,
        );

        if (!personaListReturn) throw unreadable('El padrón contestó sin la lista ni un error.');

        for (const raw of personaListReturn.persona) {
          const cuit = String(raw.datosGenerales?.idPersona ?? raw.errorConstancia?.idPersona ?? '');

          found.set(cuit, toPersona(cuit, raw));
        }
      }

      return digits.map((cuit) => {
        const persona = found.get(cuit);

        return { cuit, ...(persona ? { persona } : {}) };
      });
    },
    cuitsPorDni: async (dni, opciones = {}) => {
      const documento = String(dni).replace(/[-.\s]/g, '');

      if (!/^\d{6,8}$/.test(documento)) {
        throw new ArcaError('ENTRADA_INVALIDA', 'El DNI tiene que tener entre 6 y 8 números.', { enviado: false });
      }

      try {
        const { idPersonaListReturn } = await a13.getIdPersonaListByDocumento({ documento }, opciones);

        if (!idPersonaListReturn) throw unreadable('El padrón contestó sin la lista ni un error.');

        return idPersonaListReturn.idPersona.map(String);
      } catch (error) {
        if (isNotFound(error)) return [];

        throw error;
      }
    },
  };
}
