import { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { documentTypeCode } from '../../modules/catalog/arca-codes';
import { getVoucherKindByArcaType } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle, voucherPronoun } from '../../modules/catalog/voucher-names';
import { namedVoucherKind } from '../../modules/catalog/voucher-types';
import { billingDocumentTypeSchema } from '../../modules/catalog/voucher-values';
import { shortId } from '../../modules/pending/pending-commands';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { cancelNotes, scheduledAlikeIn, type ScheduledJson } from '../../modules/pending/scheduled.presenter';
import { SCHEDULED_LABELS } from '../../modules/pending/scheduled-edit.presenter';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import { SHOW_EDIT_COMMAND } from '../commands/scheduled.command';
import type { ScheduledEditLook } from '../commands/scheduled-edit-look.action';
import { formatShortQuestion } from '../emission-texts';

import { personTerminal } from './mcp-answer';
import { receiverText, totalText } from './mcp-pending-tools';
import { activateNote, scheduledFields, scheduleSummary } from './mcp-schedule';
import { changeText, emissionQuestion, identityText, noticesText, shortText } from './mcp-summary';
import {
  defineConfirmedTool,
  defineTool,
  editedRows,
  environment,
  HOW_CONFIRMS,
  lineText,
  noticeRows,
  ownJson,
  row,
} from './mcp-tool';
import { OTHER_SALE_LABEL, voucherInput } from './mcp-voucher-tools';
import { clientsChoice, fields, listOf, pendingId, text, texts } from './shown-fields';
import { ENVIRONMENT_TEXT, findIssued, issuedRow } from './shown-voucher';
import { voucherFlags } from './voucher-flags';

/*
 * Ver, cambiar y cancelar los programados: `arcli programadas`, `programadas editar` y `programadas cancelar`. Emitirlos
 * (`correr`) y que salgan solos (`activar`, `desactivar`) quedan para la persona. Programar uno, en mcp-schedule.ts.
 */

const scheduledEmail = fields('asunto')
  .extend({ para: z.array(z.string()) })
  .nullable()
  .optional();

/** Sin `clients`, nada que diga de quién es cada uno. */
const scheduledList = (clients: boolean) =>
  z
    .object({
      avisos: texts,
      programadas: listOf(
        scheduledFields.extend({
          ...fields('creadoEl', 'estado', ...(clients ? (['receptor'] as const) : [])).shape,
          error: fields('codigo').extend({ texto: text }).nullable().optional(),
          ...(clients ? { email: scheduledEmail } : {}),
        }),
      ),
      salenSolas: z.boolean(),
    })
    .transform((list) => ({
      ...issuerJson(),
      ...list,
      ...(list.salenSolas ? {} : { comoActivar: activateNote() }),
    }));

export const listScheduled = defineTool({
  command: ({ conDatosDeClientes }) => ({
    args: ['programadas'],
    shown: scheduledList(conDatosDeClientes === true),
  }),
  description:
    'Los comprobantes programados: los que van a salir otro día (`programadaPara`) y los que se repiten todos los meses (`repetir`; está el próximo, y en `proximas` los que siguen). Con `estado: "programado"` todavía no se emitieron y está bien: esperan su día, no los emitas. Con otro estado, ya pasó su día y no salió: está en `pendientes`. `salenSolas` dice si salen sin que la persona haga nada. No trae de quién es cada uno ni a qué email se manda cuando sale, salvo con `conDatosDeClientes`.',
  input: clientsChoice,
  name: 'programadas',
  title: 'Comprobantes programados',
});

/** Lo de `programadas ver`. */
interface ScheduledDetail extends ScheduledJson {
  readonly datos: { readonly receptorNombre?: string } | null;
}

/** Con el nombre, si se sabe. `named`: cómo se juntan. */
function namedReceiverText(
  scheduled: ScheduledDetail,
  named = (name: string, document: string) => `${name} (${document})`,
): string | undefined {
  const document = receiverText(scheduled);
  const name = scheduled.datos?.receptorNombre;

  return name && document && scheduled.receptor !== null && name !== document
    ? named(name, document)
    : (name ?? document);
}

const cancelled = scheduledFields
  .extend({ avisos: texts, estado: z.literal('descartado') })
  .transform(({ avisos, id, programadaPara, repetir }) => ({
    ...issuerJson(),
    cancelada: 'si',
    emitido: 'no',
    id,
    programadaPara,
    repetir,
    avisos,
  }));

export const cancelScheduled = defineConfirmedTool({
  description: `Cancela un comprobante programado, para que no salga. Si se repite, corta la serie: no sale ninguno más. Antes, la persona ve cuál es y lo confirma, ${HOW_CONFIRMS}. Usalo solo si lo pidió. No sirve para uno ya emitido: eso se ajusta con una nota de crédito.`,
  input: { entorno: environment, id: pendingId.describe('El `id` que da `programadas`. Alcanza con el principio.') },
  name: 'cancelar_programada',
  review: async ({ entorno, id: typed }, read) => {
    const on = [`--${entorno}`, '--json'];
    const scheduled = await read({
      args: ['programadas', 'ver', typed, ...on],
      environment: entorno,
      shown: ownJson<ScheduledDetail>(),
    });
    const { estado, id, programadaPara, puntoVenta, repetir, tipoArca } = scheduled;

    if (estado !== 'programado') {
      // Sin `--confirmar` no cancela nunca: dice qué pasó con él.
      await read({
        args: ['programadas', 'cancelar', id, ...on],
        environment: entorno,
        shown: ownJson<object>(),
      });
    }

    const kind = namedVoucherKind(tipoArca);
    const day = formatArgentineDate(programadaPara);
    const notes = cancelNotes(repetir !== null);
    const receiver = namedReceiverText(scheduled, identityText);

    return {
      accept: `Sí, cancelar${voucherPronoun(kind)}`,
      command: ['programadas', 'cancelar', shortId({ id }), `--${entorno}`],
      notes,
      question: formatShortQuestion('Cancelamos', entorno, {
        amount: totalText(scheduled),
        subject: formatVoucherWithArticle(kind),
        when: `que sale el ${day}`,
      }),
      rows: [
        ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
        ...row('Comprobante', kind.displayName),
        ...row('Sale el', day),
        ...row('Punto de venta', String(puntoVenta)),
        ...row('Receptor', namedReceiverText(scheduled)),
        ...row('Importe total', totalText(scheduled)),
      ],
      save: {
        args: ['programadas', 'cancelar', id, '--confirmar', ...on],
        environment: entorno,
        shown: cancelled,
      },
      // En la terminal muestra cuál es y pregunta.
      seeAll: 'comando',
      summary: [joinParts([receiver && `Para ${receiver}`, `punto de venta ${puntoVenta}`]), ...notes.slice(0, 1)],
      undone: { cancelada: 'no', entorno },
    };
  },
  title: 'Cancelar un comprobante programado',
});

const editInput = voucherInput
  .omit({ dia: true, fechaComprobante: true })
  .optional()
  .describe(
    'Solo lo que cambia, con las claves de `comprobante` en `emitir_comprobante` (`montoTotal`, `items`, `descripcion`...). Para otro receptor: `cliente`, o `tipoDocumento` con `numeroDocumento`.',
  );

type EditInput = NonNullable<z.infer<typeof editInput>>;

/** Lo que un flag no puede decir: salteado, parecería que cambió. */
function assertExpressible(changes: EditInput): void {
  const { alicuotas, importeExento, importeNoGravado, items, mismaMoneda, numeroDocumento, tipoDocumento } = changes;
  const redo = 'cancelalo con `cancelar_programada` y programalo de nuevo, si la persona quiere';
  const problem = [
    importeExento === 0 && `\`importeExento\` no se puede sacar al cambiarlo: ${redo}.`,
    importeNoGravado === 0 && `\`importeNoGravado\` no se puede sacar al cambiarlo: ${redo}.`,
    mismaMoneda === false && `\`mismaMoneda\` no se puede sacar al cambiarlo: ${redo}.`,
    alicuotas?.length === 0 && '`alicuotas` no puede ir vacía: para una sola, mandá `alicuotaIva`.',
    items?.length === 0 && '`items` no puede ir vacía: para un importe sin ítems, mandá `montoTotal`.',
    tipoDocumento === 'consumidor-final' &&
      numeroDocumento !== undefined &&
      '`numeroDocumento` no va con `tipoDocumento: "consumidor-final"`: para identificarlo, mandá `dni`, `cuit`, `cuil` o `pasaporte`.',
  ].find((each) => each !== false);

  if (problem) {
    throw new InputValidationError(problem);
  }
}

/** El documento va entero: con el número solo, no se sabe de qué es. */
function editFlags(changes: EditInput): string[] {
  assertExpressible(changes);

  const { numeroDocumento, tipoDocumento } = changes;
  const needsNumber = tipoDocumento !== undefined && tipoDocumento !== 'consumidor-final';

  if (needsNumber ? numeroDocumento === undefined : numeroDocumento !== undefined && tipoDocumento === undefined) {
    throw new InputValidationError('`tipoDocumento` y `numeroDocumento` van juntos.');
  }

  const type = billingDocumentTypeSchema.optional().safeParse(tipoDocumento);

  if (!type.success) {
    throw new InputValidationError(`\`tipoDocumento\` tiene que ser: ${billingDocumentTypeSchema.options.join(', ')}.`);
  }

  // Sin documento, `voucherFlags` no escribe ninguno.
  return voucherFlags(changes, {
    DocNro: Number(numeroDocumento ?? 0),
    DocTipo: type.data === undefined ? 0 : documentTypeCode(type.data),
  });
}

/** Lo que se corre solo con otro dato (el período y el vencimiento con el día, las fechas de los que siguen). */
const DRAGGED = ['servicioDesde', 'servicioHasta', 'vencimientoPago', 'proximas'] as const;

/**
 * El renglón de los cambios: primero el total, después lo que se pidió, y lo demás contado. Con más de uno, un texto
 * largo se acorta para que no tape el que sigue.
 */
function changedLine(changes: ScheduledEditLook['cambios'], asked: EditInput): string[] {
  const dragged = new Set<string>(
    DRAGGED.filter((key) => key === 'proximas' || asked[key] === undefined).map((key) => SCHEDULED_LABELS[key]),
  );
  const primary = editedRows(changes.filter(({ dato }) => !dragged.has(dato))).toSorted(
    (a, b) => Number(b.dato === SCHEDULED_LABELS.total) - Number(a.dato === SCHEDULED_LABELS.total),
  );
  const shown = primary.length > 2 ? primary.slice(0, 1) : primary;
  const names = new Set(shown.map(({ dato }) => dato));
  const rest = changes.filter(({ dato }) => !names.has(dato));
  const alone = shown.length === 1 && rest.length === 0;

  return [
    ...shown.map((each) => changeText(alone ? each : { ...each, ahora: shortText(each.ahora) })),
    ...(rest.length === 0 ? [] : [`Y ${rest.length} más: ${rest.map(({ dato }) => dato).join(', ')}`]),
  ];
}

/** Lo que contestó `programadas editar`. */
const edited = scheduledFields.extend({ avisos: texts, estado: z.literal('programado') });

export const editScheduled = defineConfirmedTool({
  description: `Cambia uno programado sin cancelarlo: el importe, los ítems, el receptor, el día en que sale o si se repite. Antes, la persona ve qué cambia y lo confirma, ${HOW_CONFIRMS}. Usalo solo si lo pidió, y mandá solo lo que cambia. No emite nada. En uno que se repite, vale para los que siguen. El email al que se manda lo cambia la persona.`,
  input: {
    entorno: environment,
    id: pendingId.describe('El `id` que da `programadas`. Alcanza con el principio.'),
    comprobante: editInput,
    programar: lineText(20).optional().describe('Si cambia el día en que sale: DD/MM/AAAA.'),
    repetir: z
      .enum([MONTHLY, 'no'], { error: `tiene que ser \`${MONTHLY}\` o \`no\`` })
      .optional()
      .describe(`\`${MONTHLY}\`: que salga todos los meses. \`no\`: que salga una sola vez.`),
  },
  level: 'emite',
  name: 'editar_programada',
  review: async ({ comprobante = {}, entorno, id: typed, programar, repetir }, read) => {
    const on = [`--${entorno}`, '--json'];
    const { id, tipoArca } = await read({
      args: ['programadas', 'ver', typed, ...on],
      environment: entorno,
      shown: ownJson<ScheduledDetail>(),
    });
    const kind = namedVoucherKind(tipoArca);
    const byHand = ['programadas', 'editar', shortId({ id })];
    const billing = getVoucherKindByArcaType(tipoArca);

    if (billing === null || billing.isElectronicCredit) {
      return {
        nothing: {
          guardado: false,
          mensaje: `Desde acá se cambian facturas, notas y recibos A, B y C, y esta es ${formatVoucherWithArticle(kind)}. La persona la cambia en ${personTerminal()}, con \`comando\` y lo que cambia. No lo corras vos.`,
          comando: formatShellCommand(['arcli', ...byHand, `--${entorno}`], process.platform),
        },
      };
    }

    const flagsFor = (day: readonly string[]) => [
      ...editFlags(comprobante),
      ...day,
      ...(repetir === undefined ? [] : repetir === 'no' ? ['--sin-repetir'] : [`--repetir=${repetir}`]),
    ];
    const look = await read({
      args: [
        'programadas',
        SHOW_EDIT_COMMAND,
        id,
        ...flagsFor(programar === undefined ? [] : [`--programar=${programar}`]),
        ...on,
      ],
      environment: entorno,
      shown: ownJson<ScheduledEditLook>(),
    });
    const { avisos, cambios, datos, notas, nuevo, receptorCambia, salenSolas, solicitud, version } = look;

    if (cambios.length === 0) {
      return { nothing: { guardado: false, mensaje: 'No se cambió nada: ya está así.', avisos } };
    }

    const day = formatArgentineDate(nuevo.programadaPara);
    // Con el día escrito: si pasa la medianoche, "mañana" sería otro.
    const flags = flagsFor(programar === undefined ? [] : ['--programar', day]);
    const written = [...byHand, ...flags, `--${entorno}`];

    if (receptorCambia && nuevo.email !== null) {
      return {
        nothing: {
          guardado: false,
          mensaje: `No se cambió: cambia a quién va y este se manda por email, así que desde acá le podría llegar al anterior. La persona lo corre en ${personTerminal()} con \`comando\`: ahí ve a qué dirección va, y puede sumar \`--email\` o \`--sin-email\`. No lo corras vos.`,
          comando: formatShellCommand(['arcli', ...written], process.platform),
        },
      };
    }

    const issued = solicitud ? await findIssued(billing.shortcut, solicitud, entorno, read) : [];
    const scheduledAlike = [...new Set(avisos.map(scheduledAlikeIn).filter((alike) => alike !== undefined))];
    const otherSale = issued.length > 0 || scheduledAlike.length > 0;
    const rows = editedRows(cambios);
    const receiver = namedReceiverText(nuevo, identityText);
    const amount = totalText(nuevo);
    const before = cambios.find(({ dato }) => dato === SCHEDULED_LABELS.programadaPara)?.antes;
    // Con ítems guardados o en otra moneda, el total que se ve puede no ser el que sale.
    const [, changing] = scheduleSummary({
      cadaMes: nuevo.repetir !== null && isForeignCurrency({ currencyCode: nuevo.moneda ?? undefined }) ? '' : null,
      dia: day,
      preciosDelDia: nuevo.preciosDelDia,
      salenSolas,
      seRepite: nuevo.repetir,
    }).day;
    // Los avisos que ya dice la pregunta no se cuentan.
    const notices = avisos.filter((aviso) => !scheduledAlikeIn(aviso)).length;

    return {
      accept: otherSale ? OTHER_SALE_LABEL : `Sí, cambiar${voucherPronoun(kind)}`,
      command: written,
      notes: notas,
      otherSale,
      question: emissionQuestion(kind, entorno, {
        amount: undefined,
        isRepeated: issued.length > 0,
        scheduledAlike,
        verb: 'Cambiamos',
        when: `que sale el ${before ?? day}`,
      }),
      rows: [
        ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
        ...issuedRow(issued),
        ...row('Comprobante', kind.displayName),
        ...rows,
        ...datos.flatMap(({ ahora, dato }) => row(dato, ahora)),
        ...noticeRows(avisos),
      ],
      save: {
        args: ['programadas', 'editar', id, ...flags, '--emitir', ...on],
        environment: entorno,
        shown: edited.transform(({ avisos: after, id: saved, moneda, programadaPara, repetir: repeats, total }) => ({
          ...issuerJson(),
          cambiada: 'si',
          emitido: 'no',
          id: saved,
          programadaPara,
          repetir: repeats,
          total,
          moneda,
          avisos: after,
          ...(salenSolas ? {} : { comoActivar: activateNote() }),
        })),
      },
      // En la terminal muestra cómo queda y pregunta.
      seeAll: 'comando',
      summary: [
        joinParts([noticesText(notices), ...changedLine(cambios, comprobante)]),
        joinParts([
          receiver && `Para ${receiver}`,
          amount && `total ${amount}`,
          `sale el ${day}`,
          changing,
          nuevo.repetir === null ? undefined : 'vale para las que siguen',
        ]),
      ],
      undone: { cambiada: 'no', entorno },
      version,
    };
  },
  title: 'Cambiar un comprobante programado',
});
