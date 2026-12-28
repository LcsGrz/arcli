import { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { joinWithAnd } from '../../lib/text/join-with-and';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { ACTIVATE_COMMAND } from '../../modules/pending/pending-commands';
import type { ScheduleQuestionJson } from '../../modules/pending/scheduled.presenter';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import type { ScriptResult } from '../../services/process/run-node-script';
import { SHOW_SCHEDULED_COMMAND } from '../commands/billing-shortcuts.command';

import { answer, errorAnswer, maybeSent, type McpAnswer, personTerminal, readJson } from './mcp-answer';
import { sameIssuerNote } from './mcp-issuers';
import { amountText, type ScheduleSummary } from './mcp-summary';
import { type ChangeRow, lineText, ownJson, type ReadArcli, row } from './mcp-tool';
import { fields, listOf, text, texts } from './shown-fields';
import type { VoucherInput } from './voucher-flags';

/*
 * Dejar un comprobante programado con `emitir_comprobante`: qué se pide, qué ve la persona antes del sí y cómo se cuenta que
 * quedó. Lo que no puede pasar es que se lea como emitido, o que la IA lo emita porque "no salió". Verlos y cancelarlos, en
 * mcp-scheduled-tools.ts.
 */

export const scheduleInput = {
  programar: lineText(20)
    .optional()
    .describe(
      'Solo si la persona pidió que salga otro día: qué día, DD/MM/AAAA. No se emite ahora: queda programado y sale ese día, con esa fecha (sin `fechaComprobante`). Las fechas del servicio y el vencimiento son las de ese primer comprobante. En moneda extranjera necesita `cotizacionMoneda`, salvo con `mismaMoneda`: ahí va la oficial de ese día.',
    ),
  repetir: z
    .literal(MONTHLY, { error: `por ahora solo puede ser \`${MONTHLY}\`` })
    .optional()
    .describe(
      `Con \`programar\`: \`${MONTHLY}\`, si pidió que salga todos los meses. Sale uno por mes hasta que lo cancele; el período y el vencimiento se corren con el mes. En moneda extranjera, sin \`cotizacionMoneda\`: el total es en esa moneda y cada mes va la cotización oficial. No va en notas.`,
    ),
};

export interface ScheduleInput {
  readonly programar?: string;
  readonly repetir?: typeof MONTHLY;
}

/** Con cualquiera de los dos nunca se emite: `repetir` solo es un error del comando. */
export const isSchedule = ({ programar, repetir }: ScheduleInput): boolean =>
  programar !== undefined || repetir !== undefined;

const scheduleFlags = ({ programar, repetir }: ScheduleInput): string[] => [
  ...(programar === undefined ? [] : [`--programar=${programar}`]),
  ...(repetir === undefined ? [] : [`--repetir=${repetir}`]),
];

interface Asked extends ScheduleInput {
  readonly entorno: ArcliEnvironment;
  readonly tipo: string;
}

/** Lo que da `__mirar-programado`. */
export interface ScheduleLook extends ScheduleQuestionJson {
  readonly avisos: readonly string[];
  readonly vistaPrevia: { readonly solicitud: UnnumberedVoucherRequest };
}

/** Cómo quedaría, con las fechas de ese día. No guarda nada. */
export const lookAtSchedule = (asked: Asked, voucher: VoucherInput, read: ReadArcli): Promise<ScheduleLook> =>
  read({
    args: [SHOW_SCHEDULED_COMMAND, asked.tipo, ...scheduleFlags(asked), `--${asked.entorno}`, '--json'],
    environment: asked.entorno,
    file: voucher,
    shown: ownJson<ScheduleLook>(),
  });

/** Lo que se guarda, también si la descripción o la condición de venta salen del cliente guardado o de la configuración. */
export const scheduledComprobante = (
  comprobante: VoucherInput,
  { condicionVenta, descripcion }: ScheduleLook,
): VoucherInput => ({
  ...comprobante,
  condicionVenta: comprobante.condicionVenta === null ? null : (condicionVenta ?? comprobante.condicionVenta),
  descripcion: descripcion ?? comprobante.descripcion,
});

/** Para la pregunta: `para el 05/01/2027`. */
export const scheduleText = ({ repetir }: ScheduleInput, { dia }: ScheduleLook): string =>
  repetir === undefined ? `para el ${dia}` : `para todos los meses, desde el ${dia}`;

/** El total aprobado. Si va la cotización oficial de cuando sale, sin ella: la de la vista previa es de referencia. */
export const scheduleAmount = (solicitud: UnnumberedVoucherRequest, { cotizacionOficial }: ScheduleLook): string =>
  cotizacionOficial === null ? amountText(solicitud) : formatMoneyLabel(solicitud.ImpTotal, solicitud.MonId);

/** Lo que suma al resumen. El total que se ve puede no ser el que sale: con ítems guardados, o con la cotización oficial. */
export function scheduleSummary({
  cotizacionOficial,
  dia,
  preciosDelDia,
  salenSolas,
  seRepite,
}: Pick<ScheduleLook, 'cotizacionOficial' | 'dia' | 'preciosDelDia' | 'salenSolas' | 'seRepite'>): ScheduleSummary {
  const changing = joinWithAnd([
    ...(preciosDelDia ? ['el precio'] : []),
    ...(cotizacionOficial === null ? [] : ['la cotización oficial']),
  ]);

  return {
    alone: salenSolas ? 'sale solo' : 'no sale solo: hay que activarlo',
    day: [
      seRepite === null ? `Fecha ${dia}` : `Todos los meses desde el ${dia}, hasta que lo canceles`,
      ...(changing ? [`con ${changing} de ${seRepite === null ? 'ese día' : 'cada mes'}`] : []),
    ],
  };
}

/** En el detalle, antes que los datos del comprobante: que ahora no se emite, qué día sale y las fechas de los que siguen. */
export const scheduleRows = ({ dia, seRepite, siguen }: ScheduleLook): ChangeRow[] => [
  ...row('Ahora', 'no se emite nada'),
  ...row('Sale el', dia),
  ...row('Se repite', seRepite),
  ...siguen.flatMap((dates) => row('Después', dates)),
];

export const scheduleNotes = ({ cotizacionOficial, notas, siguen }: ScheduleLook): readonly string[] => [
  siguen.length === 0 ? 'Ese día no se te vuelve a preguntar.' : 'Ningún mes se te vuelve a preguntar.',
  ...(cotizacionOficial === null ? [] : [cotizacionOficial]),
  ...notas,
];

export const NOT_SCHEDULED = { emitido: 'no', programada: 'no' } as const;

/** Lo que corre la persona. Con el día escrito: si pasa la medianoche, uno relativo sería otro. */
export const scheduleCommand = ({ repetir }: ScheduleInput, { dia }: ScheduleLook): string[] => [
  ...['--programar', dia],
  ...(repetir === undefined ? [] : ['--repetir', repetir]),
];

/** El que guarda. `--emitir` ahí es el sí de la persona: no emite. */
export const scheduleArgs = ({ entorno, repetir, tipo }: Asked, { dia }: ScheduleLook): string[] => [
  tipo,
  ...scheduleFlags({ programar: dia, repetir }),
  ...['--emitir', `--${entorno}`, '--json'],
];

// --- Lo que pasó ------------------------------------------------------------------------------------------------------

/** De uno programado, con o sin de quién es. */
export const scheduledFields = fields(
  ...(['id', 'moneda', 'preciosDelDia', 'programadaPara', 'puntoVenta', 'repetir', 'tipoArca', 'total'] as const),
).extend({ proximas: listOf(fields('fecha', 'servicioDesde', 'servicioHasta', 'vencimientoPago')) });

/** Los que confirmó el comando: con otro estado no se entiende qué pasó. */
const savedSchedule = scheduledFields.extend({
  avisos: texts,
  estado: z.literal('programado'),
  id: z.string(),
  programadaPara: z.string(),
});

const failureCode = z.object({ codigo: z.string(), error: text });

/** Que salgan solos lo activa la persona: ninguna herramienta lo hace. */
export const activateNote = (): string =>
  `No sale solo. Para que salga, la persona tiene que correr ${ACTIVATE_COMMAND} una sola vez en ${personTerminal()}: decíselo. No lo corras vos.`;

const listArgs = (entorno: ArcliEnvironment) => ['arcli', 'programadas', `--${entorno}`];
export const listScheduledCommand = (entorno: ArcliEnvironment): string =>
  formatShellCommand(listArgs(entorno), process.platform);

/** Si quedó programado, si no, o si no se sabe. Nunca dice que se emitió. */
export function scheduleAnswer(
  entorno: ArcliEnvironment,
  { cotizacionOficial, salenSolas }: ScheduleLook,
  { stderr, stdout }: ScriptResult,
): McpAnswer {
  const { data: saved } = savedSchedule.safeParse(readJson(stdout));

  if (saved) {
    const [next] = saved.proximas ?? [];

    return answer({
      entorno,
      ...issuerJson(),
      emitido: 'no',
      programada: 'si',
      mensaje: [
        `Quedó programado para el ${formatArgentineDate(saved.programadaPara)}: todavía no está emitido, y es lo que pidió la persona. No lo emitas ni lo programes de nuevo.`,
        ...(typeof next?.fecha === 'string'
          ? [
              `Se repite todos los meses: el que sigue, el ${formatArgentineDate(next.fecha)}. Para cortarlo, \`cancelar_programada\`.`,
            ]
          : []),
        ...(cotizacionOficial === null ? [] : [cotizacionOficial]),
        salenSolas ? 'Sale solo ese día, con la computadora prendida.' : activateNote(),
      ].join(' '),
      salenSolas,
      ...(salenSolas ? {} : { comando: ACTIVATE_COMMAND.replaceAll('`', '') }),
      ...saved,
    });
  }

  const raw = readJson(stderr);
  const { data: failure } = failureCode.safeParse(raw);

  return failure && !maybeSent(failure)
    ? errorAnswer(raw, entorno, NOT_SCHEDULED)
    : answer({
        entorno,
        ...issuerJson(),
        emitido: 'no',
        programada: 'no-se-sabe',
        mensaje: `ARCLI se cortó antes de decir si quedó programado. No se emitió nada. Antes de pedirlo de nuevo, fijate si está en \`programadas\`.${sameIssuerNote()}`,
        comando: listScheduledCommand(entorno),
      });
}
