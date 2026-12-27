import { joinWithAnd } from '../../lib/text/join-with-and';
import { resolveIvaRateLabel } from '../../modules/billing/billing.amounts';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { formatAssociatedPeriod } from '../../modules/billing/billing.display';
import type {
  UnnumberedVoucherRequest,
  VoucherRequestAssociated,
  VoucherRequestPeriod,
} from '../../modules/billing/voucher-request';
import {
  formatConceptLabel,
  formatDateLabel,
  formatDecimalLabel,
  formatMoneyLabel,
} from '../../modules/catalog/labels';
import { formatVoucherWithArticle, type NamedVoucher } from '../../modules/catalog/voucher-names';
import { namedVoucherKind } from '../../modules/catalog/voucher-types';
import { formatClientDocument } from '../../modules/clients/client-rules';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { itemCountText } from '../../modules/items/items.presenter';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { repeatedSalesQuestion } from '../../modules/pending/repeated-sale.presenter';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { truncateVisible, uiSymbol } from '../../ui/primitives';
import { formatShortQuestion } from '../emission-texts';

import type { ChangeRow } from './mcp-tool';

/*
 * Los dos renglones que van pegados a la pregunta del cuadro. Claude Code muestra solo los tres primeros y corta cada uno
 * por la derecha: lo que decide va primero, y un texto libre no puede tapar lo que sigue.
 */

/** Lo que ocupa un texto libre en el resumen. Entero, está en el detalle. */
const MAX_FREE_TEXT = 28;

export const shortText = (value: string): string => truncateVisible(value, MAX_FREE_TEXT, uiSymbol('ellipsis'));

/** Quién es: `Acme SA (CUIT 30-70996581-2)`. El documento se ve aunque el nombre sea largo. */
export const identityText = (name: string | undefined, detail: string): string =>
  name === undefined ? detail : `${shortText(name)} (${detail})`;

/** Los avisos van abajo, donde pueden no verse. Sin ninguno, nada. */
export const noticesText = (count: number): string | undefined =>
  count === 0 ? undefined : `Hay ${count === 1 ? '1 aviso' : `${count} avisos`}`;

/** `Punto de venta: 3 → 5`. */
export const changeText = ({ ahora, antes, dato }: ChangeRow): string =>
  `${shortText(dato)}: ${antes === undefined ? '' : `${shortText(antes)} ${uiSymbol('arrow')} `}${ahora}`;

/** Uno o dos cambios, enteros; con más, el primero y cuáles son los otros. Con una nota, va en lugar del segundo. */
export function changeSummary(rows: readonly ChangeRow[], [note]: readonly string[] = []): string[] {
  const [first, ...others] = rows;

  if (!first) {
    return [];
  }

  if (note !== undefined) {
    return [changeText(first), note];
  }

  const [second] = others;

  return [
    changeText(first),
    ...(second === undefined
      ? []
      : [
          others.length === 1
            ? changeText(second)
            : `Y ${others.length} más: ${others.map(({ dato }) => dato).join(', ')}`,
        ]),
  ];
}

/** Lo que se agrega, y cuántos datos son: `5 datos: Documento, Razón social…`. */
export const addedSummary = (what: string, rows: readonly ChangeRow[]): string[] => [
  what,
  `${rows.length === 1 ? '1 dato' : `${rows.length} datos`}: ${rows.map(({ dato }) => dato).join(', ')}`,
];

/** Lo que dice la casilla del sí. */
export const EMIT_LABEL = 'Sí, emitir';

/**
 * La pregunta del cuadro. `isRepeated`: hay otra que puede ser la misma, y el sí es que no lo es. `scheduledAlike`: las iguales
 * que están programadas (`scheduledAlikeIn`). `when`: para programarla, qué día.
 */
export function emissionQuestion(
  kind: NamedVoucher,
  entorno: ArcliEnvironment,
  {
    amount,
    isRepeated,
    scheduledAlike = [],
    verb,
    when,
  }: {
    readonly amount: string | undefined;
    readonly isRepeated: boolean;
    readonly scheduledAlike?: readonly string[];
    /** Al cambiar uno programado. */
    readonly verb?: 'Cambiamos';
    readonly when?: string;
  },
): string {
  const subject = formatVoucherWithArticle(kind);

  return [
    // En la pregunta: programadas las dos, el día que salen nada frena la segunda.
    ...(scheduledAlike.length > 0 ? [`Ya hay ${scheduledAlike.join(' y ')}.`] : []),
    ...(isRepeated || scheduledAlike.length > 0 ? [repeatedSalesQuestion(1).message] : []),
    formatShortQuestion(verb ?? (when === undefined ? 'Emitimos' : 'Programamos'), entorno, { amount, subject, when }),
  ].join(' ');
}

/** `$ 1.000`, o `100 USD (cotización 1.450)`. */
export const amountText = ({ ImpTotal, MonCotiz, MonId }: UnnumberedVoucherRequest): string =>
  `${formatMoneyLabel(ImpTotal, MonId)}${
    isForeignCurrency({ currencyCode: MonId }) ? ` (cotización ${formatDecimalLabel(MonCotiz)})` : ''
  }`;

/** Sobre qué va una nota: `Sobre Factura C 00003-00000041`, o `Sobre el período 01/11/2026 al 15/11/2026`. */
export function associatedText({
  CbtesAsoc = [],
  PeriodoAsoc,
}: {
  readonly CbtesAsoc?: ReadonlyArray<Pick<VoucherRequestAssociated, 'Nro' | 'PtoVta' | 'Tipo'>>;
  readonly PeriodoAsoc?: Partial<VoucherRequestPeriod>;
}): string | undefined {
  const [first, ...others] = CbtesAsoc;

  if (first) {
    const { displayName: name } = namedVoucherKind(first.Tipo);

    return `Sobre ${name} ${formatVoucherNumber(first.PtoVta, first.Nro)}${others.length > 0 ? ` y ${others.length} más` : ''}`;
  }

  return PeriodoAsoc && `Sobre el período ${formatAssociatedPeriod(PeriodoAsoc)}`;
}

/** `IVA 21% y 10,5%`. La C no lo informa. */
const ivaText = ({ Iva = [] }: UnnumberedVoucherRequest) =>
  Iva.length === 0 ? undefined : `IVA ${joinWithAnd(Iva.map(({ Id }) => resolveIvaRateLabel(Id) ?? String(Id)))}`;

/** Lo de uno programado: si sale solo y, en lugar de la fecha, qué día, si se repite y qué puede cambiar hasta entonces. */
export interface ScheduleSummary {
  readonly alone: string;
  readonly day: readonly string[];
}

interface SummaryData {
  readonly avisos: number;
  readonly issued: ReadonlyArray<{ readonly numero: number; readonly puntoVenta: number }>;
  readonly items: number;
  readonly name: string | undefined;
  /** Con una igual programada: `Esta, en testing por $ 1.000`. La pregunta es larga y se puede cortar antes de decirlo. */
  readonly otherSale?: string;
  readonly schedule?: ScheduleSummary;
}

/** Lo que hay que mirar antes de emitir o programar, en dos renglones. Si ya hay una igual, la primera cosa es esa. */
export function emissionSummary(
  solicitud: UnnumberedVoucherRequest,
  { avisos, issued, items, name, otherSale, schedule }: SummaryData,
): string[] {
  const { CbteFch, Concepto, DocNro, DocTipo, FchServDesde, FchServHasta, FchVtoPago, MonId, PtoVta } = solicitud;
  const associated = associatedText(solicitud);
  const last = issued.at(-1);
  const document =
    DocNro === 0 ? undefined : formatClientDocument({ numeroDocumento: String(DocNro), tipoDocumento: DocTipo });
  const receiver = [
    noticesText(avisos),
    associated,
    `Para ${identityText(name, document ?? 'Consumidor final')}`,
    schedule?.alone,
  ];
  const pointOfSale = `punto de venta ${PtoVta}`;
  const iva = ivaText(solicitud);
  const untaxed = [
    solicitud.ImpOpEx ? `exento ${formatMoneyLabel(solicitud.ImpOpEx, MonId)}` : undefined,
    solicitud.ImpTotConc ? `no gravado ${formatMoneyLabel(solicitud.ImpTotConc, MonId)}` : undefined,
  ];
  const day = schedule?.day ?? [`Fecha ${formatDateLabel(CbteFch)}`];
  const dates = [
    FchServDesde && `período ${formatDateLabel(FchServDesde)} al ${formatDateLabel(FchServHasta)}`,
    FchVtoPago && `vence ${formatDateLabel(FchVtoPago)}`,
  ];

  return last
    ? [
        `Ya emitiste ${issued.length === 1 ? 'una igual,' : `${issued.length} iguales, la última`} N° ${formatVoucherNumber(last.puntoVenta, last.numero)}. Aceptá solo si es otra venta.`,
        // El día de uno programado va antes que a quién: más atrás se puede cortar.
        joinParts([
          otherSale,
          ...(schedule ? [...day, ...receiver] : [...receiver, ...day]),
          ...dates,
          iva,
          ...untaxed,
        ]),
      ]
    : [
        joinParts([
          otherSale,
          ...receiver,
          iva,
          // En una nota va al final: el del comprobante asociado, que suele ser el mismo, ya se ve.
          associated ? undefined : pointOfSale,
          ...untaxed,
          formatConceptLabel(Concepto),
          items === 0 ? undefined : itemCountText(items),
        ]),
        joinParts([...day, ...dates, associated && pointOfSale]),
      ];
}
