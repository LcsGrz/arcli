import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { attentionPanel, listingPanel, noticePanel } from '../../ui/components';
import { bold, colorize, panelContentWidth, uiSymbol, wrapPlainText } from '../../ui/primitives';
import { formatMoneyLabel, formatNumericLabel } from '../billing/billing.labels';
import { getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import type { VoucherRequest } from '../billing/voucher-request';
import { clientVoucherName } from '../clients/clients.presenter';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';
import { describeLocalSave, reasonText } from '../local-data/local-save.presenter';
import { formatReceiver } from '../vouchers/voucher-history.presenter';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';

import type { DiscardQuestion, DiscardResult, NumberSeen, RequestedPending } from './pending-discard';
import type { PendingFindingInput, StoredPending } from './pending-store';
import { waitText } from './pending-times';
import { UNIDENTIFIED_RECEIVER_NOTICE } from './pending-verification';

/*
 * Cómo se ven los comprobantes pendientes: la lista y lo que pasó al descartar cada uno, en texto y en el `--json`. Lo
 * lee quien factura: qué pasó con cada uno y qué puede hacer.
 */

/** Lo que se muestra de un id: alcanza para escribirlo. */
const SHORT_ID_LENGTH = 8;

const orNull = <T>(value: T | undefined): T | null => value ?? null;
const inPesosOrCurrency = (cents: number | undefined, currency: string | undefined) =>
  cents === undefined ? undefined : formatMoneyLabel(fromCents(cents), currency);
const joinParts = (parts: ReadonlyArray<string | undefined>) =>
  parts.filter(Boolean).join(` ${uiSymbol('separator')} `);

/** Un documento de solo dígitos, con sus guiones o puntos; un nombre, igual. */
const documentText = (receiver: string) =>
  /^\d{1,10}$/.test(receiver) ? formatNumericLabel(Number(receiver)) : formatCuit(receiver);

/** `Factura C 00002-00000041`, con el que se mandó aunque lo haya perdido; sin número, el punto de venta y el id. */
function voucherLabel({ hallazgo, id, numero = hallazgo?.numero, puntoVenta, tipo }: StoredPending): string {
  const name = clientVoucherName(tipo);

  return numero === undefined
    ? `${name} del punto de venta ${puntoVenta} (${id.slice(0, SHORT_ID_LENGTH)})`
    : `${name} ${formatVoucherNumber(puntoVenta, numero)}`;
}

function receiverLabel({ contexto, receptor, servicio, solicitud }: StoredPending): string {
  if (contexto?.receptorNombre) {
    return contexto.receptorNombre;
  }

  if (servicio === 'wsfe' && solicitud) {
    const { DocNro, DocTipo } = solicitud as VoucherRequest;

    return formatReceiver({ documentNumber: DocNro, documentTypeCode: DocTipo });
  }

  return receptor === undefined ? 'Consumidor final' : documentText(receptor);
}

/** A quién, de cuándo y por cuánto. */
const saleLine = (pending: StoredPending) =>
  joinParts([
    receiverLabel(pending),
    pending.fecha && formatArgentineDate(pending.fecha),
    inPesosOrCurrency(pending.totalCentavos, pending.moneda),
  ]);

/** Lo que ARCA tiene en el número: `del 17/11/2026, por $ 99.999,00, a Acme Inc., con CAE 75123456789012`. */
function findingText({ cae, fecha, moneda, receptor, totalCentavos }: PendingFindingInput): string {
  const total = inPesosOrCurrency(totalCentavos, moneda);

  return [
    fecha && `del ${formatArgentineDate(fecha)}`,
    total && `por ${total}`,
    receptor && `a ${documentText(receptor)}`,
    cae ? `con CAE ${cae}` : 'sin CAE',
  ]
    .filter(Boolean)
    .join(', ');
}

const MAY_BE_THIS = 'ARCA tiene en ese número un comprobante que puede ser este';

/** Qué pasó con uno de la lista y qué quiere decir. */
function statusText({ enviadoEl, error, estado, hallazgo, motivo }: StoredPending): string {
  if (estado === 'sin-enviar') {
    return enviadoEl === undefined
      ? 'Sin enviar: no se llegó a mandar a ARCA, así que no está emitido.'
      : 'Sin enviar: su número lo ocupó otro comprobante en ARCA, así que este no está emitido.';
  }

  if (estado === 'a-revisar' && motivo === 'dudoso') {
    return `Para revisar: ${MAY_BE_THIS}${hallazgo ? ` (${findingText(hallazgo)})` : ''}. No lo repitas sin compararlo.`;
  }

  if (estado === 'a-revisar') {
    return `Para revisar: al volver a enviarlo, ARCA lo rechazó${error ? ` (${error.texto.replace(/\.$/, '')})` : ''}.`;
  }

  return 'Sin confirmar: se envió a ARCA y no hubo una respuesta clara. Puede estar emitido: no lo repitas sin revisarlo.';
}

const discardCommand = (environment: ArcliEnvironment, id = '<id>') =>
  `\`arcli pendientes descartar ${id} --${environment}\``;
const listCommand = (environment: ArcliEnvironment) => `\`arcli pendientes --${environment}\``;

/** El aviso de los que hay en el otro entorno. */
export function otherEnvironmentNotice(count: number, environment: ArcliEnvironment): string {
  const noun = count === 1 ? 'comprobante pendiente' : 'comprobantes pendientes';

  return `También hay ${count} ${noun} en ${formatEnvironmentLabel(environment)}: miralos con ${listCommand(environment)}.`;
}

export function formatPendingsAsText(pendings: readonly StoredPending[], environment: ArcliEnvironment): string {
  if (pendings.length === 0) {
    return noticePanel(`No hay comprobantes pendientes en ${formatEnvironmentLabel(environment)}.`, 'muted');
  }

  const indent = '  ';
  const width = panelContentWidth('wide') - indent.length;
  const blocks = pendings.map((pending) => {
    const name = clientVoucherName(pending.tipo);
    const { numero, puntoVenta } = pending;
    const number =
      numero === undefined ? `sin número, punto de venta ${puntoVenta}` : formatVoucherNumber(puntoVenta, numero);
    const details = [saleLine(pending), statusText(pending)].flatMap((text) => wrapPlainText(text, width));

    return [
      `${bold(pending.id.slice(0, SHORT_ID_LENGTH))}  ${name} ${number}`,
      ...details.map((line) => `${indent}${line}`),
    ].join('\n');
  });

  return listingPanel(
    `Comprobantes pendientes ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`,
    blocks.join('\n\n'),
    {
      legend: [
        `Para resolver uno: ${discardCommand(environment)}`,
        'Primero consulta en ARCA: si está emitido lo guarda con su CAE; si no, te pregunta antes de sacarlo de la lista.',
      ],
    },
  );
}

/** El `--json` de `arcli pendientes`: todas las claves siempre, y lo que no hay, en `null`. */
export function serializePendings(
  pendings: readonly StoredPending[],
  environment: ArcliEnvironment,
  avisos: readonly string[],
) {
  return {
    entorno: environment,
    pendientes: pendings.map((pending) => ({
      id: pending.id,
      estado: pending.estado,
      motivo: orNull(pending.motivo),
      tipoArca: pending.tipo,
      puntoVenta: pending.puntoVenta,
      numero: orNull(pending.numero),
      idSolicitud: orNull(pending.idSolicitud),
      fecha: orNull(pending.fecha),
      receptor: orNull(pending.receptor),
      total: pending.totalCentavos === undefined ? null : fromCents(pending.totalCentavos),
      moneda: orNull(pending.moneda),
      creadoEl: pending.creadoEl,
      error: pending.error ? { codigo: orNull(pending.error.codigo), texto: pending.error.texto } : null,
    })),
    avisos: [...avisos],
  };
}

/** Lo que se vio en su número, para decidir si se descarta. */
function seenText(pending: StoredPending, seen: NumberSeen | undefined): string {
  if (!seen) {
    return pending.enviadoEl === undefined
      ? 'Nunca se envió a ARCA: no está emitido.'
      : 'No está emitido: su número lo ocupó otro comprobante en ARCA.';
  }

  switch (seen.kind) {
    case 'libre':
      return 'Consultamos su número y ARCA no lo tiene: no está emitido.';
    case 'otro':
      return `Consultamos su número y lo ocupa otro comprobante: ${findingText(seen.hallazgo)}. Este no se emitió con ese número.`;
    case 'dudoso':
      return `${MAY_BE_THIS}: ${findingText(seen.hallazgo)}. Comparalo con el tuyo: si es el mismo, ya está emitido y no hay que repetirlo.`;
    case 'repetido':
      return `El comprobante que ARCA tiene en ese número (${findingText(seen.hallazgo)}) ya figura como otra venta tuya: puede ser la misma, cargada dos veces.`;
  }
}

/** Lo que se muestra arriba de la pregunta. */
export function formatDiscardQuestionAsText({ pending, seen }: DiscardQuestion): string {
  return attentionPanel('Descartar un pendiente', [
    bold(voucherLabel(pending)),
    saleLine(pending),
    '',
    seenText(pending, seen),
    '',
    colorize('Si lo descartás sale de la lista. En ARCA no cambia nada.', 'muted'),
  ]);
}

/** Lo que pasó con uno, en texto. */
export function formatDiscardAsText(report: DiscardReport): string {
  const message = discardMessage(report);
  const { result } = report;

  if (result.kind !== 'sin-descartar') {
    return noticePanel(message, 'success');
  }

  return result.reason === 'dudoso'
    ? attentionPanel('Para revisar', message)
    : noticePanel(message, result.reason === 'cancelado' ? 'muted' : 'warning');
}

/** Lo que pasó con uno. */
export interface DiscardReport {
  readonly environment: ArcliEnvironment;
  readonly requested: RequestedPending;
  readonly result: DiscardResult;
}

/** `el motivo` de ARCA o de la config, si es un error nuestro: los de red no le dicen nada a quien factura. */
const causeText = (cause: unknown) => (cause instanceof AppError ? ` (${cause.message.replace(/\.$/, '')})` : '');

function notDiscardedText(
  { environment, requested }: DiscardReport,
  { cause, failure, left, reason, seen }: Extract<DiscardResult, { kind: 'sin-descartar' }>,
): string {
  if (!('pending' in requested)) {
    return reason === 'ambiguo'
      ? `Hay más de un pendiente con un id que empieza con "${requested.typed}": escribí más caracteres.`
      : `No hay un pendiente con el id "${requested.typed}" en ${formatEnvironmentLabel(environment)}. Mirá los que hay con ${listCommand(environment)}.`;
  }

  const { pending } = requested;
  const label = voucherLabel(pending);

  switch (reason) {
    case 'arca-no-contesta':
      return `${label}: no se descartó, porque no pudimos consultar su número en ARCA${causeText(cause)} y puede estar emitido. Probá de nuevo en unos minutos; con \`arcli estado\` ves si ARCA responde.`;
    case 'base-no-disponible':
      return `${label}: no se descartó, porque no se pudo usar la base de pendientes de esta computadora${failure ? `: ${reasonText(failure)}` : ''}.`;
    case 'cancelado':
      return `${label}: no se descartó, sigue pendiente.`;
    case 'dudoso':
      return `${label}: no se descartó. ${seenText(pending, seen)} Quedó para revisar: si no es el tuyo, descartalo con ${discardCommand(environment, pending.id.slice(0, SHORT_ID_LENGTH))}.`;
    case 'en-viaje':
      return left === undefined
        ? `${label}: no se descartó, porque otro comprobante de esta computadora se está enviando con el mismo número. Probá de nuevo en unos minutos.`
        : `${label}: no se descartó, porque se envió hace poco y todavía puede llegar a ARCA. Probá de nuevo en ${waitText(left)}.`;
    case 'ya-descartado':
      return `${label}: ya estaba descartado.`;
    case 'ambiguo':
    case 'no-existe':
    case 'otro-arcli-lo-cambio':
      return `${label}: no se descartó, porque otro ARCLI lo cambió mientras tanto. Mirá cómo quedó con ${listCommand(environment)}.`;
  }
}

/** Qué pasó con uno, en una frase: el `mensaje` del `--json` y el aviso en texto. */
function discardMessage(report: DiscardReport): string {
  const { requested, result } = report;

  if (result.kind === 'sin-descartar' || !('pending' in requested)) {
    return result.kind === 'sin-descartar' ? notDiscardedText(report, result) : '';
  }

  const label = voucherLabel(requested.pending);

  if (result.kind === 'descartado') {
    return `${label}: se descartó, ya no figura entre los pendientes.`;
  }

  const cae = result.cae ? ` (CAE ${result.cae})` : '';

  if (!result.recovered) {
    return result.byOther
      ? `${label}: no se descartó. Otro ARCLI lo confirmó mientras tanto y ya está emitido${cae}.`
      : `${label}: ya estaba emitido${cae}, así que no figura entre los pendientes.`;
  }

  const saved = result.recovered.report?.kind;

  return `${label}: ya está emitido en ARCA${cae}, así que no se descartó${saved === 'failed' || saved === 'skipped' ? '' : ' y quedó guardado en esta computadora'}. No lo repitas.`;
}

/** Los avisos de uno que se confirmó recién: el guardado, y si puede ser de otro programa. */
export function discardNotices({ environment, requested, result }: DiscardReport): string[] {
  if (!('pending' in requested) || result.kind !== 'ya-emitido' || !result.recovered) {
    return [];
  }

  const { pending } = requested;
  const { recovered } = result;
  const { shortcut = '' } =
    getVoucherKindByArcaType(pending.tipo) ?? getExportVoucherKindByArcaType(pending.tipo) ?? {};

  return [
    ...(recovered.unidentifiedReceiver ? [`${voucherLabel(pending)}. ${UNIDENTIFIED_RECEIVER_NOTICE}`] : []),
    ...(recovered.report && result.cae && pending.numero !== undefined
      ? describeLocalSave({
          cae: result.cae,
          environment,
          number: pending.numero,
          pending: recovered.pending,
          pointOfSale: pending.puntoVenta,
          report: recovered.report,
          shortcut,
        })
      : []),
  ];
}

export function repeatedIdsNotice(repeated: readonly string[]): string[] {
  return repeated.length === 0
    ? []
    : [`Había ids repetidos (${[...new Set(repeated)].join(', ')}): cada pendiente se revisó una sola vez.`];
}

const countOf = (reports: readonly DiscardReport[], kind: DiscardResult['kind']) =>
  reports.filter(({ result }) => result.kind === kind).length;

/** El `--json` de `descartar`: un resultado por pendiente, con todas las claves siempre. */
export function serializeDiscards(
  reports: readonly DiscardReport[],
  environment: ArcliEnvironment,
  avisos: readonly string[],
) {
  return {
    entorno: environment,
    descartados: countOf(reports, 'descartado'),
    yaEmitidos: countOf(reports, 'ya-emitido'),
    sinDescartar: countOf(reports, 'sin-descartar'),
    resultados: reports.map((report) => {
      const { requested, result } = report;
      const pending = 'pending' in requested ? requested.pending : undefined;

      return {
        id: 'pending' in requested ? requested.pending.id : requested.typed,
        tipoArca: orNull(pending?.tipo),
        puntoVenta: orNull(pending?.puntoVenta),
        numero: orNull(pending?.numero),
        resultado: result.kind,
        motivo: result.kind === 'sin-descartar' ? result.reason : null,
        cae: result.kind === 'ya-emitido' ? orNull(result.cae) : null,
        mensaje: discardMessage(report),
      };
    }),
    avisos: [...avisos],
  };
}

/** Sin terminal o con `--json`, y sin `--confirmar`. */
export function discardConfirmationError(): InputValidationError {
  return new InputValidationError(
    'Descartar un pendiente pide confirmación, y acá no se puede preguntar: no se consultó ni se descartó nada.',
    undefined,
    'Para descartar sin preguntar, sumá `--confirmar`. Igual consulta en ARCA, y no descarta uno que esté emitido.',
  );
}

/** Alguno de los pedidos sigue como estaba. */
export function notDiscardedError(reports: readonly DiscardReport[]): AppError {
  const count = countOf(reports, 'sin-descartar');

  return new AppError(
    reports.length === 1 ? 'El pendiente no se descartó.' : `No se descartaron ${count} de ${reports.length}.`,
    { code: 'PENDING_NOT_DISCARDED', suggestion: 'El motivo de cada uno está en `resultados`.' },
  );
}
