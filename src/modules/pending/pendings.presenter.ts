import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { lowerFirst } from '../../lib/text/title-case';
import { attentionPanel, listingPanel, noticePanel } from '../../ui/components';
import { bold, colorize, panelContentWidth, uiSymbol, wrapPlainText } from '../../ui/primitives';
import type { VoucherRequest } from '../billing/voucher-request';
import { formatMoneyLabel, formatNumericLabel } from '../catalog/labels';
import { voucherKindOfType } from '../catalog/voucher-types';
import { commandSafeAlias } from '../clients/client-rules';
import { clientVoucherName } from '../clients/clients.presenter';
import { clientDocumentType } from '../clients/saved-client';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import type { ExportVoucherPayload } from '../export/export.types';
import { describeLocalSave, type LocalSaveSubject, reasonText } from '../local-data/local-save.presenter';
import { issuedVoucherCommand } from '../pdf/issued-command';
import { voucherCommandType } from '../vouchers/voucher-fetch-command';
import { formatReceiver } from '../vouchers/voucher-history.presenter';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';

import { pendingAssociated } from './pending-associated';
import { cancelScheduledCommand, discardCommand, listCommand, retryCommand, shortId } from './pending-commands';
import type { DiscardQuestion, DiscardResult, RequestedPending } from './pending-discard';
import type { IssuedSave, NumberSeen } from './pending-lookup';
import type { PendingFindingInput, StoredPending } from './pending-store';
import { CUT_BEFORE_SENDING } from './pending-texts';
import { waitText } from './pending-times';
import { isRepeated } from './pending-transitions';
import { UNIDENTIFIED_RECEIVER_NOTICE } from './pending-verification';
import { seriesGoesOnText } from './scheduled-series.presenter';

/*
 * Cómo se ven los comprobantes pendientes: la lista y lo que pasó al descartar cada uno, en texto y en el `--json`. Lo
 * lee quien factura: qué pasó con cada uno y qué puede hacer.
 */

export const orNull = <T>(value: T | undefined): T | null => value ?? null;
const inPesosOrCurrency = (cents: number | undefined, currency: string | undefined) =>
  cents === undefined ? undefined : formatMoneyLabel(fromCents(cents), currency);
/** Sin moneda es una nota E sin enviar, que toma la del asociado: no se dice que son pesos. */
export const totalLabel = ({ moneda, servicio, totalCentavos }: StoredPending) =>
  servicio === 'wsfex' && moneda === undefined && totalCentavos !== undefined
    ? `${formatArgentineAmount(fromCents(totalCentavos))} en la moneda del asociado`
    : inPesosOrCurrency(totalCentavos, moneda);
export const joinParts = (parts: ReadonlyArray<string | undefined>) =>
  parts.filter(Boolean).join(` ${uiSymbol('separator')} `);

/** Un documento de solo dígitos, con sus guiones o puntos; un nombre, igual. */
export const documentText = (receiver: string) =>
  /^\d{1,10}$/.test(receiver) ? formatNumericLabel(Number(receiver)) : formatCuit(receiver);

/** `Factura C 00002-00000041`: con su número. */
const numberedLabel = ({ puntoVenta, tipo }: StoredPending, numero: number) =>
  `${clientVoucherName(tipo)} ${formatVoucherNumber(puntoVenta, numero)}`;

/** `Factura C del punto de venta 2 (1a2b3c4d)`: sin número, o si el suyo es de otro. */
const unnumberedLabel = ({ id, puntoVenta, tipo }: StoredPending, ...details: ReadonlyArray<string | undefined>) =>
  `${clientVoucherName(tipo)} del punto de venta ${puntoVenta} (${joinParts([shortId({ id }), ...details])})`;

/** Cómo se nombra si abajo va a quién y por cuánto (`saleLine`). */
export const shortLabel = (pending: StoredPending): string =>
  pending.numero === undefined ? unnumberedLabel(pending) : numberedLabel(pending, pending.numero);

/** Lo mismo, con a quién y por cuánto. Uno vaciado ya no lo tiene. */
export function saleLabel(pending: StoredPending): string {
  const total = totalLabel(pending);

  return unnumberedLabel(pending, total && receiverLabel(pending), total);
}

/** Cómo se nombra. Con el número que es de otro no: ese comprobante existe, y no es este. */
export function voucherLabel(pending: StoredPending, seen?: NumberSeen): string {
  return pending.numero === undefined || seen?.kind === 'otro'
    ? saleLabel(pending)
    : numberedLabel(pending, pending.numero);
}

/** `undefined`: todavía no se sabe. */
function receiverLabel({ contexto, receptor, servicio, solicitud }: StoredPending): string | undefined {
  if (contexto?.receptorNombre) {
    return contexto.receptorNombre;
  }

  if (servicio === 'wsfe' && solicitud) {
    const { DocNro, DocTipo } = solicitud as VoucherRequest;

    return formatReceiver({ documentNumber: DocNro, documentTypeCode: DocTipo });
  }

  if (receptor !== undefined) {
    return documentText(receptor);
  }

  // Una nota E sin enviar toma el receptor del comprobante asociado, que ARCA no llegó a contestar.
  return servicio === 'wsfe' ? 'Consumidor final' : undefined;
}

/** A quién, de cuándo y por cuánto. */
export const saleLine = (pending: StoredPending) =>
  joinParts([receiverLabel(pending), pending.fecha && formatArgentineDate(pending.fecha), totalLabel(pending)]);

/** Lo que ARCA tiene en el número: `del 17/11/2026, por $ 99.999,00, a Acme Inc., con CAE 75123456789012`. */
export function findingText({ cae, fecha, moneda, receptor, totalCentavos }: PendingFindingInput): string {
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

export const MAY_BE_THIS = 'ARCA tiene en ese número un comprobante que puede ser este';

/** La venta igual que ya se emitió, en uno que por eso quedó dudoso (`isRepeated`); si no, nada. */
export function repetitionText(pending: StoredPending): string | undefined {
  const { hallazgo, puntoVenta } = pending;

  if (!hallazgo || !isRepeated(pending)) {
    return undefined;
  }

  const issued = `el número ${formatVoucherNumber(puntoVenta, hallazgo.numero)}, ${findingText(hallazgo)}`;

  return hallazgo.anterior
    ? `Cuando lo cargaste había una venta igual pendiente, que puede ser la misma, y ya está emitida: ${issued}`
    : `Después de cargarlo se emitió una venta igual, que puede ser la misma: ${issued}`;
}

/** ` (el texto de ARCA)`, que ya trae su código. */
export const rejectionText = ({ error }: Pick<StoredPending, 'error'>) =>
  error ? ` (${error.texto.replace(/\.$/, '')})` : '';

const NOT_SENT = 'Sin enviar';
const TO_REVIEW = 'Para revisar';

/** Qué pasó con uno de la lista (`Sin enviar`) y por qué, que sigue la frase: empieza en minúscula. */
export function statusOf(pending: StoredPending): { readonly estado: string; readonly motivo: string } {
  const { contexto, enviadoEl, error, estado, hallazgo, motivo } = pending;
  const repetition = repetitionText(pending);

  if (repetition) {
    return { estado: TO_REVIEW, motivo: `${lowerFirst(repetition)}. No lo repitas sin compararlo.` };
  }

  // Sin error ni número perdido, se cortó entre que le tocó y el envío.
  if (estado === 'sin-enviar' && contexto?.programada && (error || !hallazgo)) {
    return {
      estado: NOT_SENT,
      motivo: `estaba programado para el ${formatArgentineDate(contexto.programada.para)} y no salió, porque ${lowerFirst((error?.texto ?? CUT_BEFORE_SENDING).replace(/\.$/, ''))}. No está emitido.`,
    };
  }

  if (estado === 'sin-enviar') {
    return {
      estado: NOT_SENT,
      motivo:
        enviadoEl === undefined
          ? 'ARCA no contestó y no se llegó a mandar, así que no está emitido.'
          : 'su número lo ocupó otro comprobante en ARCA, así que este no está emitido.',
    };
  }

  if (estado === 'a-revisar' && motivo === 'dudoso') {
    return {
      estado: TO_REVIEW,
      motivo: `${MAY_BE_THIS}${hallazgo ? ` (${findingText(hallazgo)})` : ''}. No lo repitas sin compararlo.`,
    };
  }

  if (estado === 'a-revisar') {
    return { estado: TO_REVIEW, motivo: `al volver a enviarlo, ARCA lo rechazó${rejectionText({ error })}.` };
  }

  return {
    estado: 'Sin confirmar',
    motivo: 'se envió a ARCA y no hubo una respuesta clara. Puede estar emitido: no lo repitas sin revisarlo.',
  };
}

/** Lo mismo, en una frase. */
export function statusText(pending: StoredPending): string {
  const { estado, motivo } = statusOf(pending);

  return `${estado}: ${motivo}`;
}

/** Quién muestra el texto: adentro del asistente se dice qué opción elegir, y no un comando. */
export type Surface = 'asistente' | 'comando';

/** Dónde están, adentro del asistente, las opciones que nombran esos textos. */
export const IN_ASSISTANT_PENDINGS = 'en los pendientes del menú';
/** Cómo se sabe si ARCA responde. */
export const checkArcaText = (surface: Surface) =>
  surface === 'asistente' ? 'en Consultas > Estado de ARCA' : 'con `arcli estado`';

/** El aviso de los que hay en el otro entorno. */
export function otherEnvironmentNotice(count: number, environment: ArcliEnvironment): string {
  const noun = count === 1 ? 'comprobante pendiente' : 'comprobantes pendientes';

  return `También hay ${count} ${noun} en ${formatEnvironmentLabel(environment)}: miralos con ${listCommand(environment)}.`;
}

export function formatPendingsAsText(
  pendings: readonly StoredPending[],
  environment: ArcliEnvironment,
  {
    legend = [
      `Para emitirlos: ${retryCommand(environment)}`,
      `Para sacar uno de la lista: ${discardCommand(environment)}`,
      'Los dos consultan primero en ARCA: uno que ya está emitido se guarda con su CAE; si no, te preguntan antes de seguir.',
    ],
    title = 'Comprobantes pendientes',
  }: { readonly legend?: readonly string[]; readonly title?: string } = {},
): string {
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

    return [`${bold(shortId(pending))}  ${name} ${number}`, ...details.map((line) => `${indent}${line}`)].join('\n');
  });

  return listingPanel(`${title} ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`, blocks.join('\n\n'), {
    legend: [...legend],
  });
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
      ...pendingAssociated(pending),
      hallazgo: pending.hallazgo
        ? {
            numero: pending.hallazgo.numero,
            cae: orNull(pending.hallazgo.cae),
            fecha: orNull(pending.hallazgo.fecha),
            receptor: orNull(pending.hallazgo.receptor),
            total: pending.hallazgo.totalCentavos === undefined ? null : fromCents(pending.hallazgo.totalCentavos),
            moneda: orNull(pending.hallazgo.moneda),
          }
        : null,
      error: pending.error ? { codigo: orNull(pending.error.codigo), texto: pending.error.texto } : null,
    })),
    avisos: [...avisos],
  };
}

/** El que se consultó, aunque ya lo haya perdido. */
const sentNumber = ({ hallazgo, numero = hallazgo?.numero, puntoVenta }: StoredPending) =>
  numero === undefined ? '' : formatVoucherNumber(puntoVenta, numero);

/** Lo que se vio en su número, para decidir si se descarta. */
function seenText(pending: StoredPending, seen: NumberSeen | undefined): string {
  const repetition = repetitionText(pending);

  if (repetition && (!seen || seen.kind === 'libre')) {
    return `${repetition}. Si es la misma, ya está emitida y no hay que repetirla.`;
  }

  if (!seen) {
    return pending.enviadoEl === undefined
      ? 'Nunca se envió a ARCA: no está emitido.'
      : 'No está emitido: su número lo ocupó otro comprobante en ARCA.';
  }

  switch (seen.kind) {
    case 'libre':
      return 'Consultamos su número y ARCA no lo tiene: no está emitido.';
    case 'otro':
      return `Se envió con el número ${sentNumber(pending)}, que en ARCA es de otro comprobante: ${findingText(seen.hallazgo)}. Este no está emitido.`;
    case 'dudoso':
      return `${MAY_BE_THIS}: ${findingText(seen.hallazgo)}. Comparalo con el tuyo: si es el mismo, ya está emitido y no hay que repetirlo.`;
    case 'repetido':
      return `El comprobante que ARCA tiene en ese número (${findingText(seen.hallazgo)}) ya figura como otra venta tuya: puede ser la misma, cargada dos veces.`;
  }
}

/** Lo que se muestra arriba de la pregunta. */
export function formatDiscardQuestionAsText({ following, pending, seen }: DiscardQuestion): string {
  return attentionPanel('Descartar un pendiente', [
    bold(pending.numero === undefined ? unnumberedLabel(pending) : numberedLabel(pending, pending.numero)),
    saleLine(pending),
    '',
    seenText(pending, seen),
    ...seriesGoesOnText(following),
    '',
    colorize('Si lo descartás sale de la lista. En ARCA no cambia nada.', 'muted'),
  ]);
}

/** Lo que pasó con uno, en texto. */
export function formatDiscardAsText(report: DiscardReport, surface: Surface = 'comando'): string {
  const message = discardMessage(report, surface);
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
export const causeText = (cause: unknown) =>
  cause instanceof AppError ? ` (${cause.message.replace(/\.$/, '')})` : '';

/** Un id que no es de ninguno, o de más de uno. */
export function unknownIdText(
  { reason, typed }: Extract<RequestedPending, { readonly typed: string }>,
  environment: ArcliEnvironment,
): string {
  return reason === 'ambiguo'
    ? `Hay más de un pendiente con un id que empieza con "${typed}": escribí más caracteres.`
    : `No hay un pendiente con el id "${typed}" en ${formatEnvironmentLabel(environment)}. Mirá los que hay con ${listCommand(environment)}.`;
}

function notDiscardedText(
  { environment, requested }: DiscardReport,
  surface: Surface,
  { cause, failure, left, reason, seen }: Extract<DiscardResult, { kind: 'sin-descartar' }>,
): string {
  if (!('pending' in requested)) {
    return unknownIdText(requested, environment);
  }

  const { pending } = requested;
  const label = voucherLabel(pending, seen);

  switch (reason) {
    case 'arca-no-contesta':
      return `${label}: no se descartó, porque no pudimos consultar su número en ARCA${causeText(cause)} y puede estar emitido. Probá de nuevo en unos minutos; ${checkArcaText(surface)} ves si ARCA responde.`;
    case 'base-no-disponible':
      return `${label}: no se descartó, porque no se pudo usar la base de pendientes de esta computadora${failure ? `: ${reasonText(failure)}` : ''}.`;
    case 'cancelado':
      return `${label}: no se descartó, sigue pendiente.`;
    case 'dudoso':
      return `${label}: no se descartó. ${seenText(pending, seen)} Quedó para revisar: si no es el tuyo, ${
        surface === 'asistente'
          ? `elegilo ${IN_ASSISTANT_PENDINGS} y "Descartarlo"`
          : `descartalo con ${discardCommand(environment, shortId(pending))}`
      }.`;
    case 'en-viaje':
      return left === undefined
        ? `${label}: no se descartó, porque otro comprobante de esta computadora se está enviando con el mismo número. Probá de nuevo en unos minutos.`
        : `${label}: no se descartó, porque se envió hace poco y todavía puede llegar a ARCA. Probá de nuevo en ${waitText(left)}.`;
    case 'programado':
      return `${label}: está programado y no se descartó. Para que no salga, ${cancelScheduledCommand(shortId(pending))}.`;
    case 'ya-descartado':
      return `${saleLabel(pending)}: ya estaba descartado.`;
    case 'ambiguo':
    case 'no-existe':
    case 'otro-arcli-lo-cambio':
      return `${label}: no se descartó, porque otro ARCLI lo cambió mientras tanto. Mirá cómo quedó ${
        surface === 'asistente' ? IN_ASSISTANT_PENDINGS : `con ${listCommand(environment)}`
      }.`;
  }
}

/** Qué pasó con uno, en una frase: el `mensaje` del `--json` y el aviso en texto. */
function discardMessage(report: DiscardReport, surface: Surface = 'comando'): string {
  const { requested, result } = report;

  if (result.kind === 'sin-descartar' || !('pending' in requested)) {
    return result.kind === 'sin-descartar' ? notDiscardedText(report, surface, result) : '';
  }

  const label = voucherLabel(requested.pending);

  if (result.kind === 'descartado') {
    const goesOn = seriesGoesOnText(result.following);

    if (!result.seen || result.seen.kind === 'libre') {
      return [`${label}: se descartó, ya no figura entre los pendientes.`, ...goesOn].join(' ');
    }

    const number = sentNumber(requested.pending);
    const inArca =
      result.seen.kind === 'otro'
        ? `El número ${number} es de otro comprobante, que sigue emitido.`
        : `El comprobante ${number} que tiene ARCA sigue emitido.`;

    return [
      `${saleLabel(requested.pending)}: la venta pendiente se descartó, ya no figura en la lista. ${inArca}`,
      ...goesOn,
    ].join(' ');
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

/** Se había pedido guardar a quién se le facturó: eso lo hace la emisión, y esta no llegó a terminar. */
export function unsavedClientNotice(pending: StoredPending): string[] {
  const guardarCliente = pending.entrada?.guardarCliente;

  if (!guardarCliente) {
    return [];
  }

  const { Dst_cmp } = (pending.solicitud ?? {}) as Partial<ExportVoucherPayload>;
  const { DocNro, DocTipo } = (pending.solicitud ?? {}) as Partial<VoucherRequest>;
  const document = clientDocumentType({ tipoDocumento: DocTipo });
  const alias = typeof guardarCliente === 'string' ? commandSafeAlias(guardarCliente) : undefined;
  const command = [
    'arcli clientes agregar',
    document && `--${document} ${DocNro}`,
    '--nombre "<nombre>"',
    Dst_cmp === undefined ? undefined : `--pais-destino ${Dst_cmp}`,
    alias && `--alias ${alias}`,
  ];

  return [
    `${voucherLabel(pending)}: el cliente que habías pedido guardar no se guardó. Si todavía no lo tenés, agregalo con \`${command.filter(Boolean).join(' ')}\`.`,
  ];
}

/** El comando sobre uno de la cola ya emitido; `undefined` si no se puede nombrar. `voucherType`: el atajo, si se sabe. */
export const issuedPendingCommand = (
  { numero, puntoVenta, tipo }: StoredPending,
  environment: ArcliEnvironment,
  command: string,
  { flags, voucherType }: { readonly flags?: readonly string[]; readonly voucherType?: string } = {},
): string | undefined => {
  const shortcut = voucherType ?? (voucherKindOfType(tipo) && voucherCommandType(tipo));

  return shortcut === undefined
    ? undefined
    : issuedVoucherCommand(command, { environment, number: numero, pointOfSale: puntoVenta, shortcut }, flags);
};

/** Con qué se manda el email de uno programado ya emitido. Sin las direcciones: lo leen también el registro y la conexión con IA. */
export const scheduledEmailCommandText = (pending: StoredPending, environment: ArcliEnvironment): string =>
  `mandalo con \`${issuedPendingCommand(pending, environment, 'email enviar', { flags: ['--email', '<dirección>'] }) ?? 'arcli email enviar'}\`. A quién iba está en \`arcli programadas ver ${shortId(pending)}\`.`;

/** Se había programado con email y se resolvió de otra forma: solo sale al emitirlo ese día. */
export const unsentEmailNotice = (
  pending: StoredPending,
  environment: ArcliEnvironment,
  surface: Surface = 'comando',
): string[] =>
  pending.contexto?.programada?.email
    ? [
        `${voucherLabel(pending)}: el email que pediste al programarlo no se mandó ahora. Si no le llegó, ${
          surface === 'asistente'
            ? 'mandalo desde "Consultas" → "Mis comprobantes", con "Mandar por email".'
            : scheduledEmailCommandText(pending, environment)
        }`,
      ]
    : [];

/** Uno de la cola que ya estaba emitido y lo que pasó al guardarlo. Si no se intentó guardar, `undefined`. */
export function localSaveOfPending(
  { numero, puntoVenta, tipo }: StoredPending,
  { cae, localRecord, pendingRecord }: { readonly cae?: string } & IssuedSave,
  environment: ArcliEnvironment,
): LocalSaveSubject | undefined {
  return localRecord && cae && numero !== undefined
    ? {
        cae,
        commandType: voucherCommandType(tipo),
        environment,
        number: numero,
        pending: pendingRecord,
        pointOfSale: puntoVenta,
        report: localRecord,
        shortcut: voucherKindOfType(tipo)?.shortcut ?? '',
      }
    : undefined;
}

/** Los avisos de uno que se confirmó recién: el guardado, el cliente, y si puede ser de otro programa. */
export function discardNotices(
  { environment, requested, result }: DiscardReport,
  surface: Surface = 'comando',
): string[] {
  if (!('pending' in requested) || result.kind !== 'ya-emitido' || !result.recovered) {
    return [];
  }

  const { pending } = requested;
  const { recovered } = result;
  const save = localSaveOfPending(
    pending,
    { cae: result.cae, localRecord: recovered.report, pendingRecord: recovered.pending },
    environment,
  );

  return [
    ...(recovered.unidentifiedReceiver ? [`${voucherLabel(pending)}. ${UNIDENTIFIED_RECEIVER_NOTICE}`] : []),
    ...(save ? describeLocalSave(save) : []),
    ...unsavedClientNotice(pending),
    ...unsentEmailNotice(pending, environment, surface),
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
