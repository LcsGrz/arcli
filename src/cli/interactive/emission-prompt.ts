import { BACK, type Back } from '../../modules/interactive/wizard';
import type { EmissionChoice, EmissionConfirmationPlan } from '../../modules/pdf/pdf-decision';

import { actionChoice } from './action-choice';
import { copyCommandKey } from './copy-command-key';
import { chooseOne } from './prompts';

/**
 * Los botones de "¿Emitimos?": los mismos en los comandos con flags y en el asistente. En la lista van con su icono
 * (`actionChoice`); estos son el texto, el de la respuesta.
 *
 * @internal Exportado para los tests.
 */
export const EMIT_NOW_LABEL = 'Sí, emitir ahora';
const EMIT_WITH_PDF_LABEL = 'Sí, emitir y generar el PDF';
/**
 * Solo en el asistente, con algun dato editable (TUI-29).
 *
 * @internal Exportado para los tests.
 */
export const EDIT_DATA_LABEL = 'No, editar datos';
export const SCHEDULE_LABEL = 'No, programar para otro día';
/** @internal Exportado para los tests. */
export const DO_NOT_EMIT_LABEL = 'No, dejar sin emitir';

/** "No, editar datos": el asistente abre la lista de datos para cambiar (TUI-29). */
export const EDIT_DATA = 'editar-datos' as const;
export type EditData = typeof EDIT_DATA;

/** "No, programar para otro día": el asistente pregunta qué día y lo guarda sin emitir. */
export const SCHEDULE = 'programar' as const;
export type Schedule = typeof SCHEDULE;

/** Lo que solo pasa el asistente. */
export interface EmissionPromptOptions {
  /** El comando equivalente que se ve arriba, para copiarlo con la tecla c. Sin el, no se ofrece la tecla. */
  readonly copyCommand?: () => string;
  readonly editable: boolean;
  readonly schedulable?: boolean;
}

/**
 * "¿Emitimos?" con las opciones que arma `planEmissionConfirmation`: emitir, emitir y generar el PDF (si el PDF no
 * vino decidido por flag) o no emitir. En los comandos con flags, Esc cuenta como no. En el asistente (`'volver'`), Esc
 * devuelve BACK: vuelve a la ultima pregunta (TUI-15). Con `editable`, solo en el asistente, se suma "No, editar datos"
 * antes de no emitir, sin cambiar la opcion inicial (TUI-29); con `schedulable`, "No, programar para otro día", despues
 * de las de emitir. Escribir no filtra. Con `copyCommand`, el asistente
 * mostro el comando equivalente arriba: la tecla c lo copia (`copyCommandKey`).
 */
export async function askEmission(question: string, plan: EmissionConfirmationPlan): Promise<EmissionChoice | false>;
export async function askEmission(
  question: string,
  plan: EmissionConfirmationPlan,
  escape: 'volver',
  options?: EmissionPromptOptions,
): Promise<Back | EditData | EmissionChoice | Schedule | false>;
export async function askEmission(
  question: string,
  plan: EmissionConfirmationPlan,
  escape?: 'volver',
  options: EmissionPromptOptions = { editable: false },
): Promise<Back | EditData | EmissionChoice | Schedule | false> {
  // Los comandos con flags no pueden pasar `options` (la primera firma): ahi "No, editar datos" nunca se ofrece.
  const { copyCommand, editable, schedulable } = options;
  const escapeOptions: { readonly escapeLabel: string; readonly escapeValue: Back | false } =
    escape === 'volver'
      ? { escapeLabel: 'volver', escapeValue: BACK }
      : { escapeLabel: 'no emitir', escapeValue: false };

  return chooseOne<Back | EditData | EmissionChoice | Schedule | false>(
    question,
    [
      actionChoice('check', EMIT_NOW_LABEL, 'emitir' as const),
      ...(plan.offerPdf ? [actionChoice('check', EMIT_WITH_PDF_LABEL, 'emitir-con-pdf' as const)] : []),
      ...(schedulable ? [actionChoice('edit', SCHEDULE_LABEL, SCHEDULE)] : []),
      ...(editable ? [actionChoice('edit', EDIT_DATA_LABEL, EDIT_DATA)] : []),
      actionChoice('cross', DO_NOT_EMIT_LABEL, false as const),
    ],
    plan.initial,
    // Pocos botones: escribir no filtra, asi una tecla como la c no compite con una busqueda.
    { ...escapeOptions, filter: false, ...(copyCommand ? { keys: [copyCommandKey(copyCommand)] } : {}) },
  );
}
