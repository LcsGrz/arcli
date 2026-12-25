import { encodeRequest } from '../../arca/services/codec.js';
import { DEFINITIONS } from '../../arca/services/index.js';
import type { FECAEDetRequest } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { writeXml } from '../../arca/transport/xml-writer.js';
import { type AlicuotaIva, calcularImportes, type Importes } from '../amounts/amounts.js';
import { fromCents, readDecimal, toCents } from '../amounts/decimal.js';
import type { ComprobanteQr } from '../check/qr.js';
import { isCuit, isDate } from '../validation/shape.js';

import type { Asociado, Clase, CondicionIva, Receptor, Venta } from './types.js';

const CODES: Readonly<Record<Venta['letra'], Readonly<Record<Clase, number>>>> = {
  A: { factura: 1, 'nota de credito': 3, 'nota de debito': 2, recibo: 4 },
  B: { factura: 6, 'nota de credito': 8, 'nota de debito': 7, recibo: 9 },
  C: { factura: 11, 'nota de credito': 13, 'nota de debito': 12, recibo: 15 },
  M: { factura: 51, 'nota de credito': 53, 'nota de debito': 52, recibo: 54 },
};
const CONCEPTS = { productos: 1, 'productos y servicios': 3, servicios: 2 } as const;
const DOCUMENTS = { CUIL: 86, CUIT: 80, DNI: 96 } as const;
const UNIDENTIFIED = 99;
const IVA_CONDITIONS: Readonly<Record<CondicionIva, number>> = {
  'cliente del exterior': 9,
  'consumidor final': 5,
  exento: 4,
  'iva liberado': 10,
  'iva no alcanzado': 15,
  'monotributista social': 13,
  monotributo: 6,
  'monotributo promovido': 16,
  'no categorizado': 7,
  'proveedor del exterior': 8,
  'responsable inscripto': 1,
};
const IVA_RATES: Readonly<Record<AlicuotaIva, number>> = { 0: 3, 2.5: 9, 5: 8, 10.5: 4, 21: 5, 27: 6 };
const MAX_POINT_OF_SALE = 99_998;
/** Argentina no cambia la hora. */
const ARGENTINA_OFFSET_MS = 3 * 3_600_000;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });

/** El valor de una tabla. Los tipos ya lo aseguran; desde JavaScript puede venir cualquier cosa. */
function lookUp<Key extends string>(table: Readonly<Record<Key, number>>, key: Key, name: string): number {
  if (!Object.hasOwn(table, key)) {
    throw invalid(`${name} tiene que ser uno de: ${Object.keys(table).join(', ')}.`);
  }

  return table[key];
}

function toArcaDate(value: string, name: string): string {
  if (!isDate(value)) {
    throw invalid(`${name} tiene que ser una fecha que exista, AAAA-MM-DD.`);
  }

  return value.replaceAll('-', '');
}

/** `20261201` → `2026-12-01`. ARCA puede mandarla vacía. */
export function fromArcaDate(value: string | undefined): string | undefined {
  const date = value?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') ?? '';

  return isDate(date) ? date : undefined;
}

/** Un comprobante revisado y con todo menos el número. */
export interface Prepared {
  readonly comprobante: Omit<ComprobanteQr, 'autorizacion' | 'numero'>;
  readonly detail: Omit<FECAEDetRequest, 'CbteDesde' | 'CbteHasta'>;
  readonly importes: Importes;
}

function readReceiver(receptor: Receptor | undefined): {
  readonly condition: number;
  readonly receptor?: ComprobanteQr['receptor'];
} {
  if (!receptor) {
    return { condition: IVA_CONDITIONS['consumidor final'] };
  }

  const { condicionIva, documento } = receptor;
  const tipo = lookUp(DOCUMENTS, documento.tipo, 'El tipo de documento del receptor');
  const numero = documento.numero.replace(/[-.\s]/g, '');

  if (documento.tipo === 'DNI' ? !/^\d{6,8}$/.test(numero) : !isCuit(numero)) {
    throw invalid(`El ${documento.tipo} del receptor no es válido.`);
  }

  return {
    condition: lookUp(IVA_CONDITIONS, condicionIva, 'La condición frente al IVA del receptor'),
    receptor: { numero, tipo },
  };
}

function associatedFields(asociado: Asociado): Pick<FECAEDetRequest, 'CbtesAsoc' | 'PeriodoAsoc'> {
  if ('periodo' in asociado) {
    return {
      PeriodoAsoc: {
        FchDesde: toArcaDate(asociado.periodo.desde, 'El comienzo del período asociado'),
        FchHasta: toArcaDate(asociado.periodo.hasta, 'El final del período asociado'),
      },
    };
  }

  const { fecha, numero, puntoVenta, tipo } = asociado;

  return {
    CbtesAsoc: {
      CbteAsoc: [
        {
          ...(fecha === undefined ? {} : { CbteFch: toArcaDate(fecha, 'La fecha del comprobante asociado') }),
          Nro: numero,
          PtoVta: puntoVenta,
          Tipo: tipo,
        },
      ],
    },
  };
}

function serviceFields({
  concepto,
  servicio,
}: Venta): Pick<FECAEDetRequest, 'FchServDesde' | 'FchServHasta' | 'FchVtoPago'> {
  if (concepto === undefined || concepto === 'productos') {
    return {};
  }

  // Los tipos ya lo piden; desde JavaScript puede faltar.
  if (!servicio) {
    throw invalid('Un servicio lleva su período y el vencimiento del pago, en `servicio`.');
  }

  return {
    FchServDesde: toArcaDate(servicio.desde, 'El comienzo del servicio'),
    FchServHasta: toArcaDate(servicio.hasta, 'El final del servicio'),
    FchVtoPago: toArcaDate(servicio.vencimientoPago, 'El vencimiento del pago'),
  };
}

/** Lo arma como para mandarlo: lo que no se podría escribir falla acá, y no con medio lote emitido. */
function assertWritable(detail: Prepared['detail'], CbteTipo: number, PtoVta: number): void {
  const input = DEFINITIONS.wsfe.operations['FECAESolicitar']?.input;

  if (input) {
    const FECAEDetRequest = [{ ...detail, CbteDesde: 1, CbteHasta: 1 }];

    writeXml(
      encodeRequest(DEFINITIONS.wsfe, input, {
        FeCAEReq: { FeCabReq: { CantReg: 1, CbteTipo, PtoVta }, FeDetReq: { FECAEDetRequest } },
      }),
    );
  }
}

/** Revisa la venta y la pasa a los nombres de ARCA. No habla con ARCA: lo que está mal falla acá. */
export function prepare(venta: Venta, cuit: string, now: number): Prepared {
  const {
    asociado,
    clase = 'factura',
    concepto = 'productos',
    letra,
    moneda,
    opcionales,
    puntoVenta,
    tributos,
  } = venta;
  const fecha = venta.fecha ?? new Date(now - ARGENTINA_OFFSET_MS).toISOString().slice(0, 10);

  if (!Number.isInteger(puntoVenta) || puntoVenta < 1 || puntoVenta > MAX_POINT_OF_SALE) {
    throw invalid(`El punto de venta tiene que ser un número de 1 a ${MAX_POINT_OF_SALE}.`);
  }

  if (!Object.hasOwn(CODES, letra)) {
    throw invalid('La letra tiene que ser A, B, C o M.');
  }

  const isNote = clase === 'nota de credito' || clase === 'nota de debito';

  if (isNote !== (asociado !== undefined)) {
    throw invalid(
      isNote
        ? 'Una nota lleva el comprobante o el período que corrige, en `asociado`.'
        : 'Solo una nota lleva `asociado`.',
    );
  }

  const { condition, receptor } = readReceiver(venta.receptor);

  if ((letra === 'A' || letra === 'M') && receptor?.tipo !== DOCUMENTS.CUIT) {
    throw invalid(`Una ${letra} va a un receptor con CUIT.`);
  }

  // Los tipos ya la piden. Desde JavaScript, tomarla como 1 emitiría por otro valor.
  if (moneda && !(moneda.cotizacion > 0)) {
    throw invalid('Una moneda lleva su `cotizacion`: cuántos pesos vale una unidad.');
  }

  const importes = calcularImportes(venta);
  const taxes = (tributos ?? []).map(({ alicuota, base, descripcion, id, importe }) => ({
    cents: toCents(readDecimal(importe, 'El importe de un tributo', 2)),
    row: {
      Alic: alicuota,
      BaseImp: fromCents(toCents(readDecimal(base, 'La base de un tributo', 2))),
      Desc: descripcion,
      Id: id,
      Importe: fromCents(toCents(readDecimal(importe, 'El importe de un tributo', 2))),
    },
  }));
  const taxCents = taxes.reduce((sum, { cents }) => sum + cents, 0n);
  const total = fromCents(BigInt(Math.round(importes.total * 100)) + taxCents);
  const { codigo = 'PES', cotizacion = 1 } = moneda ?? {};
  const tipo = lookUp(CODES[letra], clase, 'La clase');

  const detail: Prepared['detail'] = {
    CbteFch: toArcaDate(fecha, 'La fecha'),
    Concepto: lookUp(CONCEPTS, concepto, 'El concepto'),
    CondicionIVAReceptorId: condition,
    DocNro: Number(receptor?.numero ?? 0),
    DocTipo: receptor?.tipo ?? UNIDENTIFIED,
    ImpIVA: importes.iva,
    ImpNeto: importes.neto,
    ImpOpEx: importes.exento,
    ImpTotal: total,
    ImpTotConc: importes.noGravado,
    ImpTrib: fromCents(taxCents),
    MonCotiz: cotizacion,
    MonId: codigo,
    ...(codigo !== 'PES' && moneda ? { CanMisMonExt: moneda.seCobraEnElla ? 'S' : 'N' } : {}),
    ...serviceFields(venta),
    ...(asociado ? associatedFields(asociado) : {}),
    ...(importes.alicuotas.length > 0
      ? {
          Iva: {
            AlicIva: importes.alicuotas.map(({ importe, iva, neto }) => ({
              BaseImp: neto,
              Id: IVA_RATES[iva],
              Importe: importe,
            })),
          },
        }
      : {}),
    ...(taxes.length > 0 ? { Tributos: { Tributo: taxes.map(({ row }) => row) } } : {}),
    ...(opcionales?.length
      ? { Opcionales: { Opcional: opcionales.map(({ id, valor }) => ({ Id: id, Valor: valor })) } }
      : {}),
  };

  assertWritable(detail, tipo, puntoVenta);

  return {
    comprobante: {
      cotizacion,
      cuit,
      fecha,
      moneda: codigo,
      puntoVenta,
      ...(receptor ? { receptor } : {}),
      tipo,
      total,
    },
    detail,
    importes,
  };
}
