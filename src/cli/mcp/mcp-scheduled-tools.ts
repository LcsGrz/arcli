import { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatVoucherWithArticle, voucherPronoun } from '../../modules/catalog/voucher-names';
import { namedVoucherKind } from '../../modules/catalog/voucher-types';
import { shortId } from '../../modules/pending/pending-commands';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { cancelNotes, type ScheduledJson } from '../../modules/pending/scheduled.presenter';
import { formatShortQuestion } from '../emission-texts';

import { receiverText, totalText } from './mcp-pending-tools';
import { activateNote, scheduledFields } from './mcp-schedule';
import { identityText } from './mcp-summary';
import { defineConfirmedTool, defineTool, environment, HOW_CONFIRMS, ownJson, row } from './mcp-tool';
import { clientsChoice, fields, listOf, pendingId, text, texts } from './shown-fields';
import { ENVIRONMENT_TEXT } from './shown-voucher';

/*
 * Ver y cancelar los programados: `arcli programadas` y `programadas cancelar`. Emitirlos (`correr`) y que salgan solos
 * (`activar`, `desactivar`) quedan para la persona. Programar uno, en mcp-schedule.ts.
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
