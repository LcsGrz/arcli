import { joinWithAnd } from '../lib/text/join-with-and';
import { type BillingExecutionResult, commandTypeOf } from '../modules/billing/billing.types.internal';
import type { ExportExecutionResult } from '../modules/export/export.types';
import type { PdfOutcome } from '../modules/pdf/pdf.types';
import { fetchRangeCommand } from '../modules/vouchers/voucher-fetch-command';

/** Lo que alcanza para nombrar un comprobante con CAE y volver a encontrarlo. */
interface EmittedVoucher {
  readonly environment: 'produccion' | 'testing';
  /** El nombre del tipo, como "Factura C" o "Nota de crédito A": lo que se lee. El atajo va en el comando. */
  readonly name: string;
  readonly number: number;
  readonly pointOfSale: number;
  /** El atajo o, si no alcanza para decir cuál es, el código. */
  readonly shortcut: string;
}

/** A, B, C, FCE y recibos: los de `results` que tienen CAE. Una vista previa o un rechazo no se emitieron. */
export function listEmittedVouchers(results: readonly BillingExecutionResult[]): EmittedVoucher[] {
  return results.flatMap(({ commandType, dryRun, environment, payload, response, voucherKind, voucherNumber }) =>
    !dryRun && response.cae && voucherNumber !== undefined
      ? [
          {
            environment,
            name: voucherKind.displayName,
            number: voucherNumber,
            pointOfSale: payload.PtoVta,
            shortcut: commandTypeOf({ commandType, voucherKind }),
          },
        ]
      : [],
  );
}

const emittedInThisRun: EmittedVoucher[] = [];
/** Emitidos con el PDF elegido que se quedaron sin el: fallo, o no se pudo preguntar. */
const withoutPdf: EmittedVoucher[] = [];
/** Cuantos de los primeros ya nombro un aviso en stderr. */
let announced = 0;

/** Lo emitido hasta aca ya se dijo en stderr (`writePartialResultsFailure`). */
export function markEmissionsAnnounced(): void {
  announced = emittedInThisRun.length;
}

/** El registro es del proceso: en los tests, y al cambiar de CUIT en el asistente. */
export function resetEmittedInThisRun(): void {
  emittedInThisRun.length = 0;
  withoutPdf.length = 0;
  announced = 0;
}

/**
 * Anota lo emitido apenas ARCA responde, antes de mostrarlo: si despues no se puede escribir la salida, el aviso lo
 * dice (`reportOutputFailure`). Devuelve el resultado, para no cortar la expresion que emite.
 */
export function recordEmission(result: BillingExecutionResult): BillingExecutionResult {
  emittedInThisRun.push(...listEmittedVouchers([result]));

  return result;
}

/** La E: su numero va en el payload, porque lo elige quien emite. */
export function recordExportEmission(result: ExportExecutionResult): ExportExecutionResult {
  emittedInThisRun.push(...listEmittedExport(result));

  return result;
}

function listEmittedExport(result: ExportExecutionResult): EmittedVoucher[] {
  const { dryRun, environment, payload, response, voucherKind } = result;

  return !dryRun && response.cae
    ? [
        {
          environment,
          name: voucherKind.displayName,
          number: payload.Cbte_nro,
          pointOfSale: payload.Punto_vta,
          shortcut: voucherKind.shortcut,
        },
      ]
    : [];
}

/** El PDF que se eligio al emitir no se genero: lo dice el aviso, para que se genere despues (`arcli pdf generar`). */
export function recordMissingPdf(result: BillingExecutionResult): void {
  withoutPdf.push(...listEmittedVouchers([result]));
}

export function recordMissingExportPdf(result: ExportExecutionResult): void {
  withoutPdf.push(...listEmittedExport(result));
}

/** Los PDF de `results` que fallaron. Va antes de mostrarlos: la salida puede ser lo que falla. */
export function recordFailedPdfs(results: readonly BillingExecutionResult[]): void {
  results.filter(hasFailedPdf).forEach(recordMissingPdf);
}

export function recordFailedExportPdf(result: ExportExecutionResult): void {
  if (hasFailedPdf(result)) {
    recordMissingExportPdf(result);
  }
}

function hasFailedPdf({ pdf }: { readonly pdf?: PdfOutcome }): boolean {
  return pdf !== undefined && 'error' in pdf;
}

/**
 * Una linea por tipo, entorno y punto de venta de lo emitido en esta corrida; vacia si no se emitio nada. Con
 * `no-avisado`, sin lo que ya se dijo en stderr: para otro aviso que va ahi mismo.
 */
export function describeEmittedInThisRun(scope: 'no-avisado' | 'todo' = 'todo'): string[] {
  return describeEmittedInThisRunAsNotices(scope).flatMap((notice) => notice.split('\n'));
}

/**
 * Lo mismo que `describeEmittedInThisRun`, un aviso por grupo para `attentionNoticesPanel`: lo emitido y, en la linea
 * de abajo, el comando para verificarlo; despues, los PDF que no se generaron.
 */
export function describeEmittedInThisRunAsNotices(scope: 'no-avisado' | 'todo' = 'todo'): string[] {
  return [
    ...describeEmittedVoucherNotices(scope === 'todo' ? emittedInThisRun : emittedInThisRun.slice(announced)),
    ...groupVouchers(withoutPdf).map((group) => `No se generó el PDF: ${formatGroupNumbers(group)}.`),
  ];
}

/**
 * Dos lineas por tipo, entorno y punto de venta: lo emitido ("Se emitieron: Factura C del punto de venta 3, 42 y 43.")
 * y, debajo, con que verlo. Quien las une en una sola linea (`sugerencia` del JSON) las junta con un espacio.
 */
export function describeEmittedVouchers(vouchers: readonly EmittedVoucher[]): string[] {
  return describeEmittedVoucherGroups(vouchers).flat();
}

/** Las dos lineas de `describeEmittedVouchers`, de a un grupo (tipo, entorno y punto de venta). */
function describeEmittedVoucherGroups(vouchers: readonly EmittedVoucher[]): Array<readonly [string, string]> {
  return groupVouchers(vouchers).map(formatEmittedGroup);
}

/** Un aviso por grupo, para `attentionNoticesPanel`: lo emitido y, en su propia linea, el comando para verificarlo. */
export function describeEmittedVoucherNotices(vouchers: readonly EmittedVoucher[]): string[] {
  return describeEmittedVoucherGroups(vouchers).map((lines) => lines.join('\n'));
}

/** Un grupo nace con su primer comprobante: nunca esta vacio. */
type VoucherGroup = readonly [EmittedVoucher, ...EmittedVoucher[]];

function groupVouchers(vouchers: readonly EmittedVoucher[]): VoucherGroup[] {
  const groups = new Map<string, VoucherGroup>();

  for (const voucher of vouchers) {
    const key = `${voucher.environment} ${voucher.name} ${voucher.pointOfSale}`;
    const group = groups.get(key);

    groups.set(key, group ? [...group, voucher] : [voucher]);
  }

  return [...groups.values()];
}

/** Numeros ordenados, con los seguidos juntos: `del 42 al 61`, `42 y 43` o `7 y del 10 al 14`. */
function formatNumberRuns(numbers: readonly number[]): string {
  const runs: Array<{ from: number; to: number }> = [];

  for (const number of [...numbers].sort((left, right) => left - right)) {
    const last = runs.at(-1);

    if (last && number === last.to + 1) {
      last.to = number;
    } else {
      runs.push({ from: number, to: number });
    }
  }

  const labels = runs.flatMap(({ from, to }) =>
    to - from > 1 ? [`del ${from} al ${to}`] : from === to ? [String(from)] : [String(from), String(to)],
  );

  return joinWithAnd(labels);
}

/** `Factura C del punto de venta 3, 42 y 43`. */
function formatGroupNumbers(group: VoucherGroup): string {
  return `${group[0].name} del punto de venta ${group[0].pointOfSale}, ${formatNumberRuns(group.map(({ number }) => number))}`;
}

/** Que se emitio en un punto de venta y con que verlo: con mas de los que lista `ultimos`, de a uno. */
function formatEmittedGroup(group: VoucherGroup): [string, string] {
  const { environment, pointOfSale, shortcut } = group[0];
  const numbers = group.map(({ number }) => number);
  const command = `${fetchRangeCommand({ from: Math.min(...numbers), latest: Math.max(...numbers), pointOfSale, shortcut })} --${environment}`;

  const [emitted, verify] = numbers.length === 1 ? ['Se emitió', 'Verificalo'] : ['Se emitieron', 'Verificalos'];

  return [`${emitted}: ${formatGroupNumbers(group)}.`, `${verify} con \`${command}\`.`];
}
