import { DEFAULT_PDF_DESCRIPTION } from '../../modules/billing/pdf-description';

/** La aclaracion de una pregunta de texto opcional (`hint`): Enter la deja vacia. */
export const SKIP_HINT = '(Enter para omitirlo)';

/** La primera fila de una lista opcional donde tambien se escribe (`chooseOrTypeStep`), si no dice otra: la deja vacia. */
export const SKIP_ROW = 'Omitir';

/** La aclaración de la descripción del PDF que arranca escrita: borrarla deja la de siempre. */
export const PDF_DESCRIPTION_HINT = `(vacío, "${DEFAULT_PDF_DESCRIPTION}")`;

/** La respuesta de una pregunta con `tab` al apretar Tab: no se puede escribir, así que no se confunde con un dato. */
export const TAB_ANSWER = '\t';
