import { isDeepStrictEqual } from 'node:util';

import { ArcaError } from '../../arca/transport/errors.js';
import { prepareExport } from '../exports/mapping.js';
import type { ResultadoExportacion, VentaExportacion } from '../exports/types.js';
import type { Tablas } from '../tables/tables.js';
import { toArcaDate } from '../validation/dates.js';

import { type DatosPdf, type EmisorPdf, toIssuer } from './pdf-data.js';

/** Con los nombres de `@arcli/pdf`: se le pasa tal cual a `generateInvoicePdf`. */
export interface DatosPdfExportacion extends Omit<DatosPdf, 'importeTributos' | 'items' | 'receptor'> {
  readonly condicionIvaExportacion: string;
  readonly destinoComprobante: string;
  readonly divisa: string;
  readonly fechaPago?: string;
  readonly formaPago: string;
  readonly incoterms?: string;
  readonly items: readonly {
    readonly cantidad: number;
    readonly codigo?: string;
    readonly descripcion: string;
    readonly precioUnitario: number;
    readonly subtotal: number;
    readonly unidadMedida: string;
  }[];
  readonly receptor: DatosPdf['receptor'] & { readonly cuitPais?: string; readonly idImpositivo?: string };
}

export type TablasPdf = Pick<Tablas['exportacion'], 'cuitsPaises' | 'monedas' | 'paises' | 'unidades'>;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const PESOS = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2 });
/** El `concepto` no se muestra en una E: solo lo pide el tipo. */
const SERVICES = 2;

/** Lo que no está en la tabla sale con su código. */
async function nameOf(table: TablasPdf[keyof TablasPdf], code: number | string): Promise<string> {
  const { filas } = await table();

  return filas.find(({ codigo }) => codigo === String(code))?.descripcion ?? String(code);
}

/** Los datos del PDF de una exportación recién emitida. Los nombres del país, la moneda y las unidades son de ARCA. */
export async function toExportPdfData(
  resultado: ResultadoExportacion,
  venta: VentaExportacion,
  emisor: EmisorPdf,
  tablas: TablasPdf,
): Promise<DatosPdfExportacion> {
  if (resultado.estado !== 'aprobado') {
    throw invalid('Solo hay PDF de un comprobante aprobado: este no tiene CAE.');
  }

  const { cae, comprobante, numero, vencimientoCae } = resultado;
  const {
    comprobante: own,
    detail,
    importes,
  } = prepareExport({ ...venta, fecha: comprobante.fecha }, comprobante.cuit, Date.now());

  if (!isDeepStrictEqual({ ...own, numero }, comprobante) || !isDeepStrictEqual(importes, resultado.importes)) {
    throw invalid('La venta no es la de ese resultado: el cliente, los importes, la moneda o el tipo no coinciden.');
  }

  if (!vencimientoCae) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA no informó el vencimiento del CAE, que va en el PDF.', {
      enviado: true,
    });
  }

  const {
    Cuit_pais_cliente: cuitPais,
    Id_impositivo: idImpositivo,
    Incoterms,
    Incoterms_Ds,
    Moneda_ctz: cotizacion = 1,
    Moneda_Id: moneda = '',
  } = detail;
  const observaciones = [detail.Obs_comerciales, detail.Obs].filter(Boolean).join(' · ');

  return {
    cae,
    caeFechaVencimiento: toArcaDate(vencimientoCae),
    cbteDesde: numero,
    cbteFecha: toArcaDate(comprobante.fecha),
    cbteLetra: 'E',
    cbteTipo: comprobante.tipo,
    ...(detail.Cmps_asoc
      ? {
          cbtesAsociados: (detail.Cmps_asoc.Cmp_asoc ?? []).map(({ Cbte_nro, Cbte_punto_vta, Cbte_tipo }) => ({
            numero: Cbte_nro,
            puntoVenta: Cbte_punto_vta,
            tipo: Cbte_tipo,
          })),
        }
      : {}),
    concepto: SERVICES,
    condicionIvaExportacion: 'IVA EXENTO OPERACIÓN DE EXPORTACIÓN',
    cotizacion,
    destinoComprobante: await nameOf(tablas.paises, detail.Dst_cmp),
    divisa: await nameOf(tablas.monedas, moneda),
    emisor: toIssuer(emisor, comprobante.cuit),
    ...(detail.Fecha_pago ? { fechaPago: detail.Fecha_pago } : {}),
    formaPago: detail.Forma_pago ?? '',
    importeNetoGravado: importes.total,
    importeTotal: importes.total,
    ...(Incoterms ? { incoterms: [Incoterms, Incoterms_Ds].filter(Boolean).join(' - ') } : {}),
    items: await Promise.all(
      (detail.Items?.Item ?? []).map(async (item) => ({
        cantidad: item.Pro_qty,
        ...(item.Pro_codigo ? { codigo: item.Pro_codigo } : {}),
        // La E no tiene columna para la bonificación: sin decirlo, la cuenta del renglón no daría.
        descripcion: item.Pro_bonificacion
          ? `${item.Pro_ds} (bonificación: ${PESOS.format(item.Pro_bonificacion)})`
          : (item.Pro_ds ?? ''),
        precioUnitario: item.Pro_precio_uni,
        subtotal: item.Pro_total_item,
        unidadMedida: await nameOf(tablas.unidades, item.Pro_umed),
      })),
    ),
    moneda,
    ...(observaciones ? { observaciones } : {}),
    puntoVenta: comprobante.puntoVenta,
    receptor: {
      condicionIva: 'Cliente del exterior',
      ...(cuitPais ? { cuitPais: `${cuitPais} (${await nameOf(tablas.cuitsPaises, cuitPais)})` } : {}),
      documentoNro: cuitPais ? String(cuitPais) : (idImpositivo ?? ''),
      documentoTipo: cuitPais ? 'CUIT' : 'Otro',
      domicilio: detail.Domicilio_cliente ?? '',
      ...(idImpositivo ? { idImpositivo } : {}),
      razonSocial: detail.Cliente ?? '',
    },
  };
}
