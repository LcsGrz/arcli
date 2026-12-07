import { vi } from 'vitest';

import { BillingService } from '../../../modules/billing/billing.service';
import type { UnnumberedVoucherRequest } from '../../../modules/billing/voucher-request';
import { ExportService } from '../../../modules/export/export.service';
import type { ExportVoucherPayload, ResolvedExportVoucher } from '../../../modules/export/export.types';
import type { IssuedVoucher, VoucherHistoryGateway } from '../../../modules/vouchers/voucher-history';
import { billingAnswer } from '../../../testing/arca-answers';
import { stripAnsi } from '../../../ui';
import type { Choice } from '../prompts';
import type { InteractiveSession } from '../session';

import type { Screens } from './screens';
import { createBillingSession } from './screens.fixtures';

/*
 * Lo comun de los tests de "No, editar datos" en los flujos reales (TUI-29 PR 2b): las respuestas a "¿Emitimos?", los
 * textos de la linea de ayuda de la lista por familia, lo que mostro cada "¿Qué datos cambiamos?" y lo que se armo para
 * ARCA en cada vista previa y al emitir. Los flujos corren con `createScreens` (guion estricto: cada pregunta, en orden)
 * y la sesion de `screens.fixtures.ts`.
 */

export const EDIT = [/^¿Emitimos/, 'No, editar datos'] as const;
export const NO_EMIT = [/^¿Emitimos/, 'No, dejar sin emitir'] as const;
export const EMIT = [/^¿Emitimos/, 'Sí, emitir ahora'] as const;
export const WHAT_TO_EDIT = /^¿Qué datos cambiamos\?/;

/** La linea atenuada de la lista, por familia (plan de TUI-29 PR 2b). */
export const INVOICE_HINT =
  'El tipo de comprobante no se cambia acá: para otro, elegí "No, dejar sin emitir" y empezá de nuevo.';
export const NOTE_HINT =
  'El comprobante asociado no se cambia acá: para otro, elegí "No, dejar sin emitir" y empezá de nuevo.';
export const REPEAT_HINT =
  'El comprobante que repetís y su receptor no se cambian acá: para otro, elegí "No, dejar sin emitir" y empezá de nuevo.';

/** Todos los textos de una llamada (opciones, descripciones y cualquier otro argumento), sin color. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    return [stripAnsi(value)];
  }

  if (Array.isArray(value)) {
    return value.flatMap(textsOf);
  }

  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(textsOf);
  }

  return [];
}

/** Una lista "¿Qué datos cambiamos?" como se vio: cada fila, su etiqueta (antes del separador) y lo marcado al abrir. */
export interface EditList {
  readonly labels: readonly string[];
  readonly rows: readonly string[];
  readonly selected: readonly string[];
  /** Todo el texto de la pregunta: filas, descripciones y lo que se le pase aparte (la linea de ayuda). */
  readonly texts: readonly string[];
}

/** Las listas "¿Qué datos cambiamos?" que se abrieron, en orden. */
export function editLists(screens: Screens): EditList[] {
  return screens.script.chooseManyStep.mock.calls
    .filter(([message]) => WHAT_TO_EDIT.test(message))
    .map((call) => {
      const choices = call[1] as ReadonlyArray<Choice<unknown>>;
      const marked = (call[2] ?? []) as readonly unknown[];
      const rows = choices.map((choice) => stripAnsi(choice.name));

      return {
        labels: rows.map((row) => row.split(/ [—-] /)[0] ?? row),
        rows,
        selected: choices
          .filter((choice) => marked.includes(choice.value))
          .map((choice) => stripAnsi(choice.short ?? choice.name)),
        texts: textsOf(call),
      };
    });
}

/** Con que arranco escrita cada vez la pregunta de texto que coincide (`previousAnswer`). */
export function typedAt(screens: Screens, question: RegExp): Array<string | undefined> {
  return screens.script.askTextStep.mock.calls
    .filter(([message]) => question.test(message))
    .map(([, options]) => options?.previousAnswer);
}

/** Corre el flujo con lo que escribe en la terminal en la transcripcion de `screens`. */
async function writingTo(screens: Screens, run: () => Promise<unknown>): Promise<void> {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => screens.write(chunk));

  try {
    await run();
  } finally {
    write.mockRestore();
  }
}

/** Corre el flujo grabando la pantalla y devuelve cada solicitud armada para ARCA (vista previa y emision), en orden. */
export async function recordRequests(
  screens: Screens,
  run: () => Promise<unknown>,
): Promise<readonly UnnumberedVoucherRequest[]> {
  const build = vi.spyOn(BillingService.prototype, 'buildVoucherPayload');

  await writingTo(screens, run);

  const requests = build.mock.results.flatMap((result) =>
    result.type === 'return' ? [result.value as UnnumberedVoucherRequest] : [],
  );

  build.mockRestore();

  return requests;
}

/**
 * Lo mismo para la E (TUI-29 PR 3): cada solicitud a `FEXAuthorize` que resolvio `ExportService` en una vista previa,
 * en orden. Al emitir va la de la ultima vista previa (`emitExport` recibe esa resolucion), asi que la ultima es la que
 * recibiria ARCA.
 */
export async function recordExportRequests(
  screens: Screens,
  run: () => Promise<unknown>,
): Promise<readonly ExportVoucherPayload[]> {
  const resolve = vi.spyOn(ExportService.prototype, 'resolve');

  try {
    await writingTo(screens, run);

    return resolve.mock.settledResults.flatMap((result) =>
      result.type === 'fulfilled' ? [(result.value as ResolvedExportVoucher).payload] : [],
    );
  } finally {
    resolve.mockRestore();
  }
}

/** La sesion de los golden, con ARCA que aprueba lo que se emite. */
export function approvingSession(
  config: Record<string, unknown> = {},
  history?: VoucherHistoryGateway,
): InteractiveSession {
  const base = createBillingSession(config);

  vi.mocked(base.billingGateway.createVoucher).mockImplementation(async () =>
    billingAnswer({ cae: '86400940834693', response: {} }),
  );

  return history ? { ...base, historyGateway: history } : base;
}

/** La sesion de los golden con el padron de prueba: cada CUIT es una sociedad inscripta en IVA, con un nombre ficticio. */
export function padronSession() {
  const getTaxpayerDetails = vi.fn(async (cuit: number) => ({
    datosGenerales: { estadoClave: 'ACTIVO', razonSocial: `PRUEBA ${cuit} SA`, tipoPersona: 'JURIDICA' },
    datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
  }));
  const session: InteractiveSession = {
    ...approvingSession({ consultarPadron: true }),
    arca: { registerInscriptionProofService: { getTaxpayerDetails } } as never,
  };

  return { getTaxpayerDetails, session };
}

/** Lo que recibio ARCA al emitir, en orden. */
export function emitted(session: InteractiveSession): ReadonlyArray<Record<string, unknown>> {
  return vi.mocked(session.billingGateway.createVoucher).mock.calls.map(([request]) => request as never);
}

/** Un historial de un solo tipo de ARCA, para un original que los fixtures no tienen. */
export function historyOf(arcaType: number, vouchers: readonly IssuedVoucher[]): VoucherHistoryGateway {
  return {
    getLastNumber: async (_pointOfSale, type) =>
      type === arcaType ? vouchers.reduce((max, item) => Math.max(max, item.number), 0) : 0,
    getVoucher: async (number, _pointOfSale, type) =>
      type === arcaType ? vouchers.find((item) => item.number === number) : undefined,
  };
}
