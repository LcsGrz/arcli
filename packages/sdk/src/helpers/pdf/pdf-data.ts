import type { Partially } from '../../arca/services/operation.js';
import type { FECompConsResponse } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { calcularImportes, type VentaConIva, type VentaSinIva } from '../amounts/amounts.js';
import { distribute } from '../amounts/decimal.js';
import { CODES, DOCUMENTS, IVA_CONDITIONS, IVA_RATES, prepare, UNIDENTIFIED } from '../invoices/mapping.js';
import type { CondicionIva, IdentidadComprobante, Resultado, Venta } from '../invoices/types.js';
import { toArcaDate } from '../validation/dates.js';

/** Quién emite, como sale en el encabezado. */
export interface EmisorPdf {
  readonly condicionIva: CondicionIva;
  readonly domicilio: string;
  /** El número, o `Exento`. */
  readonly ingresosBrutos: string;
  /** `AAAA-MM-DD`. */
  readonly inicioActividades: string;
  readonly razonSocial: string;
}

/** Lo que ARCA no tiene y va en el papel. */
export interface ExtrasPdf {
  readonly cliente?: { readonly domicilio?: string; readonly nombre?: string };
  /** `Contado`, `Cuenta corriente`. */
  readonly condicionVenta?: string;
  readonly emisor: EmisorPdf;
  /** Se agregan a las leyendas obligatorias. */
  readonly observaciones?: string;
}

interface ItemPdf {
  readonly alicuotaIva?: number;
  readonly bonificacion?: number;
  readonly cantidad: number;
  readonly descripcion: string;
  readonly importeBonificacion?: number;
  readonly precioUnitario: number;
  readonly subtotal: number;
  readonly unidadMedida: string;
}

/** Con los nombres de `@arcli/pdf`: se le pasa tal cual a `generateInvoicePdf`. El SDK no depende de ese paquete. */
export interface DatosPdf {
  readonly cae: string;
  readonly caeFechaVencimiento: string;
  readonly cbteDesde: number;
  readonly cbteFecha: string;
  readonly cbteLetra: string;
  readonly cbteTipo: number;
  readonly cbtesAsociados?: readonly {
    readonly fecha?: string;
    readonly numero: number;
    readonly puntoVenta: number;
    readonly tipo: number;
  }[];
  readonly concepto: number;
  readonly condicionVenta?: string;
  readonly cotizacion: number;
  readonly emisor: {
    readonly condicionIva: string;
    readonly cuit: string;
    readonly domicilioComercial: string;
    readonly fechaInicioActividades: string;
    readonly iibb: string;
    readonly razonSocial: string;
  };
  readonly fce?: {
    readonly anulacion?: boolean;
    readonly cbu?: string;
    readonly cbuAlias?: string;
    readonly transferencia?: string;
  };
  readonly fechaServicioDesde?: string;
  readonly fechaServicioHasta?: string;
  readonly fechaVtoPago?: string;
  readonly importeExento?: number;
  readonly importeNetoGravado: number;
  readonly importeNetoNoGravado?: number;
  readonly importeTotal: number;
  readonly importeTributos: number;
  readonly items: readonly ItemPdf[];
  readonly iva?: readonly { readonly descripcion: string; readonly id: number; readonly importe: number }[];
  readonly moneda: string;
  readonly observaciones?: string;
  readonly periodoAsociado?: { readonly desde: string; readonly hasta: string };
  readonly puntoVenta: number;
  readonly receptor: {
    readonly condicionIva: string;
    readonly documentoNro: string;
    readonly documentoTipo: string;
    readonly domicilio: string;
    readonly razonSocial: string;
  };
  readonly tributos?: readonly {
    readonly alicuota?: number;
    readonly descripcion: string;
    readonly importe: number;
  }[];
}

/** Lo que no se sabía y salió con un texto genérico. */
type Faltante = 'cliente.domicilio' | 'cliente.nombre' | 'items';

export interface ResultadoPdf {
  readonly datos: DatosPdf;
  readonly faltan: readonly Faltante[];
}

type Detail = Partially<Omit<FECompConsResponse, 'CbteDesde' | 'CbteHasta' | 'CbteTipo' | 'PtoVta'>>;
type Letter = 'A' | 'B' | 'C';

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const incomplete = (mensaje: string): ArcaError => new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { enviado: true });
const centsOf = (amount = 0): number => Math.round(amount * 100);
const addAmounts = (...amounts: readonly (number | undefined)[]): number =>
  amounts.reduce<number>((sum, amount) => sum + centsOf(amount), 0) / 100;

const EMPTY = '-';
const GENERIC_ITEM = 'Según detalle';
/** Las FCE, por letra: factura, nota de débito y nota de crédito. */
const FCE_CODES = { A: [201, 202, 203], B: [206, 207, 208], C: [211, 212, 213] } as const;
/** Los `Opcionales` de una FCE (WSFEv1). */
const FCE_OPTIONALS = { alias: '2102', cancellation: '22', cbu: '2101', transfer: '27' } as const;
const FCE_TRANSFERS: Readonly<Record<string, string>> = {
  ADC: 'ADC - Agente de Depósito Colectivo',
  SCA: 'SCA - Sistema de Circulación Abierta',
};
/** Los nombres de la tabla de ARCA. */
const IVA_CONDITION_NAMES: Readonly<Record<CondicionIva, string>> = {
  'cliente del exterior': 'Cliente del Exterior',
  'consumidor final': 'Consumidor Final',
  exento: 'IVA Sujeto Exento',
  'iva liberado': 'IVA Liberado - Ley N° 19.640',
  'iva no alcanzado': 'IVA No Alcanzado',
  'monotributista social': 'Monotributista Social',
  monotributo: 'Responsable Monotributo',
  'monotributo promovido': 'Monotributo Trabajador Independiente Promovido',
  'no categorizado': 'Sujeto No Categorizado',
  'proveedor del exterior': 'Proveedor del Exterior',
  'responsable inscripto': 'IVA Responsable Inscripto',
};
/** RG 5003: una A a alguien del monotributo. */
const MONOTRIBUTO_LEGEND =
  'El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618';
const MONOTRIBUTO_CONDITIONS: ReadonlySet<number> = new Set([
  IVA_CONDITIONS.monotributo,
  IVA_CONDITIONS['monotributista social'],
  IVA_CONDITIONS['monotributo promovido'],
]);
/** Los tributos nacionales indirectos de la tabla de ARCA: impuestos nacionales e internos. */
const INDIRECT_TAXES: ReadonlySet<number> = new Set([1, 4]);

function letterOf(tipo: number): Letter {
  const letter = (['A', 'B', 'C'] as const).find(
    (candidate) => Object.values(CODES[candidate]).includes(tipo) || FCE_CODES[candidate].some((code) => code === tipo),
  );

  if (!letter) throw invalid('Por ahora hay PDF de A, B y C: no de M ni de exportación.');

  return letter;
}

function nameOf<Name extends number | string>(
  table: Readonly<Record<Name, number>>,
  code: number | undefined,
): Name | undefined {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las claves de la tabla son sus nombres
  return (Object.keys(table) as Name[]).find((name) => table[name] === code);
}

function formatAmount(amount: number, currency: string): string {
  const symbol = currency === 'PES' ? '$' : currency === 'DOL' || currency === '002' ? 'US$' : currency;

  return `${symbol} ${new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2 }).format(amount)}`;
}

/** Lo que la normativa pide que diga, y `@arcli/pdf` no arma. */
function legends(letter: Letter, { CondicionIVAReceptorId, ImpIVA = 0, MonId = 'PES', Tributos }: Detail): string[] {
  if (letter === 'B') {
    const indirect = (Tributos?.Tributo ?? []).filter(({ Id }) => Id !== undefined && INDIRECT_TAXES.has(Id));

    // RG 5614 (Ley 27.743).
    return [
      'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)',
      `IVA Contenido: ${formatAmount(ImpIVA, MonId)}`,
      `Otros Impuestos Nacionales Indirectos: ${formatAmount(addAmounts(...indirect.map(({ Importe }) => Importe)), MonId)}`,
    ];
  }

  return letter === 'A' && MONOTRIBUTO_CONDITIONS.has(CondicionIVAReceptorId ?? 0) ? [MONOTRIBUTO_LEGEND] : [];
}

const genericItem = (subtotal: number, suffix = '', alicuotaIva?: number): ItemPdf => ({
  ...(alicuotaIva === undefined ? {} : { alicuotaIva }),
  cantidad: 1,
  descripcion: `${GENERIC_ITEM}${suffix}`,
  precioUnitario: subtotal,
  subtotal,
  unidadMedida: 'unidad',
});

/** ARCA no guarda los ítems: un renglón por alícuota. En la B, con el IVA adentro, como lo ve el cliente. */
function genericItems(letter: Letter, { ImpNeto, ImpOpEx, ImpTotConc, Iva }: Detail): readonly ItemPdf[] {
  if (letter === 'C') return [genericItem(ImpNeto ?? 0)];

  return [
    ...(Iva?.AlicIva ?? []).map(({ BaseImp = 0, Id, Importe }) => {
      const rate = nameOf(IVA_RATES, Id);

      return letter === 'B'
        ? genericItem(addAmounts(BaseImp, Importe))
        : genericItem(BaseImp, '', rate === undefined ? undefined : Number(rate));
    }),
    ...(ImpOpEx ? [genericItem(ImpOpEx, ' (exento)')] : []),
    ...(ImpTotConc ? [genericItem(ImpTotConc, ' (no gravado)')] : []),
  ];
}

/**
 * Los ítems de la venta como van en el papel: en la A sin IVA, en la B con el IVA adentro. Los subtotales suman lo que
 * se declaró, y el descuento sobre el total va en un renglón aparte.
 */
function saleItems(venta: VentaConIva | VentaSinIva): readonly ItemPdf[] {
  const { descuento, ...withoutDiscount } = venta;
  const { items, letra } = venta;
  const plain = calcularImportes(withoutDiscount);
  const included = letra !== 'C' && venta.preciosConIva;
  const rateOf = (index: number) => {
    const item = items[index];

    return item && 'iva' in item ? item.iva : undefined;
  };
  const shown = new Map<number, number>();

  // Cada alícuota reparte su importe entre sus ítems: el IVA se calcula por alícuota, y por ítem no sumaría justo.
  for (const [rate, group] of Map.groupBy(items.keys(), rateOf)) {
    const amounts = plain.alicuotas.find(({ iva }) => iva === rate);
    const raw = group.map((index) => BigInt(centsOf(plain.items[index])));
    const target = amounts
      ? BigInt(centsOf(letra === 'B' ? addAmounts(amounts.neto, amounts.importe) : amounts.neto))
      : raw.reduce((sum, cents) => sum + cents, 0n);
    const parts = distribute(target, raw);

    group.forEach((index, position) => shown.set(index, Number(parts[position]) / 100));
  }

  const rows = items.map((item, index): ItemPdf => {
    const iva = rateOf(index);
    const factor = 1 + (typeof iva === 'number' ? iva : 0) / 100;
    const conversion = letra === 'A' && included ? 1 / factor : letra === 'B' && !included ? factor : 1;
    const cantidad = Number(item.cantidad ?? 1);
    const precioUnitario = Math.round(Number(item.precio) * conversion * 1e6) / 1e6;
    const subtotal = shown.get(index) ?? 0;
    const suffix = typeof iva === 'string' ? ` (${iva})` : '';

    return {
      ...(letra === 'A' && typeof iva === 'number' ? { alicuotaIva: iva } : {}),
      ...(item.descuento
        ? {
            ...(item.descuento.porcentaje === undefined ? {} : { bonificacion: Number(item.descuento.porcentaje) }),
            importeBonificacion: addAmounts(precioUnitario * cantidad, -subtotal),
          }
        : {}),
      cantidad,
      descripcion: `${item.descripcion ?? GENERIC_ITEM}${suffix}`,
      precioUnitario,
      subtotal,
      unidadMedida: item.unidad ?? 'unidad',
    };
  });

  if (!descuento) return rows;

  const final = calcularImportes(venta);
  const subtotalOf = ({ exento, iva, neto, noGravado }: typeof final) =>
    addAmounts(neto, exento, noGravado, letra === 'B' ? iva : 0);
  const discount = addAmounts(subtotalOf(final), -subtotalOf(plain));

  return discount === 0
    ? rows
    : [
        ...rows,
        { cantidad: 1, descripcion: 'Descuento', precioUnitario: discount, subtotal: discount, unidadMedida: 'unidad' },
      ];
}

function receiverOf({ CondicionIVAReceptorId, DocNro, DocTipo }: Detail, cliente: ExtrasPdf['cliente']) {
  const isUnidentified = DocTipo === UNIDENTIFIED;
  const condition = nameOf(IVA_CONDITIONS, CondicionIVAReceptorId);

  return {
    condicionIva: condition === undefined ? EMPTY : IVA_CONDITION_NAMES[condition],
    documentoNro: isUnidentified ? EMPTY : String(DocNro ?? EMPTY),
    documentoTipo: isUnidentified ? 'Documento' : (nameOf(DOCUMENTS, DocTipo) ?? String(DocTipo ?? EMPTY)),
    domicilio: cliente?.domicilio?.trim() || EMPTY,
    razonSocial: cliente?.nombre?.trim() || (isUnidentified ? 'Consumidor Final' : EMPTY),
  };
}

function fceOf({ Opcionales }: Detail): DatosPdf['fce'] {
  const valueOf = (id: string) =>
    Opcionales?.Opcional?.find((row) => row.Id?.trim() === id)?.Valor?.trim() || undefined;
  const cancellation = valueOf(FCE_OPTIONALS.cancellation);
  const cbu = valueOf(FCE_OPTIONALS.cbu);
  const cbuAlias = valueOf(FCE_OPTIONALS.alias);
  const transfer = valueOf(FCE_OPTIONALS.transfer);

  return {
    ...(cancellation === undefined ? {} : { anulacion: cancellation === 'S' }),
    ...(cbu ? { cbu } : {}),
    ...(cbuAlias ? { cbuAlias } : {}),
    ...(transfer ? { transferencia: FCE_TRANSFERS[transfer.toUpperCase()] ?? transfer } : {}),
  };
}

const optionalDates = ({ Concepto, FchServDesde, FchServHasta, FchVtoPago }: Detail) => ({
  ...(Concepto !== 1 && FchServDesde ? { fechaServicioDesde: FchServDesde } : {}),
  ...(Concepto !== 1 && FchServHasta ? { fechaServicioHasta: FchServHasta } : {}),
  ...(FchVtoPago ? { fechaVtoPago: FchVtoPago } : {}),
});

/** Lo que corrige una nota. */
const relatedOf = ({ CbtesAsoc, PeriodoAsoc }: Detail) => ({
  ...(CbtesAsoc?.CbteAsoc?.length
    ? {
        cbtesAsociados: CbtesAsoc.CbteAsoc.map(({ CbteFch, Nro = 0, PtoVta = 0, Tipo = 0 }) => ({
          ...(CbteFch ? { fecha: CbteFch } : {}),
          numero: Nro,
          puntoVenta: PtoVta,
          tipo: Tipo,
        })),
      }
    : {}),
  ...(PeriodoAsoc?.FchDesde && PeriodoAsoc.FchHasta
    ? { periodoAsociado: { desde: PeriodoAsoc.FchDesde, hasta: PeriodoAsoc.FchHasta } }
    : {}),
});

/** De lo que se le declaró a ARCA a lo que va en el papel. */
export function toPdfData(
  detail: Detail,
  {
    autorizacion,
    cuit,
    numero,
    puntoVenta,
    tipo,
    vencimiento,
  }: IdentidadComprobante & {
    readonly autorizacion: string | undefined;
    readonly cuit: string;
    readonly vencimiento: string | undefined;
  },
  { cliente, condicionVenta, emisor, observaciones }: ExtrasPdf,
  items?: readonly ItemPdf[],
): ResultadoPdf {
  const letter = letterOf(tipo);
  const { CbteFch, Concepto, ImpNeto, ImpOpEx, ImpTotal, ImpTotConc, ImpTrib = 0, MonCotiz = 1, MonId } = detail;

  if (!autorizacion || !vencimiento || !CbteFch || Concepto === undefined || ImpTotal === undefined || !MonId) {
    throw incomplete(
      'ARCA no mandó todo lo que tiene que decir el PDF: falta el CAE, una fecha, el total o la moneda.',
    );
  }

  const notes = [...legends(letter, detail), ...(observaciones?.trim() ? [observaciones.trim()] : [])];
  const taxes = detail.Tributos?.Tributo ?? [];
  const rates = detail.Iva?.AlicIva ?? [];
  const isIdentified = detail.DocTipo !== UNIDENTIFIED;

  return {
    datos: {
      cae: autorizacion,
      caeFechaVencimiento: toArcaDate(vencimiento),
      cbteDesde: numero,
      cbteFecha: CbteFch,
      cbteLetra: letter,
      cbteTipo: tipo,
      concepto: Concepto,
      ...(condicionVenta ? { condicionVenta } : {}),
      cotizacion: MonCotiz,
      emisor: {
        condicionIva: IVA_CONDITION_NAMES[emisor.condicionIva],
        cuit,
        domicilioComercial: emisor.domicilio,
        fechaInicioActividades: toArcaDate(emisor.inicioActividades),
        iibb: emisor.ingresosBrutos,
        razonSocial: emisor.razonSocial,
      },
      ...(FCE_CODES[letter].some((code) => code === tipo) ? { fce: fceOf(detail) ?? {} } : {}),
      ...optionalDates(detail),
      ...(ImpOpEx ? { importeExento: ImpOpEx } : {}),
      // La A discrimina el neto; en la B y la C este renglón es el subtotal.
      importeNetoGravado: letter === 'A' ? (ImpNeto ?? 0) : addAmounts(ImpTotal, -ImpTrib),
      ...(ImpTotConc ? { importeNetoNoGravado: ImpTotConc } : {}),
      importeTotal: ImpTotal,
      importeTributos: ImpTrib,
      items: items ?? genericItems(letter, detail),
      ...(rates.length > 0
        ? {
            iva: rates.map(({ Id = 0, Importe = 0 }) => ({
              descripcion: `${nameOf(IVA_RATES, Id) ?? `código ${Id}`}%`,
              id: Id,
              importe: Importe,
            })),
          }
        : {}),
      moneda: MonId,
      ...(notes.length > 0 ? { observaciones: notes.join(' · ') } : {}),
      ...relatedOf(detail),
      puntoVenta,
      receptor: receiverOf(detail, cliente),
      ...(taxes.length > 0
        ? {
            tributos: taxes.map(({ Alic, Desc, Id, Importe = 0 }) => ({
              ...(Alic === undefined ? {} : { alicuota: Alic }),
              descripcion: Desc?.trim() || `Tributo ${Id ?? ''}`.trim(),
              importe: Importe,
            })),
          }
        : {}),
    },
    faltan: [
      ...(items ? [] : (['items'] as const)),
      ...(isIdentified && !cliente?.nombre?.trim() ? (['cliente.nombre'] as const) : []),
      ...(isIdentified && !cliente?.domicilio?.trim() ? (['cliente.domicilio'] as const) : []),
    ],
  };
}

/** Los datos del PDF de lo que se acaba de emitir, con los ítems de la venta. No habla con ARCA. */
export function datosPdf(resultado: Resultado, venta: Venta, extras: ExtrasPdf): ResultadoPdf {
  if (resultado.estado !== 'aprobado') {
    throw invalid('Solo hay PDF de un comprobante aprobado: este no tiene CAE.');
  }

  const { cae, comprobante, numero, vencimientoCae } = resultado;
  const { cuit, fecha, puntoVenta, tipo, total } = comprobante;
  const prepared = prepare({ ...venta, fecha }, cuit, Date.now());

  if (
    prepared.comprobante.total !== total ||
    prepared.comprobante.tipo !== tipo ||
    prepared.comprobante.puntoVenta !== puntoVenta
  ) {
    throw invalid('La venta no es la de ese resultado: el total, el tipo o el punto de venta no coinciden.');
  }

  return toPdfData(
    prepared.detail,
    { autorizacion: cae, cuit, numero, puntoVenta, tipo, vencimiento: vencimientoCae },
    extras,
    saleItems(venta),
  );
}
