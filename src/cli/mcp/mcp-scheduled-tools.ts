import { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { documentTypeCode } from '../../modules/catalog/arca-codes';
import { getVoucherKindByArcaType } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle, voucherPronoun } from '../../modules/catalog/voucher-names';
import { namedVoucherKind } from '../../modules/catalog/voucher-types';
import { billingDocumentTypeSchema } from '../../modules/catalog/voucher-values';
import { shortId } from '../../modules/pending/pending-commands';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { cancelNotes, type ScheduledJson } from '../../modules/pending/scheduled.presenter';
import { SCHEDULED_LABELS } from '../../modules/pending/scheduled-edit.presenter';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import { SHOW_EDIT_COMMAND } from '../commands/scheduled.command';
import type { ScheduledEditLook } from '../commands/scheduled-edit-look.action';
import { formatShortQuestion } from '../emission-texts';

import { personTerminal } from './mcp-answer';
import { receiverText, totalText } from './mcp-pending-tools';
import { activateNote, scheduledFields } from './mcp-schedule';
import { changeSummary, identityText, noticesText } from './mcp-summary';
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
import { voucherInput } from './mcp-voucher-tools';
import { clientsChoice, fields, listOf, pendingId, text, texts } from './shown-fields';
import { ENVIRONMENT_TEXT } from './shown-voucher';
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

/** El documento va entero: con el número solo, no se sabe de qué es. */
function editFlags(changes: EditInput): string[] {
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

    if (getVoucherKindByArcaType(tipoArca)?.isElectronicCredit !== false) {
      return {
        nothing: {
          guardado: false,
          mensaje: `Desde acá se cambian facturas, notas y recibos A, B y C, y esta es ${formatVoucherWithArticle(kind)}. La persona la cambia en ${personTerminal()}, con \`comando\` y lo que cambia. No lo corras vos.`,
          comando: formatShellCommand(['arcli', ...byHand, `--${entorno}`], process.platform),
        },
      };
    }

    const flags = [
      ...editFlags(comprobante),
      ...(programar === undefined ? [] : [`--programar=${programar}`]),
      ...(repetir === undefined ? [] : repetir === 'no' ? ['--sin-repetir'] : [`--repetir=${repetir}`]),
    ];
    const look = await read({
      args: ['programadas', SHOW_EDIT_COMMAND, id, ...flags, ...on],
      environment: entorno,
      shown: ownJson<ScheduledEditLook>(),
    });
    const { avisos, cambios, datos, notas, nuevo, salenSolas, version } = look;

    if (cambios.length === 0) {
      return { nothing: { guardado: false, mensaje: 'No se cambió nada: ya está así.', avisos } };
    }

    const rows = editedRows(cambios);
    const receiver = namedReceiverText(nuevo, identityText);
    const amount = totalText(nuevo);
    const before = cambios.find(({ dato }) => dato === SCHEDULED_LABELS.programadaPara)?.antes;
    const day = formatArgentineDate(nuevo.programadaPara);

    return {
      accept: `Sí, cambiar${voucherPronoun(kind)}`,
      command: [...byHand, ...flags, `--${entorno}`],
      notes: notas,
      question: formatShortQuestion('Cambiamos', entorno, {
        amount: undefined,
        subject: formatVoucherWithArticle(kind),
        when: `que sale el ${before ?? day}`,
      }),
      rows: [
        ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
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
        // Las fechas de los que siguen son largas y taparían otro cambio; en el detalle están.
        joinParts([
          noticesText(avisos.length),
          ...changeSummary(rows.filter(({ dato }) => dato !== SCHEDULED_LABELS.proximas)),
        ]),
        joinParts([
          receiver && `Para ${receiver}`,
          amount && `total ${amount}`,
          `sale el ${day}`,
          nuevo.repetir === null ? undefined : 'vale para las que siguen',
        ]),
      ],
      undone: { cambiada: 'no', entorno },
      version,
    };
  },
  title: 'Cambiar un comprobante programado',
});
