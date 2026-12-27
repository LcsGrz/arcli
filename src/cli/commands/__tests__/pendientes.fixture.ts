import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import { SENDING_EXPIRES_MS, VERIFY_RECHECK_MS } from '../../../lib/time/times';
import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import { EXPORT_VOUCHER_KINDS } from '../../../modules/catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import { billingRequest, exportRequest } from '../../../modules/pending/__tests__/pending-store.fixtures';
import {
  exportRequest as goldenExportRequest,
  exportRow,
  type Row,
  WSFE_CASES,
  wsfeRequest,
  wsfeRow,
} from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { NewPending, PendingEvent, PendingStore, StoredPending } from '../../../modules/pending/pending-store';
import { openSqlitePendingStore, openSqliteVoucherRecordStore } from '../../../services/data';
import { type ArcaBehavior, type ArcaServer, startArcaServer } from '../../../testing/arca-server';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';
import { removeFolder } from '../../../testing/remove-folder';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { withOwnIssuer } from '../../config-service';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { confirm } from '../../interactive/prompts';
import { finishCut } from '../../interruption';
import { createProgram } from '../../program';

/**
 * Lo común de los tests de `arcli pendientes`: el programa entero (`createProgram`) con una `pendientes.db` de verdad en
 * una carpeta temporal, el SDK de verdad contra el ARCA falso y un reloj quieto. Los pendientes se crean por el puerto,
 * con el reloj en el momento en que se mandaron. Todos los datos son ficticios.
 *
 * El archivo de tests reemplaza `confirm` de src/cli/interactive/prompts con `vi.mock`: se supone que `descartar` pregunta
 * con ella, como `clientes eliminar` y `datos restaurar`.
 */

const CUIT = '20111111112';
/** El CAE que da ARCA (falso) a lo que tiene. */
export const CAE = '75123456789012';
/** El miércoles 18/11/2026 al mediodía en Argentina. */
const NOW = new Date('2026-11-18T15:00:00.000Z');

const SECOND = 1000;
export const MINUTE = 60 * SECOND;
/** Mandado hace tanto que ya no puede estar viajando a ARCA. */
export const EXPIRED = SENDING_EXPIRES_MS + SECOND;
/** Mandado hace poco: todavía puede llegar. */
export const IN_FLIGHT = SENDING_EXPIRES_MS - 2 * MINUTE;

type SentRequest = ExportVoucherPayload | VoucherRequest;

const isBilling = (request: SentRequest): request is VoucherRequest => 'CbteTipo' in request;
const numberOf = (request: SentRequest) => (isBilling(request) ? request.CbteDesde : request.Cbte_nro);

let directory = '';
let server: ArcaServer;
let config: Record<string, unknown> = {};

export const arca = () => server;
export const location = (environment: ArcliEnvironment = 'testing') =>
  ({ cuit: CUIT, dataDirectory: directory, environment }) as const;
export const rows = (environment?: ArcliEnvironment) => readPendingRows(location(environment));
export const rowOf = (id: string, environment?: ArcliEnvironment) =>
  rows(environment).find((row) => row.id === id) as PendingRow;
/** `estado`, o `estado (motivo)`. */
export const stateOf = (id: string, environment?: ArcliEnvironment) => {
  const { estado, motivo } = rowOf(id, environment);

  return motivo ? `${estado} (${motivo})` : estado;
};

export function writeConfig(changes: Record<string, unknown> = {}): void {
  config = { ...config, ...changes };
  writeFileSync(join(directory, 'config.json'), JSON.stringify(config), 'utf8');
}

/** Lo último de `writeConfig`. */
export const readConfig = (): Readonly<Record<string, unknown>> => config;

/** La cola como la vería otro ARCLI, con el reloj `agoMs` atrás. */
export const queue = (agoMs = 0, environment?: ArcliEnvironment): PendingStore =>
  openSqlitePendingStore({
    clock: { now: () => new Date(Date.now() - agoMs) },
    ...location(environment),
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
    version: '0.0.0-test',
  });

/** Lo guardado en comprobantes.db con ese CAE. */
export const savedVoucher = (cae = CAE, environment?: ArcliEnvironment) =>
  findSavedByCae(
    openSqliteVoucherRecordStore({
      backups: { enabled: false },
      clock: { now: () => new Date() },
      ...location(environment),
      version: '0.0.0-test',
    }),
    cae,
  );

/** Una Factura C de $ 1.234,35 a un DNI, salvo lo que se cambie. */
export const invoice = (CbteDesde = 41, changes: Partial<VoucherRequest> = {}) =>
  billingRequest({ CbteDesde, CbteFch: '20261118', CbteHasta: CbteDesde, ...changes });

/** Una Factura E de USD 100,50. */
export const exportInvoice = (Cbte_nro = 7, changes: Partial<ExportVoucherPayload> = {}) =>
  exportRequest({ Cbte_nro, Fecha_cbte: '20261118', ...changes });

/** Una solicitud de cada comprobante que se emite, con el número que se pida. */
export const FAMILIES: ReadonlyArray<{ readonly name: string; readonly request: (number: number) => SentRequest }> = [
  ...Object.values(VOUCHER_KIND_MAP).map(({ arcaType, isElectronicCredit, shortcut }) => {
    const own = WSFE_CASES.find((name) => name === shortcut || name.startsWith(`${shortcut}-`));

    return {
      name: shortcut,
      request: (number: number) => ({
        ...wsfeRequest(own ?? (isElectronicCredit ? 'ncea' : 'ncc-asociado-con-fecha')),
        CbteDesde: number,
        CbteHasta: number,
        CbteTipo: arcaType,
      }),
    };
  }),
  ...EXPORT_VOUCHER_KINDS.map(({ shortcut }) => ({
    name: shortcut,
    request: (number: number) => ({ ...goldenExportRequest(shortcut), Cbte_nro: number, Id: number + 1000 }),
  })),
];

const shortcutOf = (type: number) =>
  [...Object.values(VOUCHER_KIND_MAP), ...EXPORT_VOUCHER_KINDS].find(({ arcaType }) => arcaType === type)?.shortcut;

interface PendingExtras extends Pick<NewPending, 'contexto' | 'lote'> {
  /** Lo que se suma a la entrada. */
  readonly entrada?: { readonly guardarCliente?: string | true };
}

function pendingFrom(request: SentRequest, { entrada, ...extra }: PendingExtras): NewPending {
  return isBilling(request)
    ? {
        atajo: shortcutOf(request.CbteTipo),
        entrada: { montoTotal: request.ImpTotal, puntoVenta: request.PtoVta, ...entrada },
        origen: 'emision',
        puntoVenta: request.PtoVta,
        receptor: request.DocNro === 0 ? undefined : String(request.DocNro),
        servicio: 'wsfe',
        solicitud: request,
        tipo: request.CbteTipo,
        ...extra,
      }
    : {
        atajo: shortcutOf(request.Cbte_Tipo),
        entrada: { puntoVenta: request.Punto_vta, receptorNombre: request.Cliente, ...entrada },
        origen: 'emision',
        puntoVenta: request.Punto_vta,
        receptor: request.Cliente,
        servicio: 'wsfex',
        solicitud: request,
        tipo: request.Cbte_Tipo,
        ...extra,
      };
}

export const NO_ANSWER = { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' } as const satisfies PendingEvent;
export const HALF_MATCH = {
  hallazgo: { cae: CAE, diferencias: ['date'], fecha: '2026-11-17' },
  hecho: 'dudoso',
} as const satisfies PendingEvent;

/** Registra un hecho que tiene que valer: si no, el test está mal armado. */
export async function mustRecord(store: PendingStore, pending: StoredPending, event: PendingEvent) {
  const outcome = await store.record(pending, event);

  if (outcome.kind !== 'done') {
    throw new Error(`No se pudo registrar ${event.hecho}: ${outcome.kind}`);
  }

  return outcome.pending;
}

export interface SentOptions extends PendingExtras {
  /** Cuánto hace que se mandó. Por defecto, ya no puede estar viajando. */
  readonly agoMs?: number;
  readonly environment?: ArcliEnvironment;
  /** Lo que pasó después de mandarlo, en ese momento. Por defecto, ARCA no contestó. */
  readonly events?: readonly PendingEvent[];
}

/** Una venta que se mandó; con `events: []`, el proceso murió esperando. */
export async function sent(request: SentRequest, options: SentOptions = {}): Promise<StoredPending> {
  const { agoMs = EXPIRED, environment, events = [NO_ANSWER], ...extra } = options;
  const store = queue(agoMs, environment);
  let pending = await store.create(pendingFrom(request, extra));

  for (const event of events) {
    pending = await mustRecord(store, pending, event);
  }

  return pending;
}

/** Una Factura C de $ 1.000 que nunca se mandó: ARCA no contestó antes. */
export const neverSent = (agoMs = 0) =>
  queue(agoMs).create({
    atajo: 'fc',
    entrada: { montoTotal: 1000, puntoVenta: 3 },
    error: { codigo: 'ARCA_UNAVAILABLE', texto: 'ARCA no contesta' },
    fecha: '2026-11-18',
    moneda: 'PES',
    origen: 'cola',
    puntoVenta: 3,
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: 100_000,
  });

/** Otro ARCLI la vuelve a mandar con el mismo número, hace `agoMs`: ya había visto el número libre. */
export async function resend(pending: StoredPending, agoMs = 0): Promise<StoredPending> {
  const store = queue(agoMs);
  const outcome = await store.take(pending, pending.solicitud!);

  if (outcome.kind !== 'done') {
    throw new Error(`No se pudo volver a tomar: ${outcome.kind}`);
  }

  return outcome.pending;
}

/** ARCA tiene un comprobante en el número de `request`: el mismo, o con esos cambios. */
export function inArca(request: SentRequest, changes: Row = {}): void {
  if (isBilling(request)) {
    server.keep('FECAESolicitar', numberOf(request), { ...wsfeRow(request), CodAutorizacion: CAE, ...changes });
  } else {
    server.keep('FEXAuthorize', numberOf(request), { ...exportRow(request), Cae: CAE, ...changes });
  }
}

const QUERIES = ['FECompConsultar', 'FEXGetCMP'];

/** Las consultas de un número que recibió ARCA. */
export const queries = () => server.requests.filter(({ operation }) => QUERIES.includes(operation));

/** ARCA no contesta en `operations` (por defecto, las consultas de un número): corta la conexión, o lo que se pida. */
export const arcaIsDown = (
  operations: readonly string[] = QUERIES,
  behavior: ArcaBehavior = { corta: () => undefined },
) => server.respond((operation) => (operations.includes(operation) ? behavior : undefined));

export interface Run {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** El comando entero, como `index.ts`. Con su propio CUIT, como en su proceso: no cambia el de quien lo lanza. */
export async function run(...args: readonly string[]): Promise<Run> {
  const written = { stderr: '', stdout: '' };
  const spies = (['stdout', 'stderr'] as const).map((name) =>
    vi.spyOn(process[name], 'write').mockImplementation((chunk) => {
      written[name] += String(chunk);

      return true;
    }),
  );
  const argv = ['node', 'arcli', ...args];

  process.exitCode = 0;

  try {
    await withOwnIssuer(undefined, () => createProgram().parseAsync(argv));
  } catch (error) {
    process.exitCode = reportCliError(error, shouldPrintErrorAsJson(argv));
  } finally {
    await finishCut();
    spies.forEach((spy) => spy.mockRestore());
  }

  // Sin el comando también sale con error y sin tocar nada: así ningún test pasa por eso.
  expect(plain(written.stderr), 'falta el comando').not.toMatch(
    /comando desconocido|sobran argumentos|opción desconocida/,
  );

  return { code: Number(process.exitCode ?? 0), ...written };
}

/** El texto sin color ni bordes, con los espacios juntos. */
export const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ');
/** Todo lo que se vio en la terminal. */
export const seen = ({ stderr, stdout }: Run) => plain(`${stdout}\n${stderr}`);

/** Un resultado de `descartar --json`. Las claves van siempre: lo que no hay, en `null`. */
interface DiscardResult {
  readonly cae: string | null;
  readonly id: string;
  readonly mensaje: string;
  readonly motivo: string | null;
  readonly numero: number | null;
  readonly puntoVenta: number | null;
  readonly resultado: 'descartado' | 'sin-descartar' | 'ya-emitido';
  readonly tipoArca: number | null;
}

export interface DiscardJson {
  readonly avisos: readonly string[];
  readonly descartados: number;
  readonly entorno: string;
  readonly resultados: readonly DiscardResult[];
  readonly sinDescartar: number;
  readonly yaEmitidos: number;
}

/** `descartar … --confirmar --json`, como lo corre un script. */
export async function discard(...args: readonly string[]): Promise<{ readonly json: DiscardJson } & Run> {
  const result = await run('pendientes', 'descartar', ...args, '--confirmar', '--json');

  expect(result.stdout, result.stderr).toMatch(/^\s*\{/);

  return { ...result, json: JSON.parse(result.stdout) as DiscardJson };
}

/** Hay una terminal. Contesta la pregunta con `answer`, después de que pase `during`. */
export function answering(answer: boolean | Error, during: () => Promise<unknown> | void = () => undefined): void {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  vi.mocked(confirm).mockImplementation(async () => {
    await during();

    if (answer instanceof Error) {
      throw answer;
    }

    return answer;
  });
}

/**
 * Registra los hooks: carpeta de config, ARCA falso, reloj quieto y sin terminal, por test. Al terminar comprueba que no
 * se mandó ningún comprobante, salvo en los tests que emiten (`emits`).
 */
export function usePendingCommands({ emits = false }: { readonly emits?: boolean } = {}): void {
  const originalTty = [process.stdin.isTTY, process.stdout.isTTY] as const;

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'arcli-pendientes-'));
    vi.stubEnv('ARCLI_CONFIG_DIR', directory);
    server = await startArcaServer({ redirect: true });

    const paths = { cert: join(directory, 'cert.pem'), key: join(directory, 'key.pem') };

    writeFileSync(paths.cert, server.cert);
    writeFileSync(paths.key, server.key);
    config = {};
    writeConfig({
      cert: { produccion: paths.cert, testing: paths.cert },
      consultarPadron: false,
      cuit: CUIT,
      key: { produccion: paths.key, testing: paths.key },
      puntoVentaPorDefecto: 3,
    });
    process.stdin.isTTY = false;
    process.stdout.isTTY = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);

    const { setTimeout: wait } = globalThis;

    // Si vuelve a mirar un número libre, sin esperar de verdad.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms = 0, ...args: []) =>
      wait(callback, ms === VERIFY_RECHECK_MS ? 0 : ms, ...args)) as typeof setTimeout);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();

    if (vi.isMockFunction(confirm)) {
      vi.mocked(confirm).mockReset();
    }

    vi.unstubAllEnvs();
    process.exitCode = 0;
    [process.stdin.isTTY, process.stdout.isTTY] = originalTty;
    await server.stop();
    await removeFolder(directory);
    expect(server.blocked, 'algo intentó salir a la red').toEqual([]);

    if (!emits) {
      expect(server.count('FECAESolicitar') + server.count('FEXAuthorize'), 'nunca se manda de nuevo').toBe(0);
    }
  });
}
