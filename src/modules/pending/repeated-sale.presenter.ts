import type { BatchRows } from '../../lib/text/batch-place';
import { upperFirst } from '../../lib/text/title-case';
import { attentionPanel } from '../../ui/components';
import { bold } from '../../ui/primitives';
import type { ArcliEnvironment } from '../config/config.schemas';
import {
  repeatedSaleLabel,
  repeatedSaleLine,
  repeatedSaleNotices,
  repeatedSalesTitle,
} from '../emission/repeated-sale.errors';

import { saleLine } from './pendings.presenter';
import type { RepeatedSale } from './repeated-sale';

/** Lo que se muestra arriba de "¿Es otra venta?": las que ya salieron, a quién y por cuánto. */
export function formatRepeatedSalesAsText(
  sales: readonly RepeatedSale[],
  {
    environment,
    isBatch,
    rows,
  }: { readonly environment: ArcliEnvironment; readonly isBatch: boolean; readonly rows?: BatchRows },
): string {
  const notices = [...new Set(sales.flatMap((sale) => repeatedSaleNotices(sale, environment)))];

  return attentionPanel(sales.length === 1 ? 'Ya está emitida' : 'Ya están emitidas', [
    isBatch
      ? `${repeatedSalesTitle(sales.length)}. No se mandó ninguno.`
      : 'Hay una venta igual, que había quedado sin confirmar y ya está emitida. Todavía no se mandó nada.',
    ...sales.flatMap((sale) => [
      '',
      bold(upperFirst(isBatch ? repeatedSaleLine(sale, rows) : repeatedSaleLabel(sale))),
      `  ${saleLine(sale.pending)}`,
    ]),
    ...notices.flatMap((notice) => ['', notice]),
  ]);
}

/** La pregunta y sus dos respuestas; "No" es la marcada. En un lote, "Sí" manda todos y "No" ninguno. */
export const repeatedSalesQuestion = (count: number) =>
  count === 1
    ? { message: '¿Es otra venta?', no: 'No, ya está emitida', yes: 'Sí, emitir otra' }
    : { message: '¿Son otras ventas?', no: 'No, ya están emitidas', yes: 'Sí, emitir todas' };
