import { beforeEach, expect, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import { EXPORT_VOUCHER_KINDS, isExportNote } from '../../../modules/catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import { exportRow, type Row, wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { type ArcaLedger, LAST_NUMBER } from '../../../testing/arca-ledger';
import type { PendingRow } from '../../../testing/pending-database';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import { arca, queue, rowOf, rows, type Run, run } from './pendientes.fixture';
import {
  CLIENT_CUIT,
  errorOf,
  FE,
  keepAssociated,
  keepExportInvoice,
  NCE,
  useUnsentCommands,
} from './pending-unsent.fixture';

/**
 * Lo común de los tests de repetir una venta que quedó sin confirmar: el programa entero contra el ARCA falso, que numera
 * como el de verdad (`ArcaLedger`). Lo que importa es `authorizedNumbers`: lo que autorizó ARCA, mirado del lado de ARCA.
 *
 * El archivo de tests reemplaza `interactive/list-select` y `spinner` con `vi.mock`.
 */

/** El número que le toca a la primera de cada tipo y punto de venta. */
export const NEXT = LAST_NUMBER + 1;
export const OTHER_SALE = '¿Es otra venta?';
export const ALREADY_ISSUED = 'No, ya está emitida';
export const ISSUE_ANOTHER = 'Sí, emitir otra';

const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
const QUERIES = ['FECompConsultar', 'FEXGetCMP'];

let ledger: ArcaLedger;

export const arcaLedger = () => ledger;
export const authorizedNumbers = () => ledger.authorizations.map(({ number }) => number);
/** El CAE que ARCA le dio a la `position` (desde 0) de las que autorizó. */
export const caeOf = (position = 0) => ledger.authorizations[position]?.cae ?? '';
const emissions = () => EMISSIONS.reduce((total, operation) => total + arca().count(operation), 0);

interface Family {
  readonly args: readonly string[];
  /** Deja en ARCA el comprobante que ajusta, si es una nota. Otro número, en la E, va con otra actividad. */
  readonly keepAssociated: (number?: number) => void;
  readonly name: string;
}

/** Todos los comprobantes que se emiten: uno nuevo entra solo. */
export const FAMILIES: readonly Family[] = [
  ...Object.values(VOUCHER_KIND_MAP).map((kind) => ({
    args: argsForKind(kind, Number(CLIENT_CUIT)),
    keepAssociated: (number?: number) => keepAssociated(kind.isElectronicCredit, kind.letter, number),
    name: kind.shortcut,
  })),
  ...EXPORT_VOUCHER_KINDS.map((kind) => ({
    args: [kind.shortcut, ...(isExportNote(kind) ? NCE : FE).slice(1)],
    keepAssociated: (number?: number) => keepExportInvoice(number, number === undefined ? undefined : 620_100),
    name: kind.shortcut,
  })),
];

/** Lo corre un script. */
export const emit = (args: readonly string[]): Promise<Run> => run(...args, '--emitir', '--json');

export interface CutOptions {
  /** Si ARCA la recibió: la autoriza y se pierde la respuesta. Por defecto, sí. */
  readonly arrives?: boolean;
  /** ARCA no contesta ninguna consulta, tampoco las de antes de mandar: ni la de otra que quedó sin confirmar. */
  readonly blind?: boolean;
}

/** La conexión se corta al mandarla y ARCA tampoco contesta por su número: queda sin confirmar. Después, ARCA anda. */
export async function cutSale(
  args: readonly string[],
  { arrives = true, blind = false }: CutOptions = {},
): Promise<PendingRow> {
  const [sent, authorized] = [emissions(), ledger.authorizations.length];

  arca().respond((operation) =>
    EMISSIONS.includes(operation)
      ? { corta: (voucher) => (arrives ? voucher : undefined) }
      : QUERIES.includes(operation) && (blind || emissions() > sent)
        ? { corta: () => undefined }
        : undefined,
  );

  const { codigo, detalles, error } = errorOf(await emit(args));

  arca().respond(() => undefined);
  // La que se corte después es más nueva: la cola las da por antigüedad.
  vi.setSystemTime(Date.now() + 1000);
  expect(codigo, error).toBe('EMISSION_UNCERTAIN');
  expect(ledger.authorizations.length - authorized, 'lo que autorizó ARCA de la cortada').toBe(arrives ? 1 : 0);

  const pending = rowOf(String(detalles?.pendiente));

  expect(pending).toMatchObject({ cae: null, estado: 'sin-confirmar' });

  return pending;
}

/** Otro programa tiene en el número de `pending` la misma venta con esos cambios. */
export function takeNumber({ punto_venta: pointOfSale, solicitud, tipo_arca: type }: PendingRow, changes: Row): void {
  const request = solicitud!;

  if ('CbteTipo' in request) {
    ledger.keep(
      'wsfe',
      { number: request.CbteDesde, pointOfSale, type },
      {
        ...wsfeRow(request as VoucherRequest),
        CodAutorizacion: '76000000000001',
        ...changes,
      },
    );
  } else {
    ledger.keep(
      'wsfex',
      { number: request.Cbte_nro, pointOfSale, type },
      {
        ...exportRow(request as ExportVoucherPayload),
        Cae: '76000000000001',
        ...changes,
      },
    );
  }
}

/** El pendiente como lo ve otro ARCLI, para registrarle un hecho. */
export const stored = async ({ id }: PendingRow): Promise<StoredPending> => (await queue().find(id))!;

/** Lo que queda en la cola de cada una, en orden: `estado`, o `estado (motivo)`, y el número. */
export const states = () =>
  rows().map(({ estado, motivo, numero }) => `${motivo ? `${estado} (${motivo})` : estado} ${numero ?? '-'}`);

/** Un script que frena porque la venta de `pending` ya salió: dice cuál es, con su CAE, y cómo seguir si es otra. */
export function expectStopped(result: Run, pending: PendingRow, cae = caeOf()): void {
  expect(result, result.stderr).toMatchObject({ code: 1, stdout: '' });

  const { codigo, detalles, sugerencia } = errorOf(result);

  expect(codigo).toBe('EMISSION_UNCERTAIN');
  expect(detalles).toEqual({
    cae,
    causa: expect.stringMatching(/\S/) as string,
    entorno: 'testing',
    ...(pending.id_solicitud === null ? {} : { idSolicitud: pending.id_solicitud }),
    numero: pending.numero,
    pendiente: pending.id,
    puntoVenta: pending.punto_venta,
    tipoArca: pending.tipo_arca,
  });
  expect(sugerencia).toMatch(/ya está emitid[ao]/i);
  expect(sugerencia).toMatch(/otra venta.*(repet|volv)/i);
}

/** Registra los hooks: lo de los pendientes y la numeración de ARCA. */
export function useRepeatedSales(): void {
  useUnsentCommands();

  beforeEach(() => {
    ledger = arca().useLedger();
  });
}
