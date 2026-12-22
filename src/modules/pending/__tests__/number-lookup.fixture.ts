import type { VoucherRequest } from '../../billing/voucher-request';
import type { ExportGateway } from '../../export/export.gateway';
import type { ExportVoucherPayload } from '../../export/export.types';
import type { VoucherHistoryGateway } from '../../vouchers/voucher-history';

import { exportRow, readExport, readWsfe, type Row, wsfeRow } from './voucher-match.fixtures';

/*
 * Lo que contesta ARCA (falso) cuando se consulta el número de una emisión que se cortó, leído con los gateways de
 * verdad. Lo usan los tests del núcleo y los de los comandos.
 */

/**
 * Lo que contesta ARCA cuando se consulta el número después de un corte. `propio`, `otro` y `dudoso` son lo que tiene en
 * ese número: lo mismo que se mandó, otro total u otra fecha. `ilegible` está, pero no se puede leer. `corte` falla y
 * `cuelga` no contesta nunca.
 */
export type Look = 'corte' | 'cuelga' | 'dudoso' | 'ilegible' | 'libre' | 'otro' | 'propio' | 'sin CAE' | Row;

/** Dónde se consultó. */
export interface LookedVoucher {
  readonly arcaType: number;
  readonly number: number;
  readonly pointOfSale: number;
}

export interface LookOptions {
  /** Lo que contesta cada consulta, en orden; la última se repite. */
  readonly looks?: readonly Look[];
  /** ARCA recibió la consulta y todavía no contestó. */
  readonly onLook?: (voucher: LookedVoucher) => Promise<void> | void;
}

/** ARCA tiene algo en el número que se cortó: el próximo es el que sigue. */
export const isTaken = (looks: readonly Look[] = []) =>
  looks.some((look) => !['corte', 'cuelga', 'libre'].includes(String(look)));

/** Contesta las consultas del número; `read` lee, con el gateway de verdad, la fila de ARCA con esos cambios. */
function lookUp<T>(
  { looks = [], onLook }: LookOptions,
  changes: Readonly<Record<'dudoso' | 'ilegible' | 'otro' | 'propio' | 'sin CAE', Row>>,
  read: (changed: Row) => Promise<T>,
) {
  let position = 0;

  return async (voucher: LookedVoucher): Promise<T | undefined> => {
    const look = looks[Math.min(position, looks.length - 1)];

    position += 1;
    await onLook?.(voucher);

    if (look === undefined || look === 'corte') {
      throw new Error('connect ECONNREFUSED');
    }

    if (look === 'cuelga') {
      return new Promise<never>(() => undefined);
    }

    return look === 'libre' ? undefined : read(typeof look === 'string' ? changes[look] : look);
  };
}

/** El `getVoucher` de A, B y C después de mandar `sent`. `issued`, el CAE y su vencimiento, con los nombres de ARCA. */
export function wsfeLookup(
  options: LookOptions,
  sent: () => VoucherRequest,
  issued: (number: number) => Row,
): VoucherHistoryGateway['getVoucher'] {
  const look = lookUp(
    options,
    {
      dudoso: { CbteFch: '20261117' },
      ilegible: { CbteFch: 'x' },
      otro: { ImpTotal: 99_999 },
      propio: {},
      'sin CAE': { CodAutorizacion: '' },
    },
    (changed) => readWsfe(sent(), { ...wsfeRow(sent()), ...issued(sent().CbteDesde), ...changed }),
  );

  return (number, pointOfSale, arcaType) => look({ arcaType, number, pointOfSale });
}

/** Lo mismo, para la E. */
export function exportLookup(
  options: LookOptions,
  sent: () => ExportVoucherPayload,
  issued: (number: number) => Row,
): ExportGateway['getVoucher'] {
  const look = lookUp(
    options,
    {
      dudoso: { Fecha_cbte: '20261117' },
      ilegible: { Moneda_Id: '' },
      otro: { Imp_total: 99_999 },
      propio: {},
      'sin CAE': { Cae: '' },
    },
    (changed) => readExport(sent(), { ...exportRow(sent()), ...issued(sent().Cbte_nro), ...changed }),
  );

  return async (query) => (await look(query)) ?? null;
}
