import { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import { formatVoucherWithArticle, voucherPronoun } from '../../modules/catalog/voucher-names';
import { namedVoucherKind } from '../../modules/catalog/voucher-types';
import { shortId } from '../../modules/pending/pending-commands';
import { documentText } from '../../modules/pending/pendings.presenter';
import { cancelNotes, type ScheduledJson } from '../../modules/pending/scheduled.presenter';
import { formatCancelScheduledQuestion } from '../emission-texts';

import { activateNote, scheduledFields } from './mcp-schedule';
import { defineConfirmedTool, defineTool, environment, ownJson, row } from './mcp-tool';
import { ENVIRONMENT_TEXT } from './mcp-voucher-tools';
import { clientsChoice, fields, listOf, pendingId, text, texts } from './shown-fields';

/*
 * Ver y cancelar los programados: `arcli programadas` y `programadas cancelar`. Emitirlos (`correr`) y que salgan solos
 * (`activar`, `desactivar`) quedan para la persona. Programar uno, en mcp-schedule.ts.
 */

/** Sin `clients`, nada que diga de quién es cada uno. */
const scheduledList = (clients: boolean) =>
  z
    .object({
      avisos: texts,
      programadas: listOf(
        scheduledFields.extend({
          ...fields('creadoEl', 'estado', ...(clients ? (['receptor'] as const) : [])).shape,
          error: fields('codigo').extend({ texto: text }).nullable().optional(),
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
    'Los comprobantes programados: los que van a salir otro día (`programadaPara`) y los que se repiten todos los meses (`repetir`; está el próximo, y en `proximas` los que siguen). Con `estado: "programado"` todavía no se emitieron y está bien: esperan su día, no los emitas. Con otro estado, ya pasó su día y no salió: está en `pendientes`. `salenSolas` dice si salen sin que la persona haga nada. No trae de quién es cada uno, salvo con `conDatosDeClientes`.',
  input: clientsChoice,
  name: 'programadas',
  title: 'Comprobantes programados',
});

/** Lo de `programadas ver`. */
interface ScheduledDetail extends ScheduledJson {
  readonly datos: { readonly receptorNombre?: string } | null;
}

const receiverText = ({ datos, receptor }: ScheduledDetail): string => {
  const document = receptor === null ? undefined : documentText(receptor);
  const name = datos?.receptorNombre;

  return name && document && name !== document ? `${name} (${document})` : (name ?? document ?? 'Consumidor final');
};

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
  description:
    'Cancela un comprobante programado, para que no salga. Si se repite, corta la serie: no sale ninguno más. Antes, la persona ve cuál es y lo confirma en un cuadro. Usalo solo si lo pidió. No sirve para uno ya emitido: eso se ajusta con una nota de crédito.',
  input: { entorno: environment, id: pendingId.describe('El `id` que da `programadas`. Alcanza con el principio.') },
  name: 'cancelar_programada',
  review: async ({ entorno, id: typed }, read) => {
    const on = [`--${entorno}`, '--json'];
    const scheduled = await read({
      args: ['programadas', 'ver', typed, ...on],
      environment: entorno,
      shown: ownJson<ScheduledDetail>(),
    });
    const { estado, id, moneda, programadaPara, puntoVenta, repetir, tipoArca, total } = scheduled;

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

    return {
      accept: `Sí, cancelar${voucherPronoun(kind)}`,
      command: ['programadas', 'cancelar', shortId({ id }), `--${entorno}`],
      notes: cancelNotes(repetir !== null),
      question: formatCancelScheduledQuestion(`${formatVoucherWithArticle(kind)} que sale el ${day}`, entorno),
      rows: [
        ...row('Importe total', total === null || moneda === null ? undefined : formatMoneyLabel(total, moneda)),
        ...row('Receptor', receiverText(scheduled)),
        ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
        ...row('Comprobante', kind.displayName),
        ...row('Sale el', day),
        ...row('Punto de venta', String(puntoVenta)),
      ],
      save: {
        args: ['programadas', 'cancelar', id, '--confirmar', ...on],
        environment: entorno,
        shown: cancelled,
      },
      undone: { cancelada: 'no', entorno },
    };
  },
  title: 'Cancelar un comprobante programado',
});
