import { POINT_OF_SALE_GUIDE_URL, TROUBLESHOOTING_URL } from '../../lib/links';

import { EMITTED_WITH_ERROR_SUGGESTION, EMITTED_WITH_OBSERVATION_SUGGESTION } from './emission-response';

/**
 * Rechazos y observaciones de WSFE que arcli no puede anticipar, con que paso y que hacer. Los que arcli valida antes
 * de enviar (ventana de fechas, IVA por letra, opcionales FCE...) estan igual: si ARCA los devuelve, el texto ayuda.
 * Cada codigo tiene su fila en la tabla "Rechazos de ARCA por codigo" de docs/troubleshooting.md (un test lo verifica).
 * Los que ARCA no informa con codigo se reconocen por el mensaje.
 */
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

/** El importe excede el tope de la categoria de Monotributo: la misma observacion en WSFE y en WSFEX, con otro codigo. */
export const MONOTRIBUTO_CATEGORY_LIMIT: Omit<ArcaRejection, 'codes'> = {
  guide: `${TROUBLESHOOTING_URL}#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo`,
  todo: 'No es un rechazo: el comprobante está emitido. Tenelo en cuenta para la próxima recategorización; los topes de cada categoría están en `arcli monotributo`.',
  what: 'ARCA avisa que el importe del comprobante excede el límite de tu categoría de Monotributo.',
};

/** Lo mismo, con el tope de la categoria maxima. */
export const MONOTRIBUTO_MAX_CATEGORY_LIMIT: Omit<ArcaRejection, 'codes'> = {
  guide: `${TROUBLESHOOTING_URL}#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo`,
  todo: 'No es un rechazo: el comprobante está emitido. ARCA avisa que quedarías excluido del Monotributo y que tendrías que darte de alta en el régimen general: consultalo con tu contador. Los topes están en `arcli monotributo`.',
  what: 'ARCA avisa que el importe del comprobante excede el límite de la categoría máxima del Monotributo.',
};

/** Lo que se sugiere ante un rechazo que no esta en la tabla. */
const GENERIC_REJECTION_SUGGESTION = 'Revisá observaciones y errores de ARCA antes de volver a emitir.';

/** La tabla de WSFE. */
export const ARCA_REJECTIONS: readonly ArcaRejection[] = [
  {
    codes: [10005, 11002],
    guide: POINT_OF_SALE_GUIDE_URL,
    pattern: /punto de venta.*tipo RECE/i,
    todo: 'Revisá los habilitados con `arcli parametros puntos-venta` o creá uno para web service.',
    what: 'El punto de venta no está habilitado para web service (los de "Factura en línea" no sirven).',
  },
  {
    // WSFEv1 v4.7, p. 42: el numero tiene que ser el siguiente y la fecha estar en el rango (N±5 en productos, N±10
    // en servicios, de N-5 a N+1 en FCE) y no ser anterior a la del ultimo emitido de ese tipo y punto de venta.
    codes: [10016],
    guide: `${TROUBLESHOOTING_URL}#rechazos-de-arca-por-código`,
    todo: 'Revisá `--fecha`: tiene que estar cerca de hoy (hasta 5 días en productos y FCE, 10 en servicios) y no ser anterior a la del último emitido; miralo con `arcli ultimos`. Si emitís varios del mismo tipo y punto de venta, hacelo de a uno.',
    what: 'ARCA no aceptó el número o la fecha: no es el próximo a autorizar (otro comprobante se emitió en el medio), la fecha está fuera del rango que acepta o es anterior a la del último emitido.',
  },
  {
    // WSFEv1 v4.7, p. 61: en productos y FCE, una fecha futura tiene que ser del mes en curso.
    codes: [10152],
    guide: `${TROUBLESHOOTING_URL}#fecha-del-comprobante-fuera-de-rango`,
    todo: 'Revisá `--fecha`: en productos y FCE una fecha futura tiene que ser de este mes.',
    what: 'La fecha del comprobante es futura y cae en otro mes.',
  },
  {
    codes: [10243],
    guide: `${TROUBLESHOOTING_URL}#el-comprobante-no-admite-el-iva-receptor`,
    retry: true,
    todo: 'Usá un IVA receptor válido para la letra (con `--ir`) o consultá el del receptor con `arcli padron <cuit>`.',
    what: 'El IVA receptor no es válido para la letra del comprobante.',
  },
  {
    codes: [10174],
    guide: `${TROUBLESHOOTING_URL}#rechazos-de-arca-por-código`,
    retry: true,
    todo: 'Usá un CBU propio (`--cbu`, `--cuenta` o la clave `cuenta` de la config) que esté registrado en ARCA.',
    what: 'El CBU no está registrado a nombre del emisor.',
  },
  {
    codes: [10154],
    guide: `${TROUBLESHOOTING_URL}#arca-rechaza-la-nota-fce-de-anulación`,
    pattern: /NO rechazado por el Comprador/i,
    retry: true,
    todo: 'Pedile al comprador que lo rechace en el Registro de Facturas de Crédito Electrónica y volvé a emitir; si es sobre una factura y no es una anulación, emitila sin `--anulacion`.',
    what: 'Una nota FCE de anulación necesita que el comprador haya rechazado antes el comprobante asociado, y no lo rechazó.',
  },
  {
    codes: [10119],
    guide: `${TROUBLESHOOTING_URL}#rechazos-de-arca-por-código`,
    todo: 'Revisá `--cotizacion-moneda` contra la oficial (`arcli parametros cotizacion <moneda>`).',
    what: 'La cotización está fuera del rango que acepta ARCA: entre el 2 % y el 500 % de la oficial.',
  },
  {
    codes: [10038],
    guide: `${TROUBLESHOOTING_URL}#rechazos-de-arca-por-código`,
    retry: true,
    todo: 'Volvé a emitir con `--misma-moneda`: ARCLI consulta la oficial en ese momento.',
    what: 'Con `--misma-moneda` ARCA exige la cotización oficial exacta y la que se envió ya no coincide.',
  },
  {
    codes: [10017],
    guide: `${TROUBLESHOOTING_URL}#observaciones-de-padrón`,
    todo: 'Consultá el receptor con `arcli padron <cuit>`: si no está activo, revisá si le corresponde una factura A. Si el comprobante salió aprobado, no es un rechazo.',
    what: 'El CUIT del receptor no figura activo en el padrón de ARCA, y en A y M ARCA lo pide.',
  },
  {
    codes: [10217],
    guide: `${TROUBLESHOOTING_URL}#observaciones-de-padrón`,
    todo: 'No es un rechazo: el comprobante está emitido. Si el receptor no es monotributista, revisalo con `arcli padron <cuit>`; en testing la observación sale también con otros CUITs.',
    what: 'ARCA ve al receptor como monotributista: el crédito fiscal de la factura A solo lo puede computar por el "Procedimiento permanente de transición al Régimen General".',
  },
  // MONO-6: observaciones de WSFEv1 v4.7 (10236 con CAE, 817 con CAEA). Por la redaccion, compara el importe del
  // comprobante con el tope de la categoria, no lo facturado en el año.
  { ...MONOTRIBUTO_CATEGORY_LIMIT, codes: [10236, 817] },
  // MONO-6: 10235 con CAE, 816 con CAEA.
  { ...MONOTRIBUTO_MAX_CATEGORY_LIMIT, codes: [10235, 816] },
  {
    codes: [10069],
    guide: `${TROUBLESHOOTING_URL}#el-receptor-coincide-con-el-emisor`,
    pattern: /DocNro no puede ser igual al del emisor/i,
    retry: true,
    todo: 'Usá otro CUIT como receptor.',
    what: 'El receptor es el mismo CUIT que emite.',
  },
  {
    codes: [],
    pattern: /transacci[oó]n activa|error interno de base de datos/i,
    retry: true,
    todo: 'Verificá con `arcli ultimos` que no se haya emitido antes de reintentar.',
    what: 'ARCA devolvió un error transitorio.',
  },
  {
    // 10015 tambien se usa para otras validaciones del documento: se reconoce por el mensaje.
    codes: [],
    guide: `${TROUBLESHOOTING_URL}#el-receptor-no-está-en-los-padrones-de-arca`,
    pattern: /no se encuentra registrado en los padrones/i,
    retry: true,
    todo: 'Revisá el documento del receptor (`--cuit`, `--cuil` o `--dni`). En testing muchos CUITs no están en el padrón de facturación, aunque `arcli padron` los encuentre: usá uno de prueba o emití a consumidor final.',
    what: 'ARCA no encuentra el documento del receptor en sus padrones.',
  },
  {
    codes: [],
    pattern: /cuit receptora.*no existe/i,
    retry: true,
    todo: 'Revisá el CUIT del receptor o, en testing, emití con uno válido del padrón de prueba.',
    what: 'ARCA no encuentra el CUIT del receptor.',
  },
  {
    codes: [],
    pattern: /objeto IVA es obligatorio/i,
    retry: true,
    todo: 'Revisá el IVA receptor y el cálculo de IVA del comprobante antes de reintentar.',
    what: 'ARCA pide el detalle de IVA.',
  },
];

/** @internal Exportado para los tests. */
export function formatArcaRejection(rejection: ArcaRejection): string {
  const text = `${rejection.what} ${rejection.todo}`;

  return rejection.guide ? `${text} Más info: ${rejection.guide}` : text;
}

/**
 * Las filas que coinciden por codigo o por mensaje, en el orden de la tabla. Cada patron se prueba contra cada mensaje,
 * no contra todos juntos. Por defecto, la tabla de WSFE; la E pasa la suya (`export.rejections.ts`).
 *
 * @internal Exportado para los tests.
 */
export function findArcaRejections(
  codes: readonly number[],
  messages: string | readonly string[],
  table: readonly ArcaRejection[] = ARCA_REJECTIONS,
): ArcaRejection[] {
  const texts = typeof messages === 'string' ? [messages] : messages;

  return table.filter(
    (rejection) =>
      rejection.codes.some((code) => codes.includes(code)) ||
      texts.some((text) => Boolean(rejection.pattern?.test(text))),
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
