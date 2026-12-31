import { isUnreachableError } from '../../lib/errors/connection-error';
import { voucherKindsOf } from '../catalog/voucher-kind-map';
import type { FacturaA } from '../catalog/voucher-values';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { LocalDataErrorReason } from '../local-data/local-data-error';

import {
  fetchVoucherNumbers,
  type IssuedVoucher,
  type ListedVoucher,
  recentVoucherNumbers,
  VoucherQueryError,
} from './voucher-history';
import {
  findVoucher,
  type QueryableVoucher,
  type RequestedVoucher,
  twoVouchersError,
  unverifiedVoucherError,
  type VoucherDetail,
  type VoucherList,
  voucherNotFoundError,
  type VoucherSource,
} from './voucher-query';
import {
  exportIssuedVoucherFromRecord,
  issuedVoucherFromRecord,
  recordFromExportIssuedVoucher,
  recordFromIssuedVoucher,
} from './voucher-record.mapping';
import { failureOf, isLasting, type LocalSaveFailureReason } from './voucher-record-saving';
import type {
  LocalDataRecovery,
  SaveOutcome,
  SaveSideEffects,
  StoredVoucherRecord,
  VoucherRecord,
  VoucherRecordStore,
} from './voucher-record-store';

/*
 * LIBRO-1 PR 3a (docs/backlog/diseno-libro-1.md, 2.4 y 2.5): `consultar` y `ultimos` contestan primero con lo guardado
 * en esta computadora y lo que traen de ARCA lo guardan (`fuente = 'arca'`). La base nunca hace fallar una consulta:
 * si leer falla, se va a ARCA; si guardar falla, se contesta igual. Lo que pasó vuelve como dato (`local`).
 */

/** De dónde salió un comprobante: de la base (con cuándo se guardó, ISO UTC) o de ARCA. */
export type VoucherOrigin = { readonly kind: 'arca' } | { readonly kind: 'local'; readonly savedAt: string };

/** Lo que pasó con la base en una consulta. Cada clave está solo si pasó. */
export interface LocalLookupReport {
  /** No se pudo leer lo guardado: se fue a ARCA. */
  readonly readFailed?: LocalSaveFailureReason;
  /** No se pudo guardar lo que trajo ARCA (o el último número). */
  readonly saveFailed?: LocalSaveFailureReason;
  readonly recovered?: LocalDataRecovery;
  /** Las tablas que faltaban y se volvieron a crear al guardar (`SaveSideEffects.restoredTables`). */
  readonly restoredTables?: readonly string[];
  readonly backupFailed?: { readonly reason: LocalDataErrorReason };
  /**
   * Lo que ARCA trajo y no coincidía con lo guardado (`replaced`, `cae-on-other-number`), con el CAE y el número de lo
   * traído: en producción se avisa como al emitir.
   */
  readonly conflicts?: readonly LocalLookupConflict[];
}

/** Un guardado de lo traído de ARCA que reemplazó otro CAE o encontró su CAE con otro número. */
interface LocalLookupConflict {
  readonly cae: string;
  readonly number: number;
  readonly outcome: Extract<SaveOutcome, { readonly kind: 'cae-on-other-number' | 'replaced' }>;
}

export interface VoucherLookupOptions {
  /** `true` con `--arca` o en testing (decisión 10): no se lee la base, pero lo traído se guarda igual. */
  readonly arcaOnly: boolean;
  /** Sin base, es la consulta de siempre a ARCA. */
  readonly records?: VoucherRecordStore;
}

export type LookedUpVoucherDetail = VoucherDetail & {
  readonly local: LocalLookupReport;
  readonly origin: VoucherOrigin;
};

/**
 * `origins[i]` es de dónde salió `vouchers[i]`; los ilegibles son de ARCA. `savedFromArca`, cuántos de los traídos de
 * ARCA se guardaron nuevos o reemplazaron a otro en esta computadora (`countNewlySaved`): lo que ya estaba guardado,
 * los ilegibles, los CAEA y los que no se pudieron guardar no cuentan.
 */
export type LookedUpVoucherList = VoucherList & {
  readonly local: LocalLookupReport;
  readonly origins: readonly VoucherOrigin[];
  readonly savedFromArca: number;
};

/**
 * Con `--arca` o en testing no se lee lo guardado (decisión 10: ARCA reinicia la homologación y los números vuelven
 * con otro CAE); lo traído se guarda igual. La misma regla para los comandos y el asistente.
 */
export function isArcaOnly(
  options: { readonly arca?: boolean },
  runtime: { readonly environment: ArcliEnvironment },
): boolean {
  return options.arca === true || runtime.environment === 'testing';
}

type Attempt<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: LocalSaveFailureReason };

/** Como `attempt`, para algo síncrono: un mapeo de lo de ARCA a un registro. */
function attemptNow<T>(run: () => T): Attempt<T> {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return { ok: false, reason: failureOf(error).reason };
  }
}

async function attempt<T>(run: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, reason: failureOf(error).reason };
  }
}

/** Lo guardado sirve para contestar solo con el detalle completo: si no, faltaría algo que ARCA sí muestra. */
const isComplete = (record: StoredVoucherRecord | undefined): record is StoredVoucherRecord =>
  record?.detalleCompleto === true;

/** Junta lo que pasó además al escribir: la primera recuperación, las tablas repuestas y la primera copia que no se hizo. */
function withSideEffects(report: LocalLookupReport, effects: readonly SaveSideEffects[]): LocalLookupReport {
  const recovered = report.recovered ?? effects.find((effect) => effect.recovered)?.recovered;
  const backupFailed = report.backupFailed ?? effects.find((effect) => effect.backupFailed)?.backupFailed;
  const restoredTables = report.restoredTables ?? effects.find((effect) => effect.restoredTables)?.restoredTables;

  return {
    ...report,
    ...(recovered ? { recovered } : {}),
    ...(restoredTables ? { restoredTables } : {}),
    ...(backupFailed ? { backupFailed } : {}),
  };
}

/** Suma lo que pasó al guardar cada uno de `saved` (`outcomes`, en el mismo orden). */
function withOutcomes(
  report: LocalLookupReport,
  saved: readonly VoucherRecord[],
  outcomes: readonly SaveOutcome[],
): LocalLookupReport {
  const conflicts = outcomes.flatMap((outcome, index): LocalLookupConflict[] => {
    const record = saved[index];

    return record && (outcome.kind === 'replaced' || outcome.kind === 'cae-on-other-number')
      ? [{ cae: record.cae, number: record.numero, outcome }]
      : [];
  });
  const withEffects = withSideEffects(report, outcomes);

  return conflicts.length === 0
    ? withEffects
    : { ...withEffects, conflicts: [...(withEffects.conflicts ?? []), ...conflicts] };
}

/** Escribir después de una lectura que falló por algo que no se arregla en la corrida es volver a esperar: no se intenta. */
const canWrite = (report: LocalLookupReport) => !report.readFailed || !isLasting(report.readFailed);

/** Lo de un comprobante de ARCA, para guardar. CAEA o sin tipo de emisión, `undefined` (decisión 3). */
function recordOfDetail(detail: VoucherDetail): VoucherRecord | undefined {
  const scope = { puntoVenta: detail.pointOfSale, tipo: detail.voucherKind.arcaType };

  return detail.service === 'wsfex'
    ? recordFromExportIssuedVoucher(detail.voucher, scope)
    : recordFromIssuedVoucher(detail.voucher, scope);
}

const readRecord = (
  records: VoucherRecordStore,
  { voucherKind }: QueryableVoucher,
  { number, pointOfSale }: { readonly number: number; readonly pointOfSale: number },
) => attempt(() => records.findByNumber({ numero: number, puntoVenta: pointOfSale, tipo: voucherKind.arcaType }));

/** Lo guardado de cada uno, si se puede contestar con eso. Si uno no se pudo leer, los que siguen tampoco se intentan. */
async function readEach(
  vouchers: readonly QueryableVoucher[],
  request: { readonly number: number; readonly pointOfSale: number },
  { arcaOnly, records }: VoucherLookupOptions,
) {
  if (!records || arcaOnly) {
    return undefined;
  }

  const reads: Array<Awaited<ReturnType<typeof readRecord>>> = [];

  for (const voucher of vouchers) {
    const last = reads.at(-1);

    reads.push(last?.ok === false ? last : await readRecord(records, voucher, request));
  }

  return reads;
}

/** Lo guardado con la forma de la consulta a ARCA, para mostrarlo con los presenters de siempre. */
function detailOfRecord(
  voucher: QueryableVoucher,
  scope: Pick<VoucherDetail, 'environment' | 'pointOfSale'>,
  record: StoredVoucherRecord,
): VoucherDetail {
  return voucher.service === 'wsfex'
    ? { ...scope, ...voucher, voucher: exportIssuedVoucherFromRecord(record) }
    : { ...scope, ...voucher, voucher: issuedVoucherFromRecord(record) };
}

type WsfeDetail = Extract<VoucherDetail, { readonly service: 'wsfe' }>;

type LookupVoucherOptions = VoucherLookupOptions & {
  /**
   * Si a lo guardado con el detalle completo le falta algo que quien llama querría: va a ARCA a buscarlo, y si no
   * contesta (`arcaDidNotAnswer`) vale lo guardado. Sin indicar, alcanza.
   */
  readonly lacks?: (saved: VoucherDetail) => boolean;
  readonly queryArca: <T>(run: (source: VoucherSource) => Promise<T>) => Promise<T>;
  /** Lo guardado, si quien llama ya lo leyó. */
  readonly read?: Attempt<StoredVoucherRecord | undefined>;
};

/**
 * Un comprobante emitido (`consultar`): primero lo guardado y, si no está (o falta su detalle), ARCA, con
 * `queryArca`, que abre la conexión solo si hace falta (así, contestar desde la base no lee el certificado). Lo traído
 * se guarda. Si ARCA dice que no existe, `VOUCHER_NOT_FOUND`; si está guardado y no alcanza (`savedShort`), el error lo
 * dice.
 */
export async function lookupVoucher(
  voucher: QueryableVoucher,
  request: Pick<VoucherDetail, 'environment' | 'pointOfSale'> & { readonly number: number },
  options: LookupVoucherOptions,
): Promise<LookedUpVoucherDetail> {
  return lookupDetail(voucher, request, options, (_local, saved) => {
    throw voucherNotFoundError(voucher, request, saved);
  });
}

/**
 * `lookupVoucher` de un atajo. En los A puede ser el común o el sujeto a retención, que ARCA numera aparte: vale el que
 * existe, sea cual sea `emisor.facturaA` hoy; si existen los dos, `twoVouchersError`. Si esa clave nunca se configuró,
 * alcanza con el primero que aparece, y uno guardado contesta sin ir a ARCA. Con `byCode` no hay duda. `command` es el
 * que se corrió (`pdf generar`), para sugerirlo con el código.
 */
export async function lookupVoucherByShortcut(
  voucher: RequestedVoucher,
  request: Parameters<typeof lookupVoucher>[1],
  {
    command,
    facturaA,
    ...options
  }: { readonly command: string; readonly facturaA: FacturaA | undefined } & LookupVoucherOptions,
): Promise<LookedUpVoucherDetail> {
  const vouchers =
    voucher.service === 'wsfe' && !voucher.byCode
      ? voucherKindsOf(voucher.voucherKind.shortcut).map((voucherKind) => ({ ...voucher, voucherKind }))
      : [];
  if (vouchers.length < 2) {
    return lookupVoucher(voucher, request, options);
  }

  const scope = { environment: request.environment, pointOfSale: request.pointOfSale };
  const reads = await readEach(vouchers, request, options);
  const candidates = vouchers.map((candidate, index) => ({ candidate, read: reads?.[index] }));
  const saved = candidates.flatMap(({ candidate, read }) =>
    read?.ok && isComplete(read.value)
      ? [{ candidate, detail: detailOfRecord(candidate, scope, read.value), read }]
      : [],
  );
  const [onlySaved] = saved;

  if (saved.length > 1) {
    throw twoVouchersError(
      saved.map(({ detail }) => detail as WsfeDetail),
      command,
      request,
    );
  }

  // Quien emite de los dos puede tener el otro solo en ARCA: ahí hay que mirar.
  if (onlySaved && facturaA === undefined) {
    return lookupVoucher(onlySaved.candidate, request, { ...options, read: onlySaved.read });
  }

  const query = options.queryArca(async (source) => {
    const found: Array<LookedUpVoucherDetail & WsfeDetail> = [];
    let missing: [QueryableVoucher, MissingLookedUpVoucher] | undefined;

    for (const { candidate, read } of candidates) {
      const answer = await lookupVoucherIfExists(candidate, request, {
        ...options,
        read,
        queryArca: (run) => run({ ...source, ...candidate } as VoucherSource),
      });

      if ('missing' in answer) {
        missing = missing?.[1].saved ? missing : [candidate, answer];
      } else if (answer.service === 'wsfe') {
        found.push(answer);
      }

      if (facturaA === undefined && found.length > 0) {
        break;
      }
    }

    if (found.length > 1) {
      throw twoVouchersError(found, command, request);
    }

    const [only] = found;

    if (only) {
      return only;
    }

    throw voucherNotFoundError(missing?.[1].saved ? missing[0] : voucher, request, missing?.[1].saved);
  });

  return query.catch((error: unknown) => {
    throw onlySaved && arcaDidNotAnswer(error)
      ? unverifiedVoucherError(vouchers, command, { ...request, cause: error })
      : error;
  });
}

/** Un comprobante que ARCA dice que no existe, con lo que pasó con la base al buscarlo (`readFailed`). */
export interface MissingLookedUpVoucher {
  readonly local: LocalLookupReport;
  readonly missing: true;
  /** Está guardado, pero sin el detalle que hace falta para contestar: por ejemplo, uno importado. */
  readonly saved?: StoredVoucherRecord;
}

/**
 * Como `lookupVoucher`, pero si ARCA dice que no existe devuelve `{ missing: true, local }` (sin guardar nada) en vez
 * de `VOUCHER_NOT_FOUND`: el asistente lo describe a su manera y igual puede avisar si la base no se pudo leer. Los
 * demás errores de ARCA pasan.
 */
export async function lookupVoucherIfExists(
  ...[voucher, request, options]: Parameters<typeof lookupVoucher>
): Promise<LookedUpVoucherDetail | MissingLookedUpVoucher> {
  return lookupDetail<MissingLookedUpVoucher>(voucher, request, options, (local, saved) => ({
    local,
    missing: true,
    ...(saved ? { saved } : {}),
  }));
}

/**
 * ARCA no dio el comprobante: no se llegó a ella (o a WSAA), venció el plazo o contestó con un error. Que diga que no
 * existe, un certificado que no sirve o un Ctrl+C son otra cosa, y siguen siendo errores.
 */
const arcaDidNotAnswer = (error: unknown): boolean => isUnreachableError(error) || error instanceof VoucherQueryError;

/** Lo de `lookupVoucher`; si ARCA no lo tiene, lo que diga `onMissing` con el reporte de la base y lo guardado que no alcanzó. */
async function lookupDetail<Missing>(
  voucher: QueryableVoucher,
  request: Pick<VoucherDetail, 'environment' | 'pointOfSale'> & { readonly number: number },
  options: LookupVoucherOptions,
  onMissing: (local: LocalLookupReport, saved?: StoredVoucherRecord) => Missing,
): Promise<LookedUpVoucherDetail | Missing> {
  const { arcaOnly, records } = options;
  const scope = { environment: request.environment, pointOfSale: request.pointOfSale };
  let local: LocalLookupReport = {};
  let lacking: LookedUpVoucherDetail | undefined;
  let savedShort: StoredVoucherRecord | undefined;
  const readSaved = (from: VoucherRecordStore) => readRecord(from, voucher, request);

  if (records && !arcaOnly) {
    const read = options.read ?? (await readSaved(records));

    // Si alcanza, se contesta con él y no se llega a ARCA.
    savedShort = read.ok ? read.value : undefined;

    if (read.ok && isComplete(read.value)) {
      const saved = detailOfRecord(voucher, scope, read.value);
      const found: LookedUpVoucherDetail = {
        ...saved,
        local,
        origin: { kind: 'local', savedAt: read.value.savedAt },
      };

      if (!options.lacks?.(saved)) {
        return found;
      }

      lacking = found;
    }

    if (!read.ok) {
      local = { readFailed: read.reason };
    }
  }

  const query = options.queryArca<LookedUpVoucherDetail | Missing>(async (source) => {
    const detail = await findVoucher(source, request);

    if (!detail) {
      if (records && arcaOnly) {
        // Solo para decir que está guardado: si no se puede leer, no hace falta avisarlo.
        const read = await readSaved(records);

        savedShort = read.ok && !isComplete(read.value) ? read.value : undefined;
      }

      return onMissing(local, savedShort);
    }

    if (records && canWrite(local)) {
      local = { ...local, ...(await saveRecord(records, () => recordOfDetail(detail))) };
    }

    return { ...detail, local, origin: { kind: 'arca' } };
  });

  return query.catch((error: unknown) => {
    if (lacking && arcaDidNotAnswer(error)) {
      return lacking;
    }

    throw error;
  });
}

/** Lo guardado de un comprobante. Sin nada es que no estaba; `readFailed`, que no se pudo leer. */
export interface SavedRecordRead {
  readonly readFailed?: LocalSaveFailureReason;
  readonly record?: StoredVoucherRecord;
}

/**
 * Lo guardado de un comprobante ya consultado, con lo que ARCA no tiene (descripción, domicilio, condición de venta,
 * emisor): también en testing o con `--arca`, que contestan con ARCA. Tiene que ser el mismo CAE: el número puede ser de
 * otro si ARCA reinició la homologación y no se pudo guardar. `lookup` es lo que pasó con la base al consultarlo: si leer
 * falló por algo que dura, o guardar porque estaba tomada, no se vuelve a esperar. Con las demás fallas de guardar (sin
 * lugar, solo lectura) todavía se puede leer.
 */
export async function savedRecordOf(
  records: Pick<VoucherRecordStore, 'findByNumber'>,
  voucher: { readonly arcaType: number; readonly cae?: string; readonly number: number; readonly pointOfSale: number },
  lookup: LocalLookupReport = {},
): Promise<SavedRecordRead> {
  if (lookup.readFailed && isLasting(lookup.readFailed)) {
    return { readFailed: lookup.readFailed };
  }

  if (lookup.saveFailed === 'locked') {
    return { readFailed: 'locked' };
  }

  const read = await attempt(() =>
    records.findByNumber({ numero: voucher.number, puntoVenta: voucher.pointOfSale, tipo: voucher.arcaType }),
  );

  if (!read.ok) {
    return { readFailed: read.reason };
  }

  return read.value?.cae === voucher.cae ? { record: read.value } : {};
}

/**
 * Guarda un A, B o C que trajo de ARCA quien llama (el asistente, al verificar el asociado guardado de una nota), como
 * `lookupVoucher` guarda lo suyo: lo que pasó vuelve como dato y nunca falla. CAEA o sin tipo de emisión, no se guarda.
 */
export async function saveArcaVoucher(
  records: VoucherRecordStore,
  voucher: IssuedVoucher,
  scope: { readonly arcaType: number; readonly pointOfSale: number },
): Promise<LocalLookupReport> {
  return saveRecord(records, () =>
    recordFromIssuedVoucher(voucher, { puntoVenta: scope.pointOfSale, tipo: scope.arcaType }),
  );
}

/**
 * Guarda lo que arma `build` (un mapeo de voucher-record.mapping.ts, que se corre adentro: si lanza, como un dato de
 * ARCA que no se puede pasar a la base, es `unexpected`, como en `createLocalRecorder`). Nunca falla.
 */
async function saveRecord(
  records: VoucherRecordStore,
  build: () => VoucherRecord | undefined,
): Promise<LocalLookupReport> {
  const built = attemptNow(build);

  if (!built.ok) {
    return { saveFailed: built.reason };
  }

  const record = built.value;

  if (!record) {
    return {};
  }

  const saved = await attempt(() => records.save(record));

  return saved.ok ? withOutcomes({}, [record], [saved.value]) : { saveFailed: saved.reason };
}

/** Cómo se lee, se guarda y se pide a ARCA un comprobante de un servicio. */
interface ServiceAccess<T extends { readonly number: number; readonly unreadable?: undefined }> {
  readonly fetch: (number: number) => Promise<T | null | undefined>;
  readonly fromRecord: (record: StoredVoucherRecord) => T;
  readonly lastNumber: () => Promise<number>;
  readonly toRecord: (voucher: T) => VoucherRecord | undefined;
}

/** Lo que pasó al guardar lo traído de ARCA: el reporte de la base y `savedFromArca` (`countNewlySaved`). */
export interface SavedFromArca {
  readonly local: LocalLookupReport;
  readonly savedFromArca: number;
}

/**
 * La lista leída y traída, todavía sin guardar: `local` es lo que pasó al leer. `saveOnto(report)` guarda lo traído
 * (el último número primero, si se pidió) y suma lo que pase a `report`; sin base, o si leer falló por algo que dura,
 * devuelve `report` sin escribir.
 */
interface AssembledList<T> {
  readonly local: LocalLookupReport;
  readonly origins: readonly VoucherOrigin[];
  readonly saveOnto: (report: LocalLookupReport) => Promise<SavedFromArca>;
  readonly vouchers: Array<ListedVoucher<T>>;
}

/**
 * Dónde arranca la lista: desde el último número de ARCA (que se registra; `known` si quien llama ya se lo pidió) o
 * desde un número dado (una página más, sin pedir ni registrar el último).
 */
type ListStart =
  { readonly kind: 'last'; readonly known?: number } | { readonly fromNumber: number; readonly kind: 'page' };

async function assembleList<T extends { readonly number: number; readonly unreadable?: undefined }>(
  access: ServiceAccess<T>,
  { arcaType, limit, pointOfSale }: { readonly arcaType: number; readonly limit: number; readonly pointOfSale: number },
  { arcaOnly, records }: VoucherLookupOptions,
  start: ListStart,
): Promise<AssembledList<T>> {
  // El último número, siempre a ARCA: la base no sabe si se emitió algo desde otra computadora.
  const last = start.kind === 'last' ? (start.known ?? (await access.lastNumber())) : undefined;
  const numbers = recentVoucherNumbers(start.kind === 'last' ? (last ?? 0) : start.fromNumber, limit);
  const saved = new Map<number, StoredVoucherRecord>();
  let local: LocalLookupReport = {};

  if (records && !arcaOnly && numbers.length > 0) {
    const read = await attempt(() => records.findByNumbers(arcaType, pointOfSale, numbers));

    if (read.ok) {
      for (const record of read.value.filter(isComplete)) {
        saved.set(record.numero, record);
      }
    } else {
      local = { readFailed: read.reason };
    }
  }

  const missing = numbers.filter((number) => !saved.has(number));
  const answers = await fetchVoucherNumbers(missing, access.fetch);
  // Por el número pedido, no por el que vino: así se ve lo que contestó ARCA, como antes de LIBRO-1.
  const byNumber = new Map(missing.map((number, index) => [number, answers[index]]));
  const fetched = answers.filter((voucher): voucher is ListedVoucher<T> => voucher !== undefined);
  const rows = numbers.flatMap((number): Array<{ origin: VoucherOrigin; voucher: ListedVoucher<T> }> => {
    const record = saved.get(number);

    if (record) {
      return [{ origin: { kind: 'local', savedAt: record.savedAt }, voucher: access.fromRecord(record) }];
    }

    const voucher = byNumber.get(number);

    return voucher ? [{ origin: { kind: 'arca' }, voucher }] : [];
  });

  const writable = records && canWrite(local) ? records : undefined;

  return {
    local,
    origins: rows.map((row) => row.origin),
    saveOnto: async (report) =>
      writable
        ? saveFetched(writable, access, { arcaType, last, pointOfSale }, fetched, report)
        : { local: report, savedFromArca: 0 },
    vouchers: rows.map((row) => row.voucher),
  };
}

/**
 * Cuántos CAE distintos de `saved` entraron a la base (`outcomes`, en el mismo orden): nuevos (`saved`) o en lugar de
 * otro CAE de su número (`replaced`). Uno que ya estaba (`already-saved`, aunque se complete o esté reemplazado) o cuyo
 * CAE está con otro número no cuenta, y un CAE que llega dos veces cuenta una: con `--arca` o en testing, una consulta
 * que no trae nada nuevo no dice que guardó.
 */
function countNewlySaved(saved: readonly VoucherRecord[], outcomes: readonly SaveOutcome[]): number {
  const caes = new Set<string>();

  outcomes.forEach((outcome, index) => {
    const record = saved[index];

    if (record && (outcome.kind === 'saved' || outcome.kind === 'replaced')) {
      caes.add(record.cae);
    }
  });

  return caes.size;
}

/**
 * El último número (si se pidió) y después lo traído de ARCA (este, en una sola transacción). Si el primero falla por
 * algo que dura, no sigue. `savedFromArca`: `countNewlySaved` de lo guardado.
 */
async function saveFetched<T extends { readonly number: number; readonly unreadable?: undefined }>(
  records: VoucherRecordStore,
  access: ServiceAccess<T>,
  {
    arcaType,
    last,
    pointOfSale,
  }: { readonly arcaType: number; readonly last: number | undefined; readonly pointOfSale: number },
  fetched: ReadonlyArray<ListedVoucher<T>>,
  report: LocalLookupReport,
): Promise<{ readonly local: LocalLookupReport; readonly savedFromArca: number }> {
  let local = report;

  if (last !== undefined) {
    const lastSaved = await attempt(() => records.recordLastNumber(arcaType, pointOfSale, last));

    if (!lastSaved.ok) {
      local = { ...local, saveFailed: lastSaved.reason };

      if (isLasting(lastSaved.reason)) {
        return { local, savedFromArca: 0 };
      }
    } else {
      local = withSideEffects(local, [lastSaved.value]);
    }
  }

  // El mapeo, adentro de `attempt`: uno que lanza (un dato de ARCA que no se puede pasar a la base) no se guarda y
  // queda `unexpected`, pero los demás se guardan igual. Así `save` de una página nunca falla.
  const toSave: VoucherRecord[] = [];

  for (const voucher of fetched) {
    const built = attemptNow(() => (voucher.unreadable ? undefined : access.toRecord(voucher)));

    if (!built.ok) {
      local = { ...local, saveFailed: built.reason };
    } else if (built.value) {
      toSave.push(built.value);
    }
  }

  if (toSave.length === 0) {
    return { local, savedFromArca: 0 };
  }

  const savedAll = await attempt(() => records.saveAll(toSave));

  return savedAll.ok
    ? {
        local: withOutcomes(local, toSave, savedAll.value),
        savedFromArca: countNewlySaved(toSave, savedAll.value),
      }
    : { local: { ...local, saveFailed: savedAll.reason }, savedFromArca: 0 };
}

/**
 * Los últimos de un tipo (`ultimos`), del más nuevo al más viejo: el último número a ARCA (y se registra), de la lista
 * se usa lo guardado y se le pide a ARCA solo lo que falta, que después se guarda con un solo `saveAll`. Con
 * `lastNumber`, el que quien llama ya le pidió a ARCA (el asistente, que lo pide aparte para reintentar la lista sin
 * volver a pedirlo): no se pide de nuevo, pero se registra igual.
 */
export async function lookupVoucherList(
  source: VoucherSource,
  request: Pick<VoucherList, 'environment' | 'pointOfSale'> & { readonly lastNumber?: number; readonly limit: number },
  options: VoucherLookupOptions,
): Promise<LookedUpVoucherList> {
  const { list, saveOnto } = await lookupList(source, request, options, { known: request.lastNumber, kind: 'last' });

  return { ...list, ...(await saveOnto(list.local)) };
}

/**
 * Una página de "Cargar más" del asistente: la lista sin guardar (`savedFromArca` en 0 y `local` con lo que pasó al
 * leer) y `save`, que guarda lo traído de ARCA. Así la página se muestra sin esperar al guardado, que con la base
 * tomada por otro ARCLI puede tardar hasta unos 35 s.
 */
export type LookedUpVoucherPage = LookedUpVoucherList & {
  /**
   * Guarda lo traído de ARCA y dice lo que pasó solo con eso (`local` no repite lo de la lectura). Nunca falla. Se
   * guarda una vez: llamarla de nuevo devuelve lo mismo.
   */
  readonly save: () => Promise<SavedFromArca>;
};

/**
 * Una página desde `fromNumber` hacia atrás (`limit` números, sin bajar de 1), para "Cargar más" del asistente: lo
 * guardado de la base y lo que falta de ARCA, que se guarda después, con `save`. No pide ni registra el último número.
 */
export async function lookupVoucherPage(
  source: VoucherSource,
  request: Pick<VoucherList, 'environment' | 'pointOfSale'> & { readonly fromNumber: number; readonly limit: number },
  options: VoucherLookupOptions,
): Promise<LookedUpVoucherPage> {
  const { list, saveOnto } = await lookupList(source, request, options, {
    fromNumber: request.fromNumber,
    kind: 'page',
  });
  let saving: Promise<SavedFromArca> | undefined;

  return { ...list, save: () => (saving ??= saveOnto({})) };
}

/** La lista leída y traída, sin guardar (`savedFromArca` en 0), y con qué guardar lo traído (`AssembledList.saveOnto`). */
interface UnsavedList {
  readonly list: LookedUpVoucherList;
  readonly saveOnto: (report: LocalLookupReport) => Promise<SavedFromArca>;
}

async function lookupList(
  source: VoucherSource,
  request: Pick<VoucherList, 'environment' | 'pointOfSale'> & { readonly limit: number },
  options: VoucherLookupOptions,
  start: ListStart,
): Promise<UnsavedList> {
  const { environment, limit, pointOfSale } = request;
  const arcaType = source.voucherKind.arcaType;
  const scope = { puntoVenta: pointOfSale, tipo: arcaType };
  const where = { arcaType, limit, pointOfSale };

  if (source.service === 'wsfex') {
    const { gateway, service, voucherKind } = source;
    const { saveOnto, ...list } = await assembleList(
      {
        fetch: (number) => gateway.getVoucher({ arcaType, number, pointOfSale }),
        fromRecord: exportIssuedVoucherFromRecord,
        lastNumber: () => gateway.getLastVoucherNumber(arcaType, pointOfSale),
        toRecord: (voucher) => recordFromExportIssuedVoucher(voucher, scope),
      },
      where,
      options,
      start,
    );

    return { list: { environment, pointOfSale, service, voucherKind, ...list, savedFromArca: 0 }, saveOnto };
  }

  const { gateway, service, voucherKind } = source;
  const { saveOnto, ...list } = await assembleList(
    {
      fetch: (number) => gateway.getVoucher(number, pointOfSale, arcaType),
      fromRecord: issuedVoucherFromRecord,
      lastNumber: () => gateway.getLastNumber(pointOfSale, arcaType),
      toRecord: (voucher) => recordFromIssuedVoucher(voucher, scope),
    },
    where,
    options,
    start,
  );

  return { list: { environment, pointOfSale, service, voucherKind, ...list, savedFromArca: 0 }, saveOnto };
}
