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
/** Las FCE, por letra. */
export const FCE_CODES: Readonly<Record<'A' | 'B' | 'C', Readonly<Record<Exclude<Clase, 'recibo'>, number>>>> = {
  A: { factura: 201, 'nota de credito': 203, 'nota de debito': 202 },
  B: { factura: 206, 'nota de credito': 208, 'nota de debito': 207 },
  C: { factura: 211, 'nota de credito': 213, 'nota de debito': 212 },
};
/** Los `Opcionales` de una FCE. */
export const FCE_OPTIONALS = { alias: '2102', cancellation: '22', cbu: '2101', transfer: '27' } as const;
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

/** Una nota FCE dice además de quién es el comprobante: tiene que ser de quien la emite. */
function associatedFields(asociado: Asociado, cuit?: string): Pick<FECAEDetRequest, 'CbtesAsoc' | 'PeriodoAsoc'> {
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
          ...(cuit === undefined ? {} : { Cuit: cuit }),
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

const isNote = ({ clase }: Venta): boolean => clase === 'nota de credito' || clase === 'nota de debito';

/** Las notas FCE van sin vencimiento del pago (10175), y las facturas FCE de productos, con él (10163). */
function paymentField(venta: Venta): Pick<FECAEDetRequest, 'FchVtoPago'> {
  const { fce } = venta;

  if (fce && 'anula' in fce) return {};

  const date =
    fce?.vencimientoPago === undefined
      ? serviceDate(venta, 'vencimientoPago')
      : toArcaDate(fce.vencimientoPago, SERVICE_DATES.vencimientoPago);

  return date ? { FchVtoPago: date } : {};
}

function typeOf({ clase = 'factura', fce, letra }: Venta): number {
  if (!fce) return lookUp(CODES[letra], clase, 'La clase');
  if (letra === 'M' || clase === 'recibo') throw invalid('Una FCE es una factura o una nota A, B o C.');

  return lookUp(FCE_CODES[letra], clase, 'La clase');
}

function assertFce(venta: Venta): void {
  const { asociado, concepto = 'productos', fce } = venta;

  if (!fce) return;

  typeOf(venta);

  if (readReceiver(venta)?.tipo !== DOCUMENTS.CUIT) throw invalid('Una FCE va a un receptor con CUIT.');

  if (isNote(venta)) {
    if (!('anula' in fce) || typeof fce.anula !== 'boolean') {
      throw invalid('Una nota FCE dice si anula, en `fce.anula`, y no lleva los datos de la factura.');
    }

    if (!asociado || 'periodo' in asociado || !asociado.fecha) {
      throw invalid('Una nota FCE lleva el comprobante que corrige con su fecha, y no un período.');
    }

    return;
  }

  if ('anula' in fce) throw invalid('Solo una nota FCE lleva `fce.anula`.');
  if (!/^\d{22}$/.test(fce.cbu)) throw invalid('Una factura FCE lleva una CBU de 22 números.');
  if (fce.alias !== undefined && !/^[\w.-]{6,20}$/.test(fce.alias))
    throw invalid('El alias tiene de 6 a 20 caracteres.');
  if (!['ADC', 'SCA'].includes(fce.transferencia)) throw invalid('`fce.transferencia` es SCA o ADC.');

  if ((concepto === 'productos') !== (fce.vencimientoPago !== undefined)) {
    throw invalid(
      concepto === 'productos'
        ? 'Una factura FCE lleva cuándo vence el pago, en `fce.vencimientoPago`.'
        : 'En servicios, cuándo vence el pago va en `servicio.vencimientoPago`.',
    );
  }

  paymentField(venta);
}

function readOptionals({ fce, opcionales = [] }: Venta): readonly { readonly Id: string; readonly Valor: string }[] {
  const own = !fce
    ? []
    : 'anula' in fce
      ? [{ Id: FCE_OPTIONALS.cancellation, Valor: fce.anula ? 'S' : 'N' }]
      : [
          { Id: FCE_OPTIONALS.cbu, Valor: fce.cbu },
          ...(fce.alias === undefined ? [] : [{ Id: FCE_OPTIONALS.alias, Valor: fce.alias }]),
          { Id: FCE_OPTIONALS.transfer, Valor: fce.transferencia },
        ];

  if (opcionales.some(({ id }) => own.some(({ Id }) => Id === id))) {
    throw invalid('Un dato de `opcionales` ya va en `fce`.');
  }

  return [...own, ...opcionales.map(({ id, valor }) => ({ Id: id, Valor: valor }))];
}

function serviceFields(venta: Venta): Pick<FECAEDetRequest, 'FchServDesde' | 'FchServHasta'> {
  const FchServDesde = serviceDate(venta, 'desde');
  const FchServHasta = serviceDate(venta, 'hasta');

  return FchServDesde && FchServHasta ? { FchServDesde, FchServHasta } : {};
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

function assertAssociated(venta: Venta): void {
  const { asociado } = venta;

  if (isNote(venta) !== (asociado !== undefined)) {
    throw invalid(
      isNote(venta)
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
  ['fce', assertFce],
  ['opcionales', readOptionals],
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

  const { asociado, concepto = 'productos', fce, moneda, puntoVenta } = venta;
  const fecha = venta.fecha ?? todayInArgentina(now);
  const receptor = readReceiver(venta);
  const amounts = calcularImportes(venta);
  const taxes = readTaxes(venta);
  const taxCents = taxes.reduce((sum, { cents }) => sum + cents, 0n);
  const total = fromCents(BigInt(Math.round(amounts.total * 100)) + taxCents);
  const importes: Importes = { ...amounts, total };
  const { codigo = 'PES', cotizacion = 1 } = moneda ?? {};
  const tipo = typeOf(venta);
  const optionals = readOptionals(venta);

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
    ...paymentField(venta),
    ...(asociado ? associatedFields(asociado, fce ? cuit : undefined) : {}),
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
    ...(optionals.length > 0 ? { Opcionales: { Opcional: optionals } } : {}),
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

/** El nombre de un código de ARCA. */
export function nameOf<Name extends string>(
  table: Readonly<Record<Name, number>>,
  code: number | undefined,
): Name | undefined {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las claves de la tabla son sus nombres
  return (Object.keys(table) as Name[]).find((name) => table[name] === code);
}
