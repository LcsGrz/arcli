import type { Answer, QueryOptions } from '../../arca/services/operation.js';
import type { ClsFEXGetCMPR } from '../../arca/services/wsfex/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { Importe } from '../amounts/amounts.js';
import { distribute, fromCents, multiply, readDecimal, toCents } from '../amounts/decimal.js';
import { nameOf } from '../invoices/mapping.js';
import type { IdentidadComprobante } from '../invoices/types.js';

import { EXPORT_CODES, KINDS, LANGUAGES } from './mapping.js';
import type { VentaExportacion } from './types.js';

export interface OpcionesAnulacionExportacion extends QueryOptions {
  /** Para anular una parte: cuánto, en la moneda del comprobante. Si falta, todo. */
  readonly importe?: Importe;
}

type Original = Answer<ClsFEXGetCMPR>;
type Consult = (comprobante: IdentidadComprobante, opciones: QueryOptions) => Promise<Original | undefined>;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const incomplete = (mensaje: string): ArcaError => new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { enviado: true });
const centsOf = (amount = 0): bigint => BigInt(Math.round(amount * 100));

function readItems({ Imp_total, Items }: Original, importe: Importe | undefined): VentaExportacion['items'] {
  const rows = Items?.Item ?? [];
  const weights = rows.map(({ Pro_total_item }) => centsOf(Pro_total_item));
  const total = weights.reduce((sum, cents) => sum + cents, 0n);

  if (weights.some((cents) => cents < 0n)) {
    throw invalid('El original tiene un renglón que resta, como un anticipo o una bonificación: armá la nota a mano.');
  }

  if (Imp_total === undefined || total === 0n || total !== centsOf(Imp_total)) {
    throw incomplete('Los ítems que mandó ARCA no suman el total del original.');
  }

  const part = importe === undefined ? total : toCents(readDecimal(importe, 'El importe a anular', 2));

  if (part === 0n || part > total) {
    throw invalid(`El importe a anular tiene que ser mayor que 0 y hasta ${fromCents(total)}, el total del original.`);
  }

  const parts = distribute(part, weights);

  return rows.flatMap((row, index) => {
    const { Pro_bonificacion = 0, Pro_codigo, Pro_ds = '', Pro_precio_uni = 0, Pro_qty = 0, Pro_umed } = row;
    const cents = parts[index] ?? 0n;

    if (cents === 0n) return [];

    const base = { ...(Pro_codigo ? { codigo: Pro_codigo } : {}), descripcion: Pro_ds };
    const full = toCents(multiply(readDecimal(Pro_precio_uni, 'El precio', 6), readDecimal(Pro_qty, 'La cantidad', 6)));

    // En una parte, o si ARCA aceptó el medio centavo para el otro lado, va un solo renglón por el importe justo.
    if (full - centsOf(Pro_bonificacion) !== cents) return [{ ...base, precio: fromCents(cents) }];

    return [
      {
        ...base,
        cantidad: Pro_qty,
        ...(Pro_bonificacion > 0 ? { descuento: { importe: Pro_bonificacion } } : {}),
        precio: Pro_precio_uni,
        ...(Pro_umed ? { unidad: Pro_umed } : {}),
      },
    ];
  });
}

function readClient(original: Original): VentaExportacion['cliente'] {
  const { Cliente: nombre, Cuit_pais_cliente, Domicilio_cliente: domicilio, Id_impositivo } = original;

  if (!nombre || !domicilio) throw incomplete('ARCA no mandó el nombre o el domicilio del cliente.');

  return {
    ...(Cuit_pais_cliente ? { cuitPais: Cuit_pais_cliente } : {}),
    domicilio,
    ...(Id_impositivo ? { idImpositivo: Id_impositivo } : {}),
    nombre,
  };
}

/** En servicios, una nota de débito corrige solo una factura (2041, 2042): es la que corregía la de crédito. */
function readAssociated(comprobante: IdentidadComprobante, { Cmps_asoc }: Original): IdentidadComprobante {
  const invoice = Cmps_asoc?.Cmp_asoc?.find(({ Cbte_tipo }) => Cbte_tipo === EXPORT_CODES.factura);

  if (invoice?.Cbte_nro === undefined || invoice.Cbte_punto_vta === undefined) {
    throw invalid(
      `La nota de crédito ${comprobante.puntoVenta}-${comprobante.numero} no corrige una factura: ARCA no deja anularla.`,
    );
  }

  return { numero: invoice.Cbte_nro, puntoVenta: invoice.Cbte_punto_vta, tipo: EXPORT_CODES.factura };
}

/** El original, con los nombres del SDK y dado vuelta. */
export async function prepareExportCancellation(
  consult: Consult,
  { numero, puntoVenta, tipo }: IdentidadComprobante,
  { importe, ...options }: OpcionesAnulacionExportacion,
): Promise<VentaExportacion> {
  const comprobante = { numero, puntoVenta, tipo };
  const clase = nameOf(EXPORT_CODES, tipo);

  if (!clase)
    throw invalid('Acá se anulan solo los de exportación. Los demás van en `arca.facturas.prepararAnulacion`.');

  const original = await consult(comprobante, options);

  if (!original) throw invalid('ARCA no tiene ese comprobante: no hay nada que anular.');

  const {
    Actividades,
    Dst_cmp: pais,
    Forma_pago: formaPago,
    Incoterms,
    Incoterms_Ds,
    Moneda_ctz: cotizacion,
  } = original;
  const exporta = nameOf(KINDS, original.Tipo_expo);
  const idioma = nameOf(LANGUAGES, original.Idioma_cbte);
  const codigo = original.Moneda_Id?.trim();
  const incoterm = Incoterms?.trim();
  const actividad = Actividades?.Actividad?.[0]?.Id;

  if (!exporta || !idioma || !codigo || !cotizacion || !pais || !formaPago) {
    throw incomplete(
      'ARCA no mandó completo el original: falta qué se exporta, el país, el idioma, el pago o la moneda.',
    );
  }

  return {
    ...(actividad ? { actividad } : {}),
    asociado:
      clase === 'nota de credito' && exporta === 'servicios' ? readAssociated(comprobante, original) : comprobante,
    clase: clase === 'nota de credito' ? 'nota de debito' : 'nota de credito',
    cliente: readClient(original),
    exporta,
    formaPago,
    idioma,
    ...(incoterm ? { incoterm: { codigo: incoterm, ...(Incoterms_Ds ? { descripcion: Incoterms_Ds } : {}) } } : {}),
    items: readItems(original, importe),
    // La cotización es la del original: en servicios ARCA pide la misma (2053).
    moneda: { codigo, cotizacion },
    pais,
    puntoVenta,
  };
}
