import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { lowerFirst, upperFirst } from '../../lib/text/title-case';
import { attentionPanel, batchOutcomeMark, noticePanel, sheetPanel } from '../../ui/components';
import { bold, codeSpans, panelContentWidth, uiSymbol, wrapPlainText } from '../../ui/primitives';
import { serializeBillingResult } from '../billing/billing.serialize';
import { commandTypeOf } from '../billing/billing.types.internal';
import { formatArcaMessages, formatMoneyLabel } from '../catalog/labels';
import { isCreditNoteType } from '../catalog/voucher-types';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import { emailOutcomeLines } from '../email/email-outcome.presenter';
import { issuerBanner } from '../emission/emission-banner';
import { serializeExportResult } from '../export/export.serialize';
import {
  describeLocalSave,
  localSaveOfBilling,
  localSaveOfExport,
  type LocalSaveSubject,
  reasonText,
} from '../local-data/local-save.presenter';
import { fromCents } from '../vouchers/voucher-record.values';

import { discardCommand, listCommand, retryCommand, RUN_SCHEDULED_COMMAND, shortId } from './pending-commands';
import type { RequestedPending } from './pending-discard';
import type {
  AcceptedDates,
  NotRetriedReason,
  RetriedVoucher,
  RetryDateQuestion,
  RetryItem,
  RetryResult,
} from './pending-retry.types';
import type { PendingStore, StoredPending } from './pending-store';
import { alreadyIssuedNotice } from './pending-verification';
import {
  causeText,
  checkArcaText,
  findingText,
  IN_ASSISTANT_PENDINGS,
  issuedPendingCommand,
  joinParts,
  localSaveOfPending,
  MAY_BE_THIS,
  orNull,
  rejectionText,
  repetitionText,
  saleLabel,
  saleLine,
  shortLabel,
  type Surface,
  unknownIdText,
  unsavedClientNotice,
  unsentEmailNotice,
  voucherLabel,
} from './pendings.presenter';
import { followingOf } from './scheduled-series';
import { seriesGoesOnText } from './scheduled-series.presenter';

/*
 * Cómo se ve el reintento de los pendientes: la pregunta de la fecha, la confirmación y lo que pasó con cada uno, en
 * texto y en el `--json`.
 */

type NotEmitted = Extract<RetryResult, { readonly kind: 'sin-emitir' }>;
type UnknownId = Extract<RequestedPending, { readonly typed: string }>;

/** Lo que pasó con uno de los pedidos. */
export type RetryReport =
  | {
      /** Se habría emitido así, pero nadie lo confirmó ni se pasó `--emitir`. */
      readonly item: RetryItem;
      readonly kind: 'falta-emitir';
    }
  | { readonly kind: 'id-desconocido'; readonly requested: UnknownId }
  | {
      /** No salió y se repite todos los meses: el que sigue programado (`withFollowing`). */
      readonly following?: StoredPending;
      readonly kind: 'reintentado';
      readonly result: RetryResult;
    };

/** Suma, a cada uno que no salió, el que sigue en su serie: hay que decir que se sigue repitiendo. */
export const withFollowing = (
  reports: readonly RetryReport[],
  store: Pick<PendingStore, 'listScheduled'>,
): Promise<readonly RetryReport[]> =>
  Promise.all(
    reports.map(async (report) =>
      report.kind === 'reintentado' && report.result.kind === 'sin-emitir'
        ? { ...report, following: await followingOf(report.result.pending, store) }
        : report,
    ),
  );

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);
const voucherCount = (count: number) => `${count} ${plural(count, 'comprobante', 'comprobantes')}`;
const datesText = ({ from, to }: AcceptedDates) => `del ${formatArgentineDate(from)} al ${formatArgentineDate(to)}`;

/** `$ 3.000 y 1.500 USD`: el total de cada moneda; vacío, si no se sabe. */
function totalsText(items: readonly RetryItem[]): string {
  const totals = new Map<string, number>();

  for (const { pending } of items) {
    if (pending.moneda !== undefined && pending.totalCentavos !== undefined) {
      totals.set(pending.moneda, (totals.get(pending.moneda) ?? 0) + pending.totalCentavos);
    }
  }

  return joinWithAnd([...totals].map(([currency, cents]) => formatMoneyLabel(fromCents(cents), currency)));
}

/** ` por $ 3.000, y notas de crédito por $ 1.000`: las notas de crédito restan, así que no se suman con lo demás. */
function amountText(items: readonly RetryItem[]): string {
  const isCredit = ({ pending }: RetryItem) => isCreditNoteType(pending.tipo);
  const charged = totalsText(items.filter((item) => !isCredit(item)));
  const credited = totalsText(items.filter(isCredit));

  if (!charged) {
    return credited && ` por ${credited} en notas de crédito`;
  }

  return ` por ${charged}${credited && `, y notas de crédito por ${credited}`}`;
}

const rateText = ({ cotizacion }: RetryItem) =>
  cotizacion === undefined ? undefined : `cotización ${formatExchangeRate(cotizacion)}`;

/** Lo que cambia respecto de lo que se había cargado: la fecha y el vencimiento de pago. */
function changesText({ fecha, pending, vencimiento }: RetryItem): string[] {
  return [
    ...(fecha === pending.fecha ? [] : [`Va con fecha ${formatArgentineDate(fecha)}.`]),
    ...(vencimiento ? [`El vencimiento de pago pasa al ${formatArgentineDate(vencimiento)}.`] : []),
  ];
}

/** Lo que falta para emitirlo con el comando. */
export const MISSING_EMIT = 'Falta `--emitir`.';

/** Lo que ARCLI no puede saber: si ya se facturó de otra forma. */
export const invoicedElsewhereText = (isOne = true) =>
  `Si mientras tanto ${isOne ? 'lo' : 'los'} facturaste por otro lado, como la web de ARCA u otro programa, no ${isOne ? 'lo' : 'los'} emitas de nuevo.`;

const ENVIRONMENT_IN_QUESTION = { produccion: 'PRODUCCIÓN', testing: 'testing' } as const;

/** Lo que se muestra arriba de la confirmación. `otherSale`: el dudoso que se va a emitir como otra venta. */
export function formatRetryConfirmationAsText(
  items: readonly RetryItem[],
  environment: ArcliEnvironment,
  otherSale?: StoredPending,
): string {
  const isOne = items.length === 1;

  return attentionPanel(plural(items.length, 'Emitir un pendiente', 'Emitir los pendientes'), [
    invoicedElsewhereText(isOne),
    '',
    bold(
      `Vamos a emitir ${voucherCount(items.length)} en ${ENVIRONMENT_IN_QUESTION[environment]}${amountText(items)}.`,
    ),
    ...items.flatMap((item) => [
      '',
      shortLabel(item.pending),
      ...[joinParts([saleLine(item.pending), rateText(item)]), ...changesText(item)].map((line) => `  ${line}`),
    ]),
    ...(otherSale?.hallazgo
      ? [
          '',
          repetitionText(otherSale)
            ? `${repetitionText(otherSale)}. Este va como otra venta.`
            : `En su número, ARCA tiene un comprobante ${findingText(otherSale.hallazgo)}. Este va como otra venta, con un número nuevo.`,
        ]
      : []),
  ]);
}

/** Lo que se muestra arriba de la pregunta por la fecha. */
export function formatRetryDatesAsText({ accepted, pendings }: RetryDateQuestion): string {
  return attentionPanel(plural(pendings.length, 'Fecha vencida', 'Fechas vencidas'), [
    `ARCA ya no acepta la fecha de ${plural(pendings.length, 'este comprobante', `estos ${pendings.length} comprobantes`)}. Acepta ${datesText(accepted)}.`,
    ...pendings.flatMap((pending) => ['', shortLabel(pending), `  ${saleLine(pending)}`]),
  ]);
}

/** Una fecha escrita que ARCA no acepta. */
export const notAcceptedDateText = (accepted: AcceptedDates) => `ARCA acepta ${datesText(accepted)}.`;

/** La venta igual que hay que resolver antes: cuál es y cómo. */
function waitingText(
  pending: StoredPending,
  other: StoredPending,
  environment: ArcliEnvironment,
  surface: Surface,
): string {
  const name = lowerFirst(voucherLabel(other));

  // No está en la lista hasta que se sabe si se cortó.
  if (other.estado === 'enviando') {
    return `Una venta igual, que puede ser la misma, se está enviando: ${name}. Sigue pendiente: probá de nuevo en unos minutos.`;
  }

  const found =
    other.creadoEl > pending.creadoEl
      ? 'Después de cargarlo se cargó una venta igual, que puede ser la misma y sigue pendiente'
      : 'Cuando lo cargaste había una venta igual, que puede ser la misma y sigue pendiente';

  return `${found}: ${name}. Primero resolvé esa${
    surface === 'asistente' ? `: elegila ${IN_ASSISTANT_PENDINGS}` : ` con ${retryCommand(environment, shortId(other))}`
  }.`;
}

/** Uno programado que no se llegó a soltar sale solo la próxima vez. */
const staysText = ({ estado }: StoredPending) =>
  estado === 'programado'
    ? `sigue programado y sale la próxima vez que corras ${RUN_SCHEDULED_COMMAND}`
    : 'sigue pendiente';

function notEmittedText(
  { accepted, cause, failure, pending, reason, waitsFor }: NotEmitted,
  environment: ArcliEnvironment,
  surface: Surface,
): string {
  const label = voucherLabel(pending);
  const id = shortId(pending);
  const inAssistant = surface === 'asistente';
  const choose = `elegilo ${IN_ASSISTANT_PENDINGS}`;

  // Exhaustivo: un motivo nuevo del motor no compila sin su texto.
  switch (reason) {
    case 'a-destiempo':
    case 'item-guardado': {
      const why = cause instanceof AppError ? cause.message : 'ya no puede salir solo';

      return `${label}: no se emitió, porque ${why}. Quedó en los pendientes: ${
        inAssistant
          ? `para emitirlo igual, ${choose} y "Emitirlo"; para sacarlo de la lista, "Descartarlo".`
          : `para emitirlo igual, ${retryCommand(environment, id)}; para sacarlo de la lista, ${discardCommand(environment, id)}.`
      }`;
    }
    case 'arca-no-contesta':
      return `${label}: no se mandó, porque no pudimos consultar ARCA${causeText(cause)}. ${upperFirst(staysText(pending))}${pending.numero === undefined ? '' : ' y puede estar emitido'}: probá de nuevo en unos minutos. ${upperFirst(checkArcaText(surface))} ves si ARCA responde.`;
    case 'base-no-disponible':
      return `${label}: no se mandó, porque no se pudo usar la base de pendientes de esta computadora${failure ? `: ${reasonText(failure)}` : ''}. ${upperFirst(staysText(pending))}.`;
    case 'cancelado':
      return `${label}: no se mandó${causeText(cause)}, ${staysText(pending)}.`;
    case 'distinto-del-enviado':
      return `${label}: no se mandó, porque con los datos de ahora quedaría con otro receptor o total que el que ya se había enviado. Sigue pendiente: si lo querés emitir distinto, primero ${inAssistant ? `${choose} y "Descartarlo"` : `descartalo con ${discardCommand(environment, id)}`}.`;
    case 'dudoso': {
      const found =
        repetitionText(pending) ?? `${MAY_BE_THIS}${pending.hallazgo ? `: ${findingText(pending.hallazgo)}` : ''}`;
      const discard = inAssistant ? '"Descartarlo"' : discardCommand(environment, id);
      const emit = inAssistant
        ? 'elegí "Es otra venta, emitirla"'
        : `emitilo con ${retryCommand(environment, id, '--es-otra-venta')}`;

      return `${label}: no se mandó. ${found}. ${
        inAssistant ? `Comparalo con el tuyo y ${choose}. Si` : 'Comparalo con el tuyo: si'
      } es el mismo, ya está emitido y lo sacás de la lista con ${discard}. Si es otra venta, ${emit}.`;
    }
    case 'entrada-invalida':
      return `${label}: no se mandó, porque los datos cargados ya no son válidos${causeText(cause)}. Sigue pendiente: ${inAssistant ? `${choose}, "Descartarlo",` : `descartalo con ${discardCommand(environment, id)}`} y emitilo de nuevo corregido.`;
    case 'fecha':
      return `${label}: no se mandó, porque ARCA no acepta su fecha${pending.fecha ? ` (${formatArgentineDate(pending.fecha)})` : ''}. ${
        accepted
          ? `Acepta ${datesText(accepted)}: ${inAssistant ? `para emitirlo con una de esas, ${choose} y "Elegir otra fecha"` : 'elegí una con `--fecha`'}.`
          : 'Hoy ninguna sirve, porque el último emitido de su tipo y punto de venta tiene una fecha posterior a las que acepta: probá otro día.'
      } Sigue pendiente.`;
    case 'numero-tomado':
      return `${label}: no se emitió, porque otro programa ocupó cada número con que lo mandamos. Sigue pendiente: probá de nuevo cuando el otro programa termine.`;
    case 'otro-arcli-lo-emite':
      // Por su id: el número con que lo está mandando el otro todavía puede cambiar, y terminar siendo el de otra venta.
      return `${saleLabel(pending)}: no se mandó, porque ${pending.estado === 'enviando' ? 'lo está emitiendo otro ARCLI' : 'otro ARCLI lo tomó primero'}. Mirá cómo quedó ${inAssistant ? IN_ASSISTANT_PENDINGS : `con ${listCommand(environment)}`}.`;
    case 'otro-sin-confirmar':
      return `${label}: no se mandó${
        waitsFor
          ? `. ${waitingText(pending, waitsFor, environment, surface)}`
          : ', porque uno anterior de su tipo y punto de venta quedó en duda. Sigue pendiente: primero hay que saber qué pasó con ese.'
      }`;
    case 'programado':
      return `${label}: está programado y todavía no salió. El día que le toca lo emite ${RUN_SCHEDULED_COMMAND}.`;
    case 'rechazado':
      return `${label}: ARCA lo rechazó${rejectionText(pending)}, así que no está emitido. Quedó para revisar: ${
        inAssistant
          ? `para volver a mandarlo, ${choose} y "Emitirlo"; para sacarlo de la lista, "Descartarlo".`
          : `para volver a mandarlo, ${retryCommand(environment, id)}; para sacarlo de la lista, ${discardCommand(environment, id)}.`
      }`;
    case 'sin-confirmar':
      return `${label}: no se sabe si se emitió, puede estar emitido. No lo repitas por otro lado: en unos minutos ${
        inAssistant
          ? `${choose} y "Emitirlo", que primero lo consulta en ARCA.`
          : `corré ${retryCommand(environment, id)}, que primero lo consulta en ARCA.`
      }`;
    case 'ya-descartado':
      return `${label}: ya estaba descartado, así que no se mandó.`;
  }
}

/** El que ya no tiene sus datos (`emptyClosed`) no tiene a quién ni cuánto. */
const saleLines = (pending: StoredPending) => (pending.totalCentavos === undefined ? [] : [saleLine(pending)]);

/** Qué pasó con uno, en una frase: el `mensaje` del `--json`, y en texto si no se emitió. */
export function retryMessage(report: RetryReport, environment: ArcliEnvironment, surface: Surface = 'comando'): string {
  switch (report.kind) {
    case 'falta-emitir': {
      const { item } = report;
      const rate = rateText(item);

      return `${[`${voucherLabel(item.pending)}: no está emitido y se puede emitir${rate ? `, con ${rate}` : ''}.`, ...changesText(item)].join(' ')} ${MISSING_EMIT}`;
    }
    case 'id-desconocido':
      return unknownIdText(report.requested, environment);
    case 'reintentado': {
      const { result } = report;

      if (result.kind === 'sin-emitir') {
        return [notEmittedText(result, environment, surface), ...seriesGoesOnText(report.following)].join(' ');
      }

      const cae = result.cae ? ` (CAE ${result.cae})` : '';

      return `${voucherLabel(result.pending)}: ${result.kind === 'emitido' ? 'se emitió' : 'ya estaba emitido, no se volvió a mandar'}${cae}.`;
    }
  }
}

type Outcome = RetryResult['kind'];

const outcomeOf = (report: RetryReport): Outcome => (report.kind === 'reintentado' ? report.result.kind : 'sin-emitir');
const countOf = (reports: readonly RetryReport[], outcome: Outcome) =>
  reports.filter((report) => outcomeOf(report) === outcome).length;

/** Dónde quedó el PDF o, como al reintentar no se genera, con qué hacerlo. */
function pdfLine(pending: StoredPending, voucher: RetriedVoucher | undefined, environment: ArcliEnvironment): string[] {
  const pdf = voucher?.result.pdf;

  if (pdf && 'path' in pdf) {
    return [`PDF: ${pdf.path}`];
  }

  const command = issuedPendingCommand(pending, environment, 'pdf generar', {
    voucherType: voucher?.servicio === 'wsfe' ? commandTypeOf(voucher.result) : undefined,
  });

  return command ? [`PDF: \`${command}\``] : [];
}

/** El ícono con su texto al lado, alineado al partirse. */
function block(report: RetryReport, environment: ArcliEnvironment, surface: Surface): string {
  const indent = '  ';
  const width = panelContentWidth('wide') - indent.length;
  const wrap = (text: string) => wrapPlainText(codeSpans(text), width);
  const withMark = (mark: string, lines: readonly string[]) =>
    lines.map((line, index) => (index === 0 ? `${mark} ${line}` : `${indent}${line}`)).join('\n');

  if (report.kind === 'reintentado' && report.result.kind !== 'sin-emitir') {
    const { cae, kind, pending, voucher } = report.result;

    return withMark(batchOutcomeMark('ok'), [
      ...wrap(`${voucherLabel(pending)}${kind === 'ya-emitido' ? ' (ya estaba emitido)' : ''}`).map((line) =>
        bold(line),
      ),
      ...[
        ...saleLines(pending),
        ...(cae ? [`CAE ${cae}`] : []),
        ...pdfLine(pending, voucher, environment),
        ...(voucher?.result.email ? emailOutcomeLines(voucher.result.email) : []),
      ].flatMap(wrap),
    ]);
  }

  const isRejected = report.kind === 'reintentado' && isRejection(report.result);
  const mark = report.kind === 'falta-emitir' ? 'pending' : isRejected ? 'problem' : 'warning';

  return withMark(batchOutcomeMark(mark), wrap(retryMessage(report, environment, surface)));
}

/** `Se emitieron 2, 1 ya estaba emitido y 1 sigue sin resolver.` Uno sin confirmar no se da por no emitido. */
function countsText(reports: readonly RetryReport[]): string {
  const emitted = countOf(reports, 'emitido');
  const already = countOf(reports, 'ya-emitido');
  const left = countOf(reports, 'sin-emitir');

  return `${joinWithAnd([
    ...(emitted > 0 ? [`${plural(emitted, 'Se emitió', 'Se emitieron')} ${emitted}`] : []),
    ...(already > 0 ? [`${already} ya ${plural(already, 'estaba emitido', 'estaban emitidos')}`] : []),
    ...(left > 0 ? [`${left} ${plural(left, 'sigue', 'siguen')} sin resolver`] : []),
  ])}.`;
}

/** Cuántos se emitirían y por cuánto, sin `--emitir`. */
function missingEmitText(reports: readonly RetryReport[], environment: ArcliEnvironment): string[] {
  const items = reports.flatMap((report) => (report.kind === 'falta-emitir' ? [report.item] : []));

  return items.length === 0
    ? []
    : [
        `${plural(items.length, 'Se puede', 'Se pueden')} emitir ${voucherCount(items.length)} en ${formatEnvironmentLabel(environment)}${amountText(items)}. No se mandó nada: si no los facturaste por otro lado, sumá \`--emitir\`.`,
      ];
}

/** Lo que pasó con todos: cuántos de cada resultado y, de cada uno, su CAE o por qué no. */
export function formatRetryAsText(
  reports: readonly RetryReport[],
  environment: ArcliEnvironment,
  title = 'Reintentar pendientes',
  surface: Surface = 'comando',
): string {
  if (reports.length === 0) {
    return noticePanel(
      `No hay comprobantes pendientes para reintentar en ${formatEnvironmentLabel(environment)}.`,
      'muted',
    );
  }

  const width = panelContentWidth('wide');
  const isOnlyMissing = reports.every(({ kind }) => kind === 'falta-emitir');
  const summary = [...(isOnlyMissing ? [] : [countsText(reports)]), ...missingEmitText(reports, environment)].flatMap(
    (text) => wrapPlainText(codeSpans(text), width),
  );

  return [
    ...issuerBanner(),
    sheetPanel(
      `${title} ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`,
      [
        summary.map((line) => bold(line)).join('\n'),
        ...reports.map((report) => block(report, environment, surface)),
      ].join('\n\n'),
    ),
  ].join('\n\n');
}

/** Sin ids quedan afuera los que tiene que mirar una persona. */
export function leftForReviewNotice(
  count: number,
  environment: ArcliEnvironment,
  surface: Surface = 'comando',
): string[] {
  return count === 0
    ? []
    : [
        `${plural(count, 'Quedó 1 afuera', `Quedaron ${count} afuera`)} porque ${plural(count, 'hay que revisarlo', 'hay que revisarlos')} antes: ARCA ${plural(count, 'lo', 'los')} rechazó o puede tener${plural(count, 'lo', 'los')}. ${plural(count, 'Miralo', 'Miralos')} ${
          surface === 'asistente'
            ? `${IN_ASSISTANT_PENDINGS} y, para reintentar uno, elegilo.`
            : `con ${listCommand(environment)} y, para reintentar uno, nombrá su id.`
        }`,
      ];
}

/** Los que se reintentaron, sin los ids desconocidos ni los que falta confirmar. */
export const resultsOf = (reports: readonly RetryReport[]): readonly RetryResult[] =>
  reports.flatMap((report) => (report.kind === 'reintentado' ? [report.result] : []));

export const localSaveOfVoucher = (voucher: RetriedVoucher): LocalSaveSubject | undefined =>
  voucher.servicio === 'wsfe' ? localSaveOfBilling(voucher.result) : localSaveOfExport(voucher.result);

/** Lo que pasó al guardar cada uno que tiene CAE, también si no se pudo armar su comprobante. */
export const retryLocalSaves = (
  results: readonly RetryResult[],
  environment: ArcliEnvironment,
): ReadonlyArray<LocalSaveSubject | undefined> =>
  results.map((result) => {
    if (result.kind === 'sin-emitir') {
      return undefined;
    }

    return result.voucher
      ? localSaveOfVoucher(result.voucher)
      : result.kind === 'ya-emitido' && result.notShown
        ? localSaveOfPending(result.pending, { cae: result.cae, ...result.notShown }, environment)
        : undefined;
  });

/** Que ya estaba emitido, de uno cuyo comprobante no se pudo armar: armado, está en sus `warnings`. */
const notShownNotice = (result: RetryResult): string[] =>
  result.kind === 'ya-emitido' && result.notShown
    ? [`${voucherLabel(result.pending)}. ${alreadyIssuedNotice(result.notShown.unidentifiedReceiver)}`]
    : [];

/** Para el `--json`, los avisos de los que salen con `comprobante` en `null`: no tienen otro lugar que los de arriba. */
export const retryNotShownNotices = (reports: readonly RetryReport[], environment: ArcliEnvironment): string[] =>
  reports.flatMap((report) =>
    report.kind === 'reintentado' && report.result.kind === 'ya-emitido' && report.result.notShown
      ? [
          ...notShownNotice(report.result),
          ...retryLocalSaves([report.result], environment).flatMap((save) => (save ? describeLocalSave(save) : [])),
        ]
      : [],
  );

/** En texto, los avisos y las observaciones de ARCA de los que tienen CAE. En el `--json` van en su `comprobante`. */
export function retryVoucherNotices(reports: readonly RetryReport[]): string[] {
  return reports.flatMap((report) => {
    if (report.kind !== 'reintentado' || report.result.kind === 'sin-emitir') {
      return [];
    }

    if (!report.result.voucher) {
      return notShownNotice(report.result);
    }

    const { pending, voucher } = report.result;
    const { response, warnings = [] } = voucher.result;
    const fromArca: readonly unknown[] = [
      ...response.observaciones.map((text) => ({ mensaje: text })),
      ...response.errors,
      ...response.events,
    ];

    return [
      ...warnings.map((warning) => `${voucherLabel(pending)}. ${warning}`),
      ...(fromArca.length > 0
        ? [`${voucherLabel(pending)}: está emitido, y ARCA avisó:\n${formatArcaMessages(fromArca)}`]
        : []),
    ];
  });
}

/**
 * Lo que se había pedido con el comprobante y reintentarlo no hace: guardar el cliente y mandar el email, salvo que recién
 * se haya mandado. El que cerró otro ARCLI no lo dice: lo hizo o lo avisó él.
 */
export const retryLeftUndoneNotices = (
  reports: readonly RetryReport[],
  environment: ArcliEnvironment,
  surface: Surface = 'comando',
): string[] =>
  reports.flatMap((report) =>
    report.kind === 'reintentado' &&
    report.result.kind !== 'sin-emitir' &&
    (report.result.voucher || (report.result.kind === 'ya-emitido' && report.result.notShown))
      ? [
          ...unsavedClientNotice(report.result.pending),
          ...(report.result.voucher?.result.email
            ? []
            : unsentEmailNotice(report.result.pending, environment, surface)),
        ]
      : [],
  );

const serializeVoucher = (voucher: RetriedVoucher | undefined) =>
  voucher === undefined
    ? null
    : voucher.servicio === 'wsfe'
      ? serializeBillingResult(voucher.result)
      : serializeExportResult(voucher.result);

/** Los `motivo` del `--json`, que son contrato: los del motor y los del comando. */
export type RetryReason = 'ambiguo' | 'falta-emitir' | 'no-existe' | NotRetriedReason;

function reasonOf(report: RetryReport): null | RetryReason {
  switch (report.kind) {
    case 'falta-emitir':
      return 'falta-emitir';
    case 'id-desconocido':
      return report.requested.reason;
    case 'reintentado':
      return report.result.kind === 'sin-emitir' ? report.result.reason : null;
  }
}

function idOf(report: RetryReport): string {
  switch (report.kind) {
    case 'falta-emitir':
      return report.item.pending.id;
    case 'id-desconocido':
      return report.requested.typed;
    case 'reintentado':
      return report.result.pending.id;
  }
}

/** El `--json` de `reintentar`: un resultado por pendiente, con todas las claves siempre. */
export function serializeRetry(
  reports: readonly RetryReport[],
  environment: ArcliEnvironment,
  avisos: readonly string[],
) {
  return {
    entorno: environment,
    ...issuerJson(),
    emitidos: countOf(reports, 'emitido'),
    yaEmitidos: countOf(reports, 'ya-emitido'),
    sinEmitir: countOf(reports, 'sin-emitir'),
    resultados: reports.map((report) => {
      const issued = report.kind === 'reintentado' && report.result.kind !== 'sin-emitir' ? report.result : undefined;

      return {
        id: idOf(report),
        resultado: outcomeOf(report),
        motivo: reasonOf(report),
        cae: orNull(issued?.cae),
        comprobante: serializeVoucher(issued?.voucher),
        mensaje: retryMessage(report, environment),
      };
    }),
    avisos: [...avisos],
  };
}

const isRejection = (result: RetryResult) => result.kind === 'sin-emitir' && result.reason === 'rechazado';

/** Si ARCA rechazó alguno: sale con otro código. */
export const hasRejection = (reports: readonly RetryReport[]) =>
  reports.some((report) => report.kind === 'reintentado' && isRejection(report.result));

/** Si no quedó ninguno de los pedidos. */
export const isAllIssued = (reports: readonly RetryReport[]) => countOf(reports, 'sin-emitir') === 0;

/** Alguno de los pedidos no se emitió, o no se sabe. */
export function notEmittedError(reports: readonly RetryReport[], exitCode: number): AppError {
  const left = countOf(reports, 'sin-emitir');
  const suggestion = 'El motivo de cada uno está en `resultados`.';

  return new AppError(
    reports.length === 1
      ? 'El pendiente sigue sin resolver.'
      : `${plural(left, 'Sigue', 'Siguen')} sin resolver ${left} de ${reports.length} pendientes.`,
    {
      code: 'PENDING_NOT_EMITTED',
      exitCode,
      suggestion: reports.some(({ kind }) => kind === 'falta-emitir')
        ? `Para emitir hace falta \`--emitir\`. ${suggestion}`
        : suggestion,
    },
  );
}

/** `--es-otra-venta` sin un solo id. */
export function otherSaleIdError(): InputValidationError {
  return new InputValidationError(
    '`--es-otra-venta` va con el id de un solo pendiente: no se consultó ni se emitió nada.',
    undefined,
    'Mirá los ids con `arcli pendientes` y resolvé de a uno: `arcli pendientes reintentar <id> --es-otra-venta`.',
  );
}

/** `--es-otra-venta` con uno que no está en duda. */
export function notDoubtfulError(pending: StoredPending, environment: ArcliEnvironment): InputValidationError {
  return new InputValidationError(
    `${saleLabel(pending)}: \`--es-otra-venta\` es solo para uno que ARCA puede tener ya emitido, y este no está en duda. No se emitió nada.`,
    undefined,
    `Para reintentarlo, sacá \`--es-otra-venta\`: ${retryCommand(environment, shortId(pending))}.`,
  );
}
