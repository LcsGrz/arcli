import { encodeRequest } from '../../arca/services/codec.js';
import { DEFINITIONS } from '../../arca/services/index.js';
import type { FECAEDetRequest } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { writeXml } from '../../arca/transport/xml-writer.js';
import { type AlicuotaIva, calcularImportes, type Importes } from '../amounts/amounts.js';
import { fromCents, readDecimal, toCents } from '../amounts/decimal.js';
import type { ComprobanteQr } from '../check/qr.js';
import { todayInArgentina } from '../validation/dates.js';
import { isCuit, isDate } from '../validation/shape.js';

import type { Asociado, Clase, CondicionIva, Receptor, Venta } from './types.js';

export const CODES: Readonly<Record<Venta['letra'], Readonly<Record<Clase, number>>>> = {
  A: { factura: 1, 'nota de credito': 3, 'nota de debito': 2, recibo: 4 },
  B: { factura: 6, 'nota de credito': 8, 'nota de debito': 7, recibo: 9 },
  C: { factura: 11, 'nota de credito': 13, 'nota de debito': 12, recibo: 15 },
  M: { factura: 51, 'nota de credito': 53, 'nota de debito': 52, recibo: 54 },
};
export const CONCEPTS = { productos: 1, 'productos y servicios': 3, servicios: 2 } as const;
export const DOCUMENTS = { CUIL: 86, CUIT: 80, DNI: 96 } as const;
export const UNIDENTIFIED = 99;
export const IVA_CONDITIONS: Readonly<Record<CondicionIva, number>> = {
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
export const IVA_RATES: Readonly<Record<AlicuotaIva, number>> = { 0: 3, 2.5: 9, 5: 8, 10.5: 4, 21: 5, 27: 6 };
const MAX_POINT_OF_SALE = 99_998;

const isPositiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0;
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

/** Un comprobante revisado y con todo menos el número. */
export interface Prepared {
  readonly comprobante: Omit<ComprobanteQr, 'autorizacion' | 'numero'>;
  readonly detail: Omit<FECAEDetRequest, 'CbteDesde' | 'CbteHasta'>;
  readonly importes: Importes;
}

function readDocument({ documento }: Receptor): NonNullable<ComprobanteQr['receptor']> {
  const tipo = lookUp(DOCUMENTS, documento.tipo, 'El tipo de documento del receptor');
  const numero = documento.numero.replace(/[-.\s]/g, '');

  if (documento.tipo === 'DNI' ? !/^\d{6,8}$/.test(numero) : !isCuit(numero)) {
    throw invalid(`El ${documento.tipo} del receptor no es válido.`);
  }

  return { numero, tipo };
}

/** Solo sin receptor es un consumidor final: con uno sin condición no se supone. */
const readIvaCondition = ({ receptor }: Venta): number =>
  lookUp(
    IVA_CONDITIONS,
    receptor ? receptor.condicionIva : 'consumidor final',
    'La condición frente al IVA del receptor',
  );

function readReceiver({ letra, receptor }: Venta): ComprobanteQr['receptor'] {
  const document = receptor && readDocument(receptor);

  if ((letra === 'A' || letra === 'M') && document?.tipo !== DOCUMENTS.CUIT) {
    throw invalid(`Una ${letra} va a un receptor con CUIT.`);
  }

  return document;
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

/** Los tipos ya lo piden; desde JavaScript puede faltar. */
function assertService({ concepto = 'productos', servicio }: Venta): void {
  if (concepto !== 'productos' && !servicio) {
    throw invalid('Un servicio lleva su período y el vencimiento del pago, en `servicio`.');
  }
}

const SERVICE_DATES = {
  desde: 'El comienzo del servicio',
  hasta: 'El final del servicio',
  vencimientoPago: 'El vencimiento del pago',
} as const;

function serviceDate(
  { concepto = 'productos', servicio }: Venta,
  field: keyof typeof SERVICE_DATES,
): string | undefined {
  return concepto === 'productos' || !servicio ? undefined : toArcaDate(servicio[field], SERVICE_DATES[field]);
}

function serviceFields(venta: Venta): Pick<FECAEDetRequest, 'FchServDesde' | 'FchServHasta' | 'FchVtoPago'> {
  const FchServDesde = serviceDate(venta, 'desde');
  const FchServHasta = serviceDate(venta, 'hasta');
  const FchVtoPago = serviceDate(venta, 'vencimientoPago');

  return FchServDesde && FchServHasta && FchVtoPago ? { FchServDesde, FchServHasta, FchVtoPago } : {};
}

function assertPointOfSale({ puntoVenta }: Venta): void {
  if (!Number.isInteger(puntoVenta) || puntoVenta < 1 || puntoVenta > MAX_POINT_OF_SALE) {
    throw invalid(`El punto de venta tiene que ser un número de 1 a ${MAX_POINT_OF_SALE}.`);
  }
}

function assertLetter({ letra }: Venta): void {
  if (!Object.hasOwn(CODES, letra)) {
    throw invalid('La letra tiene que ser A, B, C o M.');
  }
}

function assertAssociated({ asociado, clase = 'factura' }: Venta): void {
  const isNote = clase === 'nota de credito' || clase === 'nota de debito';

  if (isNote !== (asociado !== undefined)) {
    throw invalid(
      isNote
        ? 'Una nota lleva el comprobante o el período que corrige, en `asociado`.'
        : 'Solo una nota lleva `asociado`.',
    );
  }

  if (!asociado) return;

  if (!('periodo' in asociado) && ![asociado.numero, asociado.puntoVenta, asociado.tipo].every(isPositiveInteger)) {
    throw invalid('El comprobante asociado lleva `tipo`, `puntoVenta` y `numero`, enteros mayores que 0.');
  }

  associatedFields(asociado);
}

/** Los tipos ya la piden. Desde JavaScript, tomarla como 1 emitiría por otro valor. */
function assertCurrency({ moneda }: Venta): void {
  if (moneda && !(moneda.cotizacion > 0)) {
    throw invalid('Una moneda lleva su `cotizacion`: cuántos pesos vale una unidad.');
  }
}

const readTaxes = ({ tributos }: Venta) =>
  (tributos ?? []).map(({ alicuota, base, descripcion, id, importe }) => {
    const cents = toCents(readDecimal(importe, 'El importe de un tributo', 2));

    return {
      cents,
      row: {
        Alic: alicuota,
        BaseImp: fromCents(toCents(readDecimal(base, 'La base de un tributo', 2))),
        Desc: descripcion,
        Id: id,
        Importe: fromCents(cents),
      },
    };
  });

const SHAPE_CHECKS: readonly (readonly [campo: string, check: (venta: Venta) => unknown])[] = [
  ['puntoVenta', assertPointOfSale],
  ['letra', assertLetter],
  ['clase', ({ clase = 'factura' }) => lookUp(CODES.A, clase, 'La clase')],
  ['fecha', ({ fecha }) => fecha !== undefined && toArcaDate(fecha, 'La fecha')],
  ['concepto', ({ concepto = 'productos' }) => lookUp(CONCEPTS, concepto, 'El concepto')],
  ['servicio', assertService],
  ['servicio.desde', (venta) => serviceDate(venta, 'desde')],
  ['servicio.hasta', (venta) => serviceDate(venta, 'hasta')],
  ['servicio.vencimientoPago', (venta) => serviceDate(venta, 'vencimientoPago')],
  ['asociado', assertAssociated],
  ['receptor.condicionIva', readIvaCondition],
  ['receptor.documento', readReceiver],
  ['moneda', assertCurrency],
  ['items', calcularImportes],
  ['tributos', readTaxes],
];

/**
 * Lo que hace falta para poder armar el pedido, sin mirar las reglas de ARCA: cada revisión con el campo que mira. Falla
 * con un `ArcaError`.
 */
export const shapeChecks = (venta: Venta): readonly (readonly [campo: string, check: () => unknown])[] =>
  SHAPE_CHECKS.map(([campo, check]) => [campo, () => check(venta)]);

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
  for (const [, check] of shapeChecks(venta)) {
    check();
  }

  const { asociado, clase = 'factura', concepto = 'productos', letra, moneda, opcionales, puntoVenta } = venta;
  const fecha = venta.fecha ?? todayInArgentina(now);
  const receptor = readReceiver(venta);
  const importes = calcularImportes(venta);
  const taxes = readTaxes(venta);
  const taxCents = taxes.reduce((sum, { cents }) => sum + cents, 0n);
  const total = fromCents(BigInt(Math.round(importes.total * 100)) + taxCents);
  const { codigo = 'PES', cotizacion = 1 } = moneda ?? {};
  const tipo = lookUp(CODES[letra], clase, 'La clase');

  const detail: Prepared['detail'] = {
    CbteFch: toArcaDate(fecha, 'La fecha'),
    Concepto: lookUp(CONCEPTS, concepto, 'El concepto'),
    CondicionIVAReceptorId: readIvaCondition(venta),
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
