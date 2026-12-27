import { z } from 'zod';

import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { upperFirst } from '../../lib/text/title-case';
import { ARCA_LOCAL_CURRENCY_CODE } from '../../modules/catalog/currency-codes';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import { getVoucherKindByArcaType, voucherKindsOf } from '../../modules/catalog/voucher-kind-map';
import { isExportVoucherType, namedVoucherKind } from '../../modules/catalog/voucher-types';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { shortId } from '../../modules/pending/pending-commands';
import { invoicedElsewhereText, MISSING_EMIT, type RetryReason } from '../../modules/pending/pending-retry.presenter';
import { documentText, joinParts } from '../../modules/pending/pendings.presenter';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { arcaDate } from '../../modules/vouchers/voucher-record.values';
import type { ScriptResult } from '../../services/process/run-node-script';
import { systemClock } from '../../services/time/system-clock';

import { answer, errorAnswer, type McpAnswer, personTerminal, readJson } from './mcp-answer';
import { sameIssuerNote } from './mcp-issuers';
import { listScheduledCommand } from './mcp-schedule';
import { associatedText, emissionQuestion, EMIT_LABEL, shortText } from './mcp-summary';
import {
  type ChangeRow,
  defineConfirmedTool,
  defineTool,
  environment,
  HOW_CONFIRMS,
  type ReadArcli,
  type Review,
  row,
} from './mcp-tool';
import { issuedVoucher, type PendingJson, readPendingList, sentRequest } from './mcp-voucher-tools';
import {
  clientsChoice,
  fields,
  issuerFields,
  listOf,
  pendingId,
  text,
  texts,
  withoutPrivateData,
} from './shown-fields';
import { ENVIRONMENT_TEXT } from './shown-voucher';

/*
 * Los comprobantes pendientes: la lista, y seguir uno. Todo sale de `arcli pendientes` y `arcli pendientes reintentar` con
 * `--json`; acá se dice qué ve la persona en el cuadro y qué se corre con su sí. Que vaya con otra fecha, o que sea otra
 * venta, lo contesta ella al confirmar: la herramienta no lo recibe.
 */

// --- Salida -----------------------------------------------------------------------------------------------------------

/** Sin `withClients`, nada que diga de quién es cada uno. */
function pendingList(withClients: boolean) {
  const sale = fields('cae', 'fecha', 'moneda', 'numero', 'total', ...(withClients ? (['receptor'] as const) : []));

  return z
    .object({
      avisos: texts,
      pendientes: listOf(
        sale.omit({ cae: true }).extend({
          ...fields('creadoEl', 'estado', 'id', 'motivo', 'puntoVenta', 'tipoArca').shape,
          error: fields('codigo').extend({ texto: text }).nullable().optional(),
          hallazgo: sale.nullable().optional(),
        }),
      ),
    })
    .transform((list) => ({ ...issuerJson(), ...list }));
}

const retried = z.object({
  avisos: texts,
  emisor: issuerFields,
  resultados: z.tuple([
    z.object({
      cae: z.string().nullable(),
      // Si no se entiende, alcanza con el CAE.
      comprobante: issuedVoucher
        .extend({
          solicitud: sentRequest.extend(fields('Fecha_cbte', 'Imp_total', 'Moneda_ctz', 'Moneda_Id').shape),
        })
        .nullable()
        .catch(null),
      id: z.string(),
      mensaje: z.string().transform(withoutPrivateData),
      motivo: z.string().nullable(),
      resultado: z.enum(['emitido', 'sin-emitir', 'ya-emitido']),
    }),
  ]),
});

type Retried = z.infer<typeof retried>;

// --- Lo que pasó ------------------------------------------------------------------------------------------------------

const isOneOf = (reasons: readonly RetryReason[], reason: string | null) =>
  (reasons as ReadonlyArray<string | null>).includes(reason);

/** ARCA lo rechazó, su número es de otro o espera su día: este no salió. */
const NOT_ISSUED: readonly RetryReason[] = ['numero-tomado', 'programado', 'rechazado'];

/** Esta vez no se mandó. Si nunca se había mandado, no está emitido. */
const NOT_SENT: readonly RetryReason[] = [
  'a-destiempo',
  'distinto-del-enviado',
  'entrada-invalida',
  'falta-emitir',
  'fecha',
  'item-guardado',
];

/**
 * Si se sabe que no salió antes. Uno `sin-confirmar` pudo mandarse hace poco y llegar a ARCA después de consultarlo
 * (`SENDING_EXPIRES_MS`), y el `--json` no dice cuándo se mandó.
 */
const isUnissued = ({ estado, motivo }: Pick<PendingJson, 'estado' | 'motivo'>) =>
  estado === 'sin-enviar' || motivo === 'rechazado';

/** Se resuelve volviendo a consultar. */
const ASK_AGAIN: readonly RetryReason[] = ['arca-no-contesta', 'sin-confirmar'];

/** Con reintentar este no alcanza: hay que mirar la lista. */
const SEE_LIST: readonly RetryReason[] = [
  'ambiguo',
  'no-existe',
  'otro-arcli-lo-emite',
  'otro-sin-confirmar',
  'ya-descartado',
];

const BY_HAND = () => `Pasale \`comando\` a la persona, para que lo corra en ${personTerminal()}. No lo corras vos.`;
const later = () =>
  `Puede estar emitido, así que no lo emitas de otra forma: pedilo de nuevo con \`reintentar_pendiente\` en unos minutos.${sameIssuerNote()}`;

function nextStep(reason: string | null): string {
  if (isOneOf(ASK_AGAIN, reason)) {
    return later();
  }

  if (isOneOf(['programado'], reason)) {
    return 'Está bien así: no lo emitas. Se ve en `programadas` y, si la persona no lo quiere, se saca con `cancelar_programada`.';
  }

  return isOneOf(['dudoso'], reason)
    ? 'Pedilo de nuevo con `reintentar_pendiente`: la persona dice al confirmarlo si es otra venta.'
    : BY_HAND();
}

interface Asked {
  readonly entorno: ArcliEnvironment;
  readonly id: string;
}

/** Sin `arcli`. Nunca lleva `--emitir`: en la terminal pregunta antes. */
const retryArgs = ({ entorno, id }: Asked, ...flags: readonly string[]) => [
  ...['pendientes', 'reintentar', shortId({ id })],
  ...flags,
  `--${entorno}`,
];

const commandText = (args: readonly string[]) => formatShellCommand(['arcli', ...args], process.platform);

interface OutcomeOptions {
  /** El que sigue en la terminal si ARCA no acepta su fecha. */
  readonly dateCommand?: readonly string[];
  readonly next?: string;
  /** Cómo estaba en la cola, si se sabe. */
  readonly pending?: PendingJson;
}

/** Lo que se contesta de lo que dijo ARCLI. */
function outcome(
  entorno: ArcliEnvironment,
  { avisos = [], emisor, resultados: [result] }: Retried,
  { dateCommand, next = nextStep(result.motivo), pending }: OutcomeOptions = {},
): object {
  const { cae, comprobante, id, mensaje, motivo, resultado } = result;

  if (resultado !== 'sin-emitir') {
    return {
      ...comprobante,
      ...(emisor && { emisor }),
      entorno,
      emitido: 'si',
      pendiente: id,
      cae,
      mensaje,
      avisos: [...(comprobante?.avisos ?? []), ...avisos],
    };
  }

  const isNotIssued =
    isOneOf(NOT_ISSUED, motivo) || (isOneOf(NOT_SENT, motivo) && pending !== undefined && isUnissued(pending));
  const command = (isOneOf(['fecha'], motivo) && dateCommand) || retryArgs({ entorno, id });

  return {
    ...(emisor && { emisor }),
    entorno,
    emitido: isNotIssued ? 'no' : 'no-se-sabe',
    pendiente: id,
    motivo,
    mensaje: `${mensaje} ${next}`,
    comando: isOneOf(['programado'], motivo)
      ? listScheduledCommand(entorno)
      : commandText(isOneOf(SEE_LIST, motivo) ? ['pendientes', `--${entorno}`] : command),
  };
}

/** Lo que dejó el comando que emite. Si no se entiende, no se sabe: aunque esta vez no se haya mandado, pudo salir antes. */
function retryAnswer(asked: Asked, { stderr, stdout }: ScriptResult, options: OutcomeOptions): McpAnswer {
  const { data } = retried.safeParse(readJson(stdout));

  if (data) {
    return answer(outcome(asked.entorno, data, options));
  }

  const failure = readJson(stderr);
  const unknown = {
    entorno: asked.entorno,
    ...issuerJson(),
    emitido: 'no-se-sabe',
    pendiente: asked.id,
    mensaje: later(),
    comando: commandText(retryArgs(asked)),
  };

  return failure ? errorAnswer(failure, asked.entorno, unknown) : answer(unknown);
}

// --- El cuadro --------------------------------------------------------------------------------------------------------

type Sale = Pick<PendingJson, 'fecha' | 'moneda' | 'receptor' | 'total'>;

const dateText = ({ fecha }: Sale) => fecha && formatArgentineDate(fecha);
export const totalText = ({ moneda, total }: Pick<Sale, 'moneda' | 'total'>): string | undefined =>
  total === null || moneda === null ? undefined : formatMoneyLabel(total, moneda);

/** Una nota E sin enviar toma el receptor de su asociado, y lo dice el mensaje de ARCLI. */
export const receiverText = ({ receptor, tipoArca }: Pick<PendingJson, 'receptor' | 'tipoArca'>): string | undefined =>
  receptor === null ? (isExportVoucherType(tipoArca) ? undefined : 'Consumidor final') : documentText(receptor);

/** Sobre qué va una nota, como en el cuadro de emitir. */
const pendingAssociatedText = ({ comprobantesAsociados, periodoAsociado }: PendingJson) =>
  associatedText({
    CbtesAsoc: comprobantesAsociados.map(({ atajo, numero, puntoVenta, tipoArca }) => ({
      Nro: numero,
      PtoVta: puntoVenta,
      Tipo: tipoArca ?? voucherKindsOf(atajo ?? undefined)[0]?.arcaType ?? 0,
    })),
    PeriodoAsoc: periodoAsociado
      ? {
          FchDesde: arcaDate(periodoAsociado.desde ?? undefined),
          FchHasta: arcaDate(periodoAsociado.hasta ?? undefined),
        }
      : undefined,
  });

/** Lo que ARCLI no puede saber (`invoicedElsewhereText`), para el resumen. */
const INVOICED_ELSEWHERE = 'No aceptes si ya lo facturaste por otro lado';

/** A quién; y si no se sabe eso o el importe, que se mire en el detalle. */
function summaryReceiver(pending: PendingJson): string {
  const receiver = receiverText(pending);
  const unknown = [totalText(pending) ? [] : 'importe', receiver ? [] : 'receptor'].flat();

  return joinParts([
    unknown.length > 0 ? `${upperFirst(unknown.join(' y '))}: mirá el detalle` : undefined,
    pendingAssociatedText(pending),
    receiver && `Para ${shortText(receiver)}`,
  ]);
}

/** Los dos, dato por dato, para compararlos. */
function comparedRows(pending: PendingJson): ChangeRow[] {
  const { hallazgo, puntoVenta, tipoArca } = pending;
  const unknown = 'no se sabe';
  const { cae, numero, ...found } = hallazgo ?? {
    ...{ cae: null, fecha: null, moneda: null, numero: null, receptor: null, total: null },
  };

  // En A, B y C, el hallazgo sin receptor es de uno sin documento, o que ARCA no informó.
  const noReceiver = hallazgo && !isExportVoucherType(tipoArca) ? 'Consumidor final o sin identificar' : unknown;

  return [
    ...row('Fecha del pendiente', dateText(pending)),
    ...row('Receptor del pendiente', receiverText(pending)),
    ...row('Importe total del pendiente', totalText(pending)),
    ...row('Número del ya emitido', numero === null ? unknown : formatVoucherNumber(puntoVenta, numero)),
    ...row('CAE del ya emitido', cae ?? unknown),
    ...row('Fecha del ya emitido', dateText(found) ?? unknown),
    ...row('Receptor del ya emitido', found.receptor === null ? noReceiver : documentText(found.receptor)),
    ...row('Importe total del ya emitido', totalText(found) ?? unknown),
  ];
}

/**
 * La cotización y el vencimiento que se corre: el `--json` los dice solo en el mensaje. Empieza con el nombre del receptor,
 * que puede decir cualquier cosa: por eso se lee desde el final, que es siempre de ARCLI.
 */
function messageData(message: string) {
  const [, rate, dueDate] =
    /: no está emitido y se puede emitir(?:, con cotización ([\d.,]*\d))?\.(?: Va con fecha [\d/]+\.)?(?: El vencimiento de pago pasa al ([\d/]+)\.)? Falta `--emitir`\.$/.exec(
      message,
    ) ?? [];

  return { dueDate, rate };
}

/** El cuadro de uno que se puede emitir, con la fecha nueva si la suya venció. */
function emitReview(asked: Asked, pending: PendingJson, message: string, newDate: string | undefined): Review {
  const { entorno, id } = asked;
  const kind = namedVoucherKind(pending.tipoArca);
  const before = dateText(pending);
  const total = totalText(pending);
  const { dueDate, rate } = messageData(message);

  return {
    accept: EMIT_LABEL,
    answerOf: (result) => retryAnswer(asked, result, { pending }),
    command: retryArgs(asked),
    // Con la fecha escrita: sin ella, la terminal pregunta cuál.
    sameCommand: newDate === undefined ? undefined : retryArgs(asked, `--fecha=${newDate}`),
    notes: [message.replace(` ${MISSING_EMIT}`, ''), invoicedElsewhereText()],
    question: emissionQuestion(kind, entorno, {
      amount: total && rate && pending.moneda !== ARCA_LOCAL_CURRENCY_CODE ? `${total} (cotización ${rate})` : total,
      isRepeated: false,
    }),
    rows: [
      ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
      ...row('Comprobante', kind.displayName),
      ...row('Nota', pendingAssociatedText(pending)),
      ...(pending.numero === null
        ? row('Punto de venta', String(pending.puntoVenta))
        : row('Número', formatVoucherNumber(pending.puntoVenta, pending.numero))),
      ...(newDate === undefined
        ? row('Fecha', before)
        : [{ ahora: newDate, dato: 'Fecha', ...(before ? { antes: before } : {}) }]),
      ...row('Receptor', receiverText(pending)),
      ...row('Importe total', total),
      ...(pending.motivo === 'rechazado' ? row('Rechazo anterior de ARCA', pending.error?.texto) : []),
    ],
    save: {
      // La fecha va escrita, y no `hoy`: si justo pasa el día, sale la que se vio.
      args: [
        ...['pendientes', 'reintentar', id, ...(newDate === undefined ? [] : [`--fecha=${newDate}`])],
        ...['--emitir', `--${entorno}`, '--json'],
      ],
      environment: entorno,
      shown: retried,
    },
    seeAll: 'comando',
    summary: [
      joinParts([
        pending.motivo === 'rechazado' ? 'ARCA ya lo rechazó antes' : undefined,
        summaryReceiver(pending),
        pending.numero === null
          ? `punto de venta ${pending.puntoVenta}`
          : `N° ${formatVoucherNumber(pending.puntoVenta, pending.numero)}`,
        dueDate && `vencimiento de pago ${dueDate}`,
      ]),
      joinParts([`Fecha ${newDate ?? before}${newDate && before ? ` (antes ${before})` : ''}`, INVOICED_ELSEWHERE]),
    ],
    undone: { entorno, emitido: isUnissued(pending) ? 'no' : 'no-se-sabe', pendiente: id },
  };
}

/** El cuadro de uno que puede ser el mismo que otro ya emitido. El sí es que es otra venta. */
function otherSaleReview(asked: Asked, pending: PendingJson): Review {
  const { entorno, id } = asked;
  const kind = namedVoucherKind(pending.tipoArca);
  const byHand = retryArgs(asked, '--es-otra-venta');
  const number = pending.hallazgo?.numero ?? null;

  return {
    accept: 'Es otra venta, emitirla',
    // Con el sí deja de ser dudoso, salvo que ARCA no acepte su fecha: el flag va solo ahí.
    answerOf: (result) => retryAnswer(asked, result, { dateCommand: byHand, pending }),
    command: ['pendientes', 'descartar', shortId({ id }), `--${entorno}`],
    commandNote: `Si es otra venta, pedilo de nuevo para que lo acepte en el cuadro; en la terminal es \`${commandText(byHand)}\`.`,
    commandUse: 'Si es la misma venta, ya está emitida: para sacarla de los pendientes',
    sameCommand: byHand,
    notes: ['Si es la misma venta, ya está emitida: no la emitas de nuevo.', invoicedElsewhereText()],
    otherSale: true,
    question: emissionQuestion(kind, entorno, { amount: totalText(pending), isRepeated: true }),
    rows: [
      ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
      ...row('Comprobante', kind.displayName),
      ...row('Nota', pendingAssociatedText(pending)),
      ...comparedRows(pending),
    ],
    save: {
      args: ['pendientes', 'reintentar', id, '--es-otra-venta', '--emitir', `--${entorno}`, '--json'],
      environment: entorno,
      shown: retried,
    },
    seeAll: 'comando',
    summary: [
      `ARCA tiene una que puede ser esta${number === null ? '' : `, N° ${formatVoucherNumber(pending.puntoVenta, number)}`}. Aceptá solo si es otra.`,
      joinParts([summaryReceiver(pending), `Fecha ${dateText(pending)}`, INVOICED_ELSEWHERE]),
    ],
    undone: { entorno, emitido: 'no-se-sabe', pendiente: id },
  };
}

// --- Las herramientas -------------------------------------------------------------------------------------------------

export const listPendings = defineTool({
  command: ({ conDatosDeClientes }) => ({ args: ['pendientes'], shown: pendingList(conDatosDeClientes === true) }),
  description:
    'Los comprobantes que no se llegaron a mandar a ARCA (`sin-enviar`), los que se mandaron y no se sabe si salieron (`sin-confirmar`) y los que tiene que mirar la persona (`a-revisar`). Uno se sigue con `reintentar_pendiente` y su `id`. No trae de quién es cada uno, salvo con `conDatosDeClientes`.',
  input: clientsChoice,
  name: 'pendientes',
  title: 'Comprobantes pendientes',
});

/** Consulta en ARCA cómo está, sin mandar nada. Que no se pueda emitir también es una respuesta. */
const look = ({ entorno, id }: Asked, read: ReadArcli, ...flags: readonly string[]) =>
  read({
    answersOnFailure: true,
    args: ['pendientes', 'reintentar', id, ...flags, `--${entorno}`, '--json'],
    environment: entorno,
    shown: retried,
  });

export const retryPending = defineConfirmedTool({
  description: `Sigue un comprobante pendiente. Primero lo busca en ARCA: si ya estaba emitido, da su CAE y no manda nada. Si no, la persona ve el comprobante y se emite solo si lo confirma, ${HOW_CONFIRMS}. También contesta ahí si va con otra fecha, o si es otra venta: no lo decidas vos. De a uno. La respuesta dice \`emitido\`: \`si\`, \`no\` o \`no-se-sabe\`.`,
  input: {
    entorno: environment,
    id: pendingId.describe(
      'El `id` que da `pendientes`, o el `pendiente` que dio `emitir_comprobante`. Alcanza con el principio.',
    ),
  },
  level: 'emite',
  name: 'reintentar_pendiente',
  review: async ({ entorno, id: typed }, read) => {
    const first = await look({ entorno, id: typed }, read);
    const today = formatArcaDateAsArgentineDate(formatDateAsArcaDate(systemClock.now()));
    const isMisdated = isOneOf(['fecha'], first.resultados[0].motivo);
    const current = isMisdated ? await look({ entorno, id: typed }, read, `--fecha=${today}`) : first;
    const [{ id, mensaje, motivo, resultado }] = current.resultados;

    if (resultado !== 'sin-emitir') {
      return { nothing: outcome(entorno, current) };
    }

    const asked = { entorno, id };
    const canBeSent = isOneOf(['falta-emitir'], motivo);
    const pending = (await readPendingList(entorno, read)).find((each) => each.id === id);

    if (!canBeSent && !isOneOf(['dudoso'], motivo)) {
      return { nothing: outcome(entorno, current, { pending }) };
    }

    // Otro ARCLI lo resolvió recién.
    if (!pending) {
      return {
        nothing: {
          entorno,
          emitido: 'no-se-sabe',
          pendiente: id,
          motivo: 'cambio',
          mensaje:
            'Cambió mientras se consultaba, así que no se mandó nada. Pedilo de nuevo con `reintentar_pendiente` para saber cómo quedó.',
        },
      };
    }

    if (canBeSent) {
      return emitReview(asked, pending, mensaje, isMisdated ? today : undefined);
    }

    // Consultarlo como otra venta ya puede anotar esa respuesta, que es de la persona. Sin consultarlo no se sabe con qué
    // cotización iría ni, en una FCE, si se corre el vencimiento del pago: en la terminal se ve antes de confirmar.
    return pending.moneda === ARCA_LOCAL_CURRENCY_CODE &&
      !getVoucherKindByArcaType(pending.tipoArca)?.isElectronicCredit
      ? otherSaleReview(asked, pending)
      : { nothing: outcome(entorno, current, { next: BY_HAND() }) };
  },
  title: 'Seguir un comprobante pendiente',
});
