import type { ReadOnlyArcaServices } from '../../arca/services/create-services.js';
import type { QueryOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { createRegistry, type Persona } from '../registry/registry.js';

import { type Constatacion, constatar } from './check.js';
import { type ComprobanteQr, leerQr } from './qr.js';

/** Un dato que no se pudo revisar no dice nada: `error` cuenta por qué. */
type Revision<Servicio extends string, Datos> =
  | (Datos & { readonly revisado: true; readonly servicio: Servicio })
  | { readonly error: ArcaError; readonly revisado: false; readonly servicio: Servicio };

/** Lo que dice ARCA de una factura y de quien la hizo. Son hechos: no dice si conviene pagarla. */
export interface RevisionFactura {
  /** Si el emisor está en la base de facturas apócrifas. Las fechas y el texto, como los manda ARCA. */
  readonly apocrifo: Revision<
    'wsapoc',
    {
      readonly figura: boolean;
      readonly publicaciones: readonly {
        readonly descripcion?: string;
        readonly detectado?: string;
        readonly publicado?: string;
      }[];
    }
  >;
  /** Si ARCA autorizó el comprobante, y si no, qué dato no coincide. */
  readonly autorizacion: Revision<'wscdc', { readonly coincide: boolean; readonly motivos: Constatacion['motivos'] }>;
  readonly comprobante: ComprobanteQr;
  /** `persona` falta si el CUIT no está en el padrón. */
  readonly emisor: Revision<'ws_sr_constancia_inscripcion', { readonly persona?: Persona }>;
}

const failed = (mensaje: string): ArcaError => new ArcaError('ERROR_ARCA', mensaje, { enviado: true });

async function review<Servicio extends string, Datos extends object>(
  servicio: Servicio,
  query: Promise<Datos>,
): Promise<Revision<Servicio, Datos>> {
  try {
    return { ...(await query), revisado: true, servicio };
  } catch (error) {
    if (!(error instanceof ArcaError)) throw error;

    return { error, revisado: false, servicio };
  }
}

async function checkVoucher(
  arca: Pick<ReadOnlyArcaServices, 'wscdc'>,
  comprobante: ComprobanteQr,
  opciones: QueryOptions,
) {
  const { estado, motivos } = await constatar(arca, comprobante, opciones);

  if (estado === 'sin revisar') {
    const detail = motivos.map(({ codigo, mensaje }) => `${codigo} ${mensaje}`).join('; ');

    throw failed(`ARCA no aceptó la consulta del comprobante${detail ? `: ${detail}` : '.'}`);
  }

  return { coincide: estado === 'autorizado', motivos };
}

/** En `codigo`, 0 es que la consulta anduvo (manual de WSAPOC v1.0.9). */
async function checkApocryphal({ wsapoc }: Pick<ReadOnlyArcaServices, 'wsapoc'>, cuit: string, opciones: QueryOptions) {
  const { GetPublicacionAPOCResult: answer } = await wsapoc.GetPublicacionAPOC({ cuit: Number(cuit) }, opciones);
  const rows = (answer?.resultados?.PublicacionAPOC ?? []).filter(({ Cuit }) => String(Cuit) === cuit);

  if (rows.length === 0 && (answer?.codigo === undefined || !/^\s*0+\s*$/.test(answer.codigo))) {
    throw failed(
      `ARCA no contestó si es apócrifo: ${answer?.codigo ?? 'sin código'} ${answer?.descripcion ?? ''}`.trim(),
    );
  }

  return {
    figura: rows.length > 0,
    publicaciones: rows.map(({ Descripcion, FechaCondicion, FechaPublicacion }) => ({
      ...(Descripcion ? { descripcion: Descripcion } : {}),
      ...(FechaCondicion ? { detectado: FechaCondicion } : {}),
      ...(FechaPublicacion ? { publicado: FechaPublicacion } : {}),
    })),
  };
}

/**
 * Junta lo que ARCA sabe de una factura que te dieron, desde sus datos o el enlace de su QR. Si un servicio falla o el
 * certificado no está autorizado, esa parte queda sin revisar y las demás salen igual.
 */
export async function revisarFactura(
  arca: Pick<ReadOnlyArcaServices, 'ws_sr_constancia_inscripcion' | 'ws_sr_padron_a13' | 'wsapoc' | 'wscdc'>,
  comprobante: ComprobanteQr | string,
  opciones: QueryOptions = {},
): Promise<RevisionFactura> {
  const data = typeof comprobante === 'string' ? leerQr(comprobante) : comprobante;
  const findIssuer = async () => {
    const persona = await createRegistry(arca).consultar(data.cuit, opciones);

    return persona ? { persona } : {};
  };
  const [autorizacion, emisor, apocrifo] = await Promise.all([
    review('wscdc', checkVoucher(arca, data, opciones)),
    review('ws_sr_constancia_inscripcion', findIssuer()),
    review('wsapoc', checkApocryphal(arca, data.cuit, opciones)),
  ]);

  return { apocrifo, autorizacion, comprobante: data, emisor };
}
