import { formatShellCommand } from '../../lib/shell/shell-argument';

import { voucherShortcutByArcaType } from './voucher-fetch-command';
import type { ImportableRow, NotImportedRow, readIssuedVouchers } from './voucher-import';
import { type ImportOutcome, repeatedCodes } from './voucher-import.plan';
import { formatVoucherNumber } from './voucher-number';
import type { VoucherNumber, VoucherRecord } from './voucher-record-store';
import { namedVoucherKind, voucherKindOfType } from './voucher-types';

/* Lo que se hizo, o se haría, con un archivo de emitidos: los números de la vista previa, del resultado y del `--json`. */

export interface ImportReport {
  readonly completados: number;
  /** Los que ya estaban con otro total u otra fecha: quedaron como estaban. */
  readonly distintos: readonly ImportableRow[];
  readonly iguales: number;
  /** Si entra alguna A o B nueva: el Libro IVA va a pedir su detalle. */
  readonly libroIva: boolean;
  readonly noImportados: readonly NotImportedRow[];
  readonly nuevos: number;
  /** El que abarcan los nuevos, los que se completan y los iguales, los dos días incluidos. */
  readonly periodo?: { readonly desde: string; readonly hasta: string };
}

type Rows = ReturnType<typeof readIssuedVouchers>;

export const importableRows = (rows: Rows): ImportableRow[] => rows.filter((row) => row.kind === 'comprobante');

/** Los códigos que el archivo repite en varios números, contando los que no se importan por otra cosa. */
export const repeatedIn = (rows: Rows): ReadonlySet<string> =>
  repeatedCodes(
    rows.flatMap((row): Array<NonNullable<NotImportedRow['voucher']>> =>
      row.kind === 'comprobante' ? [row.record] : row.voucher ? [row.voucher] : [],
    ),
  );

/** Los CAE que se pudieron leer, también los de los que no se importan. */
export const caesOf = (rows: Rows): string[] =>
  rows.flatMap((row) => (row.kind === 'comprobante' ? row.record.cae : (row.voucher?.cae ?? [])));

/** `outcomes`, uno por cada importable y en su orden. */
export function importReport(rows: Rows, outcomes: readonly ImportOutcome[]): ImportReport {
  const importable = importableRows(rows);
  const results = importable.map((row, index) => ({ outcome: outcomes[index], row }));
  const count = (kind: ImportOutcome['kind']) => outcomes.filter((outcome) => outcome.kind === kind).length;
  const rejected = results.flatMap(({ outcome, row }): NotImportedRow[] =>
    outcome?.kind === 'no-importable'
      ? [{ kind: 'no-importable', linea: row.linea, motivo: outcome.motivo, voucher: row.record }]
      : [],
  );
  const dates = results
    .flatMap(({ outcome, row }) => (outcome?.kind === 'no-importable' ? [] : [row.record.fecha]))
    .toSorted();
  const [desde] = dates;
  const hasta = dates.at(-1);

  return {
    completados: count('completado'),
    distintos: results.flatMap(({ outcome, row }) => (outcome && 'differs' in outcome && outcome.differs ? [row] : [])),
    iguales: count('igual'),
    libroIva: results.some(
      ({ outcome, row }) =>
        outcome?.kind === 'nuevo' && ['a', 'b'].includes(voucherKindOfType(row.record.tipo)?.letter ?? ''),
    ),
    noImportados: [...rows.filter((row) => row.kind === 'no-importable'), ...rejected].toSorted(
      (a, b) => a.linea - b.linea,
    ),
    nuevos: count('nuevo'),
    ...(desde === undefined || hasta === undefined ? {} : { periodo: { desde, hasta } }),
  };
}

/** `Factura C 00003-00000012`. */
export const importedVoucherLabel = ({ numero, puntoVenta, tipo }: VoucherNumber): string =>
  `${namedVoucherKind(tipo).displayName} ${formatVoucherNumber(puntoVenta, numero)}`;

/**
 * El comando que lo trae de ARCA: con `--arca`, porque lo guardado de ese número puede estar completo. `commandEnvironment`
 * va solo si no es el de la config. Un tipo que ARCLI no conoce no se consulta: `undefined`.
 */
export function fetchVoucherCommand(
  { numero, puntoVenta, tipo }: VoucherNumber,
  commandEnvironment?: 'produccion',
): string | undefined {
  const shortcut = voucherShortcutByArcaType(tipo);

  return (
    shortcut &&
    `arcli consultar ${shortcut} ${numero} --pv ${puntoVenta} --arca${commandEnvironment ? ` --${commandEnvironment}` : ''}`
  );
}

/** El comando para una fila que no se importa. Un CAEA no se consulta con `arcli consultar`. */
export const notImportedCommand = (
  { motivo, voucher }: NotImportedRow,
  commandEnvironment?: 'produccion',
): string | undefined =>
  voucher && motivo !== 'codigo-repetido' ? fetchVoucherCommand(voucher, commandEnvironment) : undefined;

/** El comando que importa ese archivo, para el comando equivalente del asistente. */
export const importVouchersCommand = (
  file: string,
  commandEnvironment: 'produccion' | undefined,
  platform: NodeJS.Platform,
): string =>
  formatShellCommand(
    ['arcli', 'comprobantes', 'importar', file, ...(commandEnvironment ? [`--${commandEnvironment}`] : [])],
    platform,
  );

/** El `--json` de `comprobantes importar`. `avisos`, los que también van en texto. */
export function serializeImport(
  { completados, iguales, noImportados, nuevos, periodo }: ImportReport,
  {
    avisos,
    commandEnvironment,
    importado,
  }: { readonly avisos: readonly string[]; readonly commandEnvironment?: 'produccion'; readonly importado: boolean },
) {
  return {
    importado,
    periodo: periodo ?? null,
    nuevos,
    completados,
    iguales,
    noImportados: noImportados.map((row) => ({
      linea: row.linea,
      comprobante: row.voucher ? importedVoucherLabel(row.voucher) : null,
      motivo: row.motivo,
      comando: notImportedCommand(row, commandEnvironment) ?? null,
    })),
    avisos: [...avisos],
  };
}

export const recordsOf = (rows: readonly ImportableRow[]): VoucherRecord[] => rows.map(({ record }) => record);
