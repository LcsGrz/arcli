import { isTolerableTableError } from '../../modules/export/export.tables';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { isPromptCancellation } from '../prompt-cancellation';

import { waitForArca } from './arca-wait';

/**
 * El aviso amarillo de una tabla de WSFEX que no se pudo consultar al preguntar: una consulta de apoyo que fallo y se
 * sigue a mano (design system, "Un tipo, un componente"). `table`, como se lee despues de "la tabla de": `monedas`.
 */
export function tableFailedNotice(table: string): string {
  return noticePanel(`No se pudo consultar la tabla de ${table} de WSFEX: escribí el código.`, 'warning');
}

/**
 * Una tabla de WSFEX al preguntar. Si la consulta falla, el aviso amarillo (`tableFailedNotice`) y despues como la tabla
 * vacia (EXPO-13): la pregunta deja escribir el
 * codigo, que va sin validar contra la tabla, y la vista previa avisa (`unreadExportTableWarnings`); si no vale, ARCA lo
 * rechaza al emitir. Sigue con los mismos errores que la vista previa (`isTolerableTableError`): uno de token o de WSAA
 * corta aca, como cortaria despues, en vez de seguir preguntando. Ctrl+C mientras se consultaba vuelve al menu. La usan
 * las preguntas de la actividad, la moneda, el idioma, el incoterm y la unidad de los items.
 */
export function tolerantTableLoader<T>(
  table: string,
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

      writeTerminalOutput(tableFailedNotice(table));

      return [];
    }
  };
}
