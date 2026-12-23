import { EMITTED_WITH_ERROR_SUGGESTION, EMITTED_WITH_OBSERVATION_SUGGESTION } from './emission-response';

/** Una fila de la tabla de rechazos de un servicio: que paso y que hacer. */
export interface ArcaRejection {
  /** Codigos de `Errors` u `Observaciones` de WSFE (en la E, de `FEXErr` o `Motivos_Obs`). */
  readonly codes: readonly number[];
  readonly guide?: string;
  /** Para los que llegan sin codigo o con uno que varia. */
  readonly pattern?: RegExp;
  /** Propone emitir de nuevo: con CAE no se muestra, porque duplicaria el comprobante. */
  readonly retry?: true;
  readonly what: string;
  readonly todo: string;
}

/** Lo que se sugiere ante un rechazo que no esta en la tabla. */
const GENERIC_REJECTION_SUGGESTION = 'Revisá observaciones y errores de ARCA antes de volver a emitir.';

/** @internal Exportado para los tests. */
export function formatArcaRejection(rejection: ArcaRejection): string {
  const text = `${rejection.what} ${rejection.todo}`;

  return rejection.guide ? `${text} Más info: ${rejection.guide}` : text;
}

/**
 * Las filas que coinciden por codigo o por mensaje, en el orden de la tabla. Cada patron se prueba contra cada mensaje,
 * no contra todos juntos.
 *
 * @internal Exportado para los tests.
 */
export function findArcaRejections(
  codes: readonly number[],
  messages: readonly string[],
  table: readonly ArcaRejection[],
): ArcaRejection[] {
  return table.filter(
    (rejection) =>
      rejection.codes.some((code) => codes.includes(code)) ||
      messages.some((message) => Boolean(rejection.pattern?.test(message))),
  );
}

/**
 * Las sugerencias de una respuesta de la llamada que emite, A, B, C y E, con la tabla de rechazos de su servicio. Con
 * CAE no sale ninguna fila que proponga emitir de nuevo (`retry`): en su lugar, que no lo repita. Un rechazo sin fila
 * pide revisar lo que dijo ARCA.
 */
export function suggestFromRejections(options: {
  /** Los codigos de errores y observaciones. Con CAE y un error, solo los de las observaciones. */
  readonly codes: readonly number[];
  /** Hay CAE (no es un rechazo). */
  readonly emitted: boolean;
  /** Hay CAE y ademas un error: las sugerencias del error pueden proponer emitir de nuevo. */
  readonly emittedWithError: boolean;
  readonly messages: readonly string[];
  readonly table: readonly ArcaRejection[];
}): string[] {
  const rejections = findArcaRejections(options.codes, options.messages, options.table);
  const shown = options.emitted ? rejections.filter(({ retry }) => !retry) : rejections;
  const suggestions = shown.map(formatArcaRejection);

  if (!options.emitted && suggestions.length === 0) {
    suggestions.push(GENERIC_REJECTION_SUGGESTION);
  }

  if (options.emittedWithError) {
    return [...suggestions, EMITTED_WITH_ERROR_SUGGESTION];
  }

  return shown.length < rejections.length ? [...suggestions, EMITTED_WITH_OBSERVATION_SUGGESTION] : suggestions;
}
