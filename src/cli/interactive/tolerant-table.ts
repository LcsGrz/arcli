import { isTolerableTableError } from '../../modules/export/export.tables';
import { isPromptCancellation } from '../prompt-cancellation';

import { waitForArca } from './arca-wait';

/**
 * Una tabla de WSFEX al preguntar. Si la consulta falla es como la tabla vacia (EXPO-13): la pregunta deja escribir el
 * codigo, que va sin validar contra la tabla, y la vista previa avisa (`unreadExportTableWarnings`); si no vale, ARCA lo
 * rechaza al emitir. Sigue con los mismos errores que la vista previa (`isTolerableTableError`): uno de token o de WSAA
 * corta aca, como cortaria despues, en vez de seguir preguntando. Ctrl+C mientras se consultaba vuelve al menu. La usan
 * las preguntas de la actividad, la moneda, el idioma, el incoterm y la unidad de los items.
 */
export function tolerantTableLoader<T>(
  message: string,
  query: () => Promise<readonly T[]>,
): () => Promise<readonly T[]> {
  return async () => {
    try {
      return await waitForArca(message, query);
    } catch (error) {
      if (isPromptCancellation(error) || !isTolerableTableError(error)) {
        throw error;
      }

      return [];
    }
  };
}
