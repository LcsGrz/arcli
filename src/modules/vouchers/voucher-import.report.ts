import { formatShellCommand } from '../../lib/shell/shell-argument';
import { arcaVoucherName, namedVoucherKind, voucherKindOfType } from '../catalog/voucher-types';

import { voucherCommandType, voucherShortcutByArcaType } from './voucher-fetch-command';
import { fileAmountsAddUp } from './voucher-import.amounts';
import type { ImportableRow, ImportedFileKind, ImportedRow, NotImportedRow } from './voucher-import.csv';
import { type ForeignVoucher, type ImportCandidate, type ImportOutcome, repeatedCodes } from './voucher-import.plan';
import { formatVoucherNumber } from './voucher-number';
import type { VoucherNumber, VoucherRecord } from './voucher-record-store';

/* Lo que se hizo, o se haría, con un archivo de emitidos o de recibidos: los números de la vista previa, del resultado y del `--json`. */

export interface ImportReport<R extends ForeignVoucher = ForeignVoucher> {
  readonly completados: number;
  /** Los que ya estaban con otro total u otra fecha: quedaron como estaban. */
  readonly distintos: ReadonlyArray<ImportableRow<R>>;
  readonly iguales: number;
  /** Si entra alguna A o B nueva con importes que no cierran: el Libro IVA va a pedir su detalle. */
  readonly libroIva: boolean;
  readonly noImportados: readonly NotImportedRow[];
  readonly nuevos: number;
  /** El que abarcan los nuevos, los que se completan y los iguales, los dos días incluidos. */
  readonly periodo?: { readonly desde: string; readonly hasta: string };
}

type Rows<R = VoucherRecord> = ReadonlyArray<ImportedRow<R>>;

export const recordsOf = <R>(rows: Rows<R>): R[] =>
  rows.flatMap((row) => (row.kind === 'comprobante' ? [row.record] : []));

/** Lo que se compara con lo guardado: los importables y los de moneda extranjera, que pueden estar de antes. */
function candidateOf<R>(row: ImportedRow<R>): ForeignVoucher | R | undefined {
  if (row.kind === 'comprobante') {
    return row.record;
  }

  return row.motivo === 'moneda-extranjera' ? row.voucher : undefined;
}

export const importCandidates = (rows: Rows): ImportCandidate[] => rows.flatMap((row) => candidateOf(row) ?? []);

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

/** `outcomes`, uno por cada `importCandidates` y en su orden. */
export function importReport<R extends ForeignVoucher>(
  rows: Rows<R>,
  outcomes: readonly ImportOutcome[],
): ImportReport<R> {
  const results = rows
    .flatMap((row) => {
      const candidate = candidateOf(row);

      return candidate ? [{ candidate, row }] : [];
    })
    .map((result, index) => ({ ...result, outcome: outcomes[index] }));
  const count = (kind: ImportOutcome['kind']) => outcomes.filter((outcome) => outcome.kind === kind).length;
  const rejected = results.flatMap(({ candidate, outcome, row }): NotImportedRow[] =>
    outcome?.kind === 'no-importable'
      ? [{ kind: 'no-importable', linea: row.linea, motivo: outcome.motivo, voucher: candidate }]
      : [],
  );
  const dates = results
    .flatMap(({ candidate, outcome }) => (outcome?.kind === 'no-importable' ? [] : [candidate.fecha]))
    .toSorted();
  const [desde] = dates;
  const hasta = dates.at(-1);

  return {
    completados: count('completado'),
    distintos: results.flatMap(({ outcome, row }) =>
      row.kind === 'comprobante' && outcome && 'differs' in outcome && outcome.differs ? [row] : [],
    ),
    iguales: count('igual'),
    libroIva: results.some(
      ({ candidate, outcome }) =>
        outcome?.kind === 'nuevo' &&
        ['a', 'b'].includes(voucherKindOfType(candidate.tipo)?.letter ?? '') &&
        !fileAmountsAddUp(candidate),
    ),
    noImportados: [
      ...rows.filter((row): row is NotImportedRow => row.kind === 'no-importable' && !candidateOf(row)),
      ...rejected,
    ].toSorted((a, b) => a.linea - b.linea),
    nuevos: count('nuevo'),
    ...(desde === undefined || hasta === undefined ? {} : { periodo: { desde, hasta } }),
  };
}

/** `Factura C 00003-00000012`. Los recibidos, con cualquier nombre de la tabla de ARCA. */
export const importedVoucherLabel = ({ numero, puntoVenta, tipo }: VoucherNumber, archivo: ImportedFileKind): string =>
  `${archivo === 'recibidos' ? arcaVoucherName(tipo) : namedVoucherKind(tipo).displayName} ${formatVoucherNumber(puntoVenta, numero)}`;

/**
 * El comando que lo trae de ARCA: con `--arca`, porque lo guardado de ese número puede estar completo. `commandEnvironment`
 * va solo si no es el de la config. Un tipo que ARCLI no conoce no se consulta: `undefined`.
 */
export function fetchVoucherCommand(
  { numero, puntoVenta, tipo }: VoucherNumber,
  commandEnvironment?: 'produccion',
): string | undefined {
  return (
    voucherShortcutByArcaType(tipo) &&
    `arcli consultar ${voucherCommandType(tipo)} ${numero} --pv ${puntoVenta} --arca${commandEnvironment ? ` --${commandEnvironment}` : ''}`
  );
}

/** El comando para una fila que no se importa. Un CAEA o uno recibido no se consultan con `arcli consultar`. */
export const notImportedCommand = (
  { motivo, voucher }: NotImportedRow,
  archivo: ImportedFileKind,
  commandEnvironment?: 'produccion',
): string | undefined =>
  voucher && archivo === 'emitidos' && motivo !== 'codigo-repetido'
    ? fetchVoucherCommand(voucher, commandEnvironment)
    : undefined;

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
    archivo,
    avisos,
    commandEnvironment,
    importado,
  }: {
    readonly archivo: ImportedFileKind;
    readonly avisos: readonly string[];
    readonly commandEnvironment?: 'produccion';
    readonly importado: boolean;
  },
) {
  return {
    archivo,
    importado,
    periodo: periodo ?? null,
    nuevos,
    completados,
    iguales,
    noImportados: noImportados.map((row) => ({
      linea: row.linea,
      comprobante: row.voucher ? importedVoucherLabel(row.voucher, archivo) : null,
      motivo: row.motivo,
      comando: notImportedCommand(row, archivo, commandEnvironment) ?? null,
    })),
    avisos: [...avisos],
  };
}
