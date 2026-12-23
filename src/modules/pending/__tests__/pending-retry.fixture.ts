import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';

import { formatDateAsArcaDate } from '../../../lib/dates/arca-date';
import { SENDING_EXPIRES_MS, VERIFY_RECHECK_MS } from '../../../lib/time/times';
import { ArcaBillingGateway } from '../../../services/arca/arca-billing.gateway';
import { ArcaClientFactory } from '../../../services/arca/arca-client.factory';
import type { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { ArcaVoucherHistoryGateway } from '../../../services/arca/arca-voucher-history.gateway';
import { openSqlitePendingStore, openSqliteVoucherRecordStore } from '../../../services/data';
import { type ArcaLedger, LAST_NUMBER } from '../../../testing/arca-ledger';
import { type ArcaServer, startArcaServer } from '../../../testing/arca-server';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';
import { removeFolder } from '../../../testing/remove-folder';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import { billingDefaultsFromConfig } from '../../billing/billing.defaults';
import { emitBilling, planBillingEmission } from '../../billing/billing.emission';
import { resolveBillingInputPlan } from '../../billing/billing.input-plan';
import type { BillingJsonInput } from '../../billing/billing.json-input';
import { pendingFromBilling } from '../../billing/billing.pending';
import { previewBilling } from '../../billing/billing.preview';
import type { VoucherRequest } from '../../billing/voucher-request';
import { EXPORT_VOUCHER_KINDS, type ExportVoucherKind, isExportNote } from '../../catalog/export-kinds';
import type { VoucherKindDefinition } from '../../catalog/voucher-kind.types';
import { isFceInvoice, isNote, VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { EmissionInterruption } from '../../emission/emission-interruption';
import type { EmissionOutcome } from '../../emission/emission-outcome';
import { emitExport, type EmitExportOptions, previewExport } from '../../export/export.emission';
import { resolveExportInput } from '../../export/export.input';
import type { ExportJsonInput } from '../../export/export.json-input';
import { pendingFromExport } from '../../export/export.pending';
import type { ExportVoucherPayload } from '../../export/export.types';
import { retryPendings } from '../pending-retry';
import type { RetryItem, RetryOptions, RetryResult } from '../pending-retry.types';
import type { NewPending, PendingEvent, PendingRequest, PendingStore, StoredPending } from '../pending-store';

import { exportRow, type Row, wsfeRow } from './voucher-match.fixtures';

/**
 * Lo común de los tests del reintento: `retryPendings` con las bases SQLite de verdad en una carpeta temporal y el SDK de
 * verdad contra el ARCA falso, que numera y rechaza como la de verdad (`ArcaLedger`). El reloj lo mueve el test. Todos los
 * datos son ficticios.
 *
 * La comprobación que importa está en `ledger().authorizations`: lo que ARCA autorizó, mirado del lado de ARCA.
 */

const CUIT = '20111111112';
const CLIENT_CUIT = 30_709_965_812;
const CBU = '0110599520000012345678';
/** El número que le toca al primero de cada tipo y punto de venta. */
export const NEXT = LAST_NUMBER + 1;
const ASSOCIATED = 12;

/** El martes 17/11/2026 al mediodía en Argentina: cuando se mandaron por primera vez. */
const SENT_AT = Date.parse('2026-11-17T15:00:00.000Z');
export const DAY = 24 * 60 * 60 * 1000;
export const SOLD_ON = '2026-11-17';
export const TODAY = '2026-11-18';

const config = arcliConfigSchema.parse({
  cbu: CBU,
  // Solo tienen que estar: el contexto de `useRetries` ya lleva los PEM.
  cert: { testing: 'cert.pem' },
  consultarPadron: false,
  cuit: CUIT,
  exportacion: { actividad: 620_100 },
  key: { testing: 'key.pem' },
  puntoVentaPorDefecto: 3,
  verificarFce: false,
});
const runtime = { config, cuit: Number(CUIT), environment: 'testing', pointOfSale: 3 } as const;

type Gateways = RetryOptions['gateways'];

let directory = '';
let server: ArcaServer;
let arcaLedger: ArcaLedger;
let gateways: Gateways;
let now = SENT_AT;

const clock = { now: () => new Date(now) };
export const advance = (ms: number) => (now += ms);
export const arca = () => server;
export const ledger = () => arcaLedger;
export const location = () => ({ cuit: CUIT, dataDirectory: directory });
export const arcaGateways = () => gateways;

/** La cola de verdad. Con la base tomada no espera: falla enseguida. */
export const queue = (): PendingStore =>
  openSqlitePendingStore({
    ...location(),
    busyTimeoutMs: 1,
    clock,
    environment: 'testing',
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
    version: '0.0.0-test',
    writeRetry: { budgetMs: 0 },
  });

export const vouchers = () =>
  openSqliteVoucherRecordStore({
    ...location(),
    backups: { enabled: false },
    clock,
    environment: 'testing',
    version: '0.0.0-test',
  });

export const savedVoucher = (cae: string) => findSavedByCae(vouchers(), cae);
export const rows = () => readPendingRows(location());
export const rowOf = (id: string) => rows().find((row) => row.id === id) as PendingRow;
/** `estado`, o `estado (motivo)`, y el número. */
export function stateOf({ id }: StoredPending) {
  const { estado, motivo, numero } = rowOf(id);

  return [motivo ? `${estado} (${motivo})` : estado, numero];
}

/** Una venta de cada comprobante, como entra por `--cargar`. */
export type Sale =
  | {
      readonly entrada: BillingJsonInput;
      readonly kind: VoucherKindDefinition;
      readonly name: string;
      readonly servicio: 'wsfe';
    }
  | {
      readonly entrada: ExportJsonInput;
      readonly kind: ExportVoucherKind;
      readonly name: string;
      readonly servicio: 'wsfex';
    };

function billingSale(kind: VoucherKindDefinition): Sale {
  const { isElectronicCredit, letter, shortcut } = kind;
  const invoice = Object.values(VOUCHER_KIND_MAP).find(
    (other) => other.letter === letter && (isElectronicCredit ? isFceInvoice(other) : other.family === 'factura'),
  );

  return {
    entrada: {
      concepto: 'servicios',
      montoTotal: 1000,
      ...(!isElectronicCredit && letter !== 'a'
        ? { ivaReceptor: 'consumidor-final', tipoDocumento: 'consumidor-final' }
        : {
            ivaReceptor: letter === 'b' ? 'sujeto-exento' : 'responsable-inscripto',
            numeroDocumento: CLIENT_CUIT,
            tipoDocumento: 'cuit',
          }),
      ...(isNote(kind) ? { comprobanteAsociado: { atajo: invoice?.shortcut, numero: ASSOCIATED, puntoVenta: 3 } } : {}),
      ...(isFceInvoice(kind) ? { cbu: CBU, transferencia: 'sca' } : {}),
    },
    kind,
    name: shortcut,
    servicio: 'wsfe',
  };
}

const exportSale = (kind: ExportVoucherKind): Sale => ({
  entrada: {
    codigoMoneda: 'PES',
    descripcion: 'Consultoría',
    montoTotal: 1500,
    paisDestino: 212,
    receptorDomicilio: '123 Main St',
    receptorNombre: 'ACME LLC',
    ...(isExportNote(kind) ? { comprobanteAsociado: { numero: ASSOCIATED, puntoVenta: 3 } } : {}),
  },
  kind,
  name: kind.shortcut,
  servicio: 'wsfex',
});

/** Todos los comprobantes que se emiten: uno nuevo entra solo. */
export const SALES: readonly Sale[] = [
  ...Object.values(VOUCHER_KIND_MAP).map(billingSale),
  ...EXPORT_VOUCHER_KINDS.map(exportSale),
];

export function saleOf(shortcut: string): Sale {
  const sale = SALES.find(({ name }) => name === shortcut);

  if (!sale) {
    throw new Error(`No hay una venta de prueba para ${shortcut}.`);
  }

  return sale;
}

/** Una por servicio: lo que no depende del tipo de comprobante. */
export const SERVICES = [saleOf('fc'), saleOf('fe')] as const;
export const EMISSIONS = { wsfe: 'FECAESolicitar', wsfex: 'FEXAuthorize' } as const;
export const LOOKS = { wsfe: 'FECompConsultar', wsfex: 'FEXGetCMP' } as const;

/** Los datos que comparten las dos entradas. */
interface SaleChanges {
  readonly codigoMoneda?: string;
  readonly fechaComprobante?: string;
  /** Solo la E. */
  readonly fechaPago?: string;
  readonly montoTotal?: number;
  readonly puntoVenta?: number;
}

/** Lo que cambia solo en A, B y C. */
export interface BillingChanges extends SaleChanges {
  readonly concepto?: 'productos' | 'servicios';
  readonly servicioDesde?: string;
  readonly servicioHasta?: string;
  readonly vencimientoPago?: string;
}

/** El pendiente que guarda ARCLI de esa venta al estar por mandarla, con el número que se le dé. */
async function pendingOf(sale: Sale, changes: BillingChanges, number: number): Promise<NewPending> {
  if (sale.servicio === 'wsfe') {
    const plan = resolveBillingInputPlan({
      defaults: billingDefaultsFromConfig(config),
      flags: { emitir: true },
      now: clock.now(),
      shortcut: sale.kind.shortcut,
      source: { ...sale.entrada, ...changes },
    });
    const [item] = await previewBilling({ clock, gateways, plan, runtime });
    const { input, preview } = item!;
    const request: VoucherRequest = { ...preview.payload, CbteDesde: number, CbteHasta: number };

    return pendingFromBilling({ config, input, request });
  }

  const { input } = resolveExportInput({
    emitterCuit: Number(CUIT),
    file: { ...sale.entrada, ...changes },
    flags: { emitir: true },
    now: clock.now(),
    voucherKind: sale.kind,
  });
  const { resolved } = await previewExport({ clock, gateway: gateways.exportation, input, runtime });
  const { Id } = resolved.payload;

  return pendingFromExport(input, {
    ...resolved,
    payload: { ...resolved.payload, Cbte_nro: number, Id: Id + number - NEXT },
  });
}

const NO_ANSWER = { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' } as const;

/** Se mandó y no se sabe: `sin-confirmar`, con su número. Después de esto pasa un día. */
export async function unconfirmed(sale: Sale, changes: BillingChanges = {}, number = NEXT): Promise<StoredPending> {
  const store = queue();
  const { id, intento } = await store.create(await pendingOf(sale, changes, number));

  await store.record({ id, intento }, NO_ANSWER);

  return (await store.find(id))!;
}

/** Nunca se mandó: `sin-enviar`, con su entrada y sin número. La fecha va escrita en la entrada. */
export async function unsent(sale: Sale, changes: BillingChanges = {}): Promise<StoredPending> {
  const pending = await pendingOf(sale, { fechaComprobante: '17/11/2026', ...changes }, NEXT);
  const [, day = '', month = '', year = ''] =
    /^(\d+)\/(\d+)\/(\d+)$/.exec(changes.fechaComprobante ?? '17/11/2026') ?? [];
  const { solicitud, ...rest } = pending as Extract<NewPending, { origen: 'emision' }>;
  const summary =
    'CbteTipo' in solicitud
      ? { moneda: solicitud.MonId, totalCentavos: Math.round(solicitud.ImpTotal * 100) }
      : { moneda: solicitud.Moneda_Id, totalCentavos: Math.round(solicitud.Imp_total * 100) };

  return queue().create({
    ...rest,
    ...summary,
    fecha: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
    origen: 'cola',
  } as NewPending);
}

/** La emite por primera vez, como un comando: el número se pide al emitir y la fila se crea antes de mandar. */
export async function emitFirst(
  sale: Sale,
  changes: EmissionInterruption & Pick<EmitExportOptions, 'pending' | 'seenSales'> = {},
): Promise<EmissionOutcome<unknown>> {
  const common = { clock, pending: queue(), records: vouchers(), ...changes };

  if (sale.servicio === 'wsfe') {
    const plan = resolveBillingInputPlan({
      defaults: billingDefaultsFromConfig(config),
      flags: { emitir: true },
      now: clock.now(),
      shortcut: sale.kind.shortcut,
      source: sale.entrada,
    });
    const items = planBillingEmission(await previewBilling({ clock, gateways, plan, runtime }));

    return emitBilling({
      ...common,
      gateway: gateways.billing,
      history: gateways.history,
      items,
      runtime,
      scope: plan,
    });
  }

  const gateway = gateways.exportation;
  const { input } = resolveExportInput({
    emitterCuit: Number(CUIT),
    file: sale.entrada,
    flags: { emitir: true },
    now: clock.now(),
    voucherKind: sale.kind,
  });
  const preview = await previewExport({ clock, gateway, input, runtime });

  return emitExport({ ...common, ...preview, gateway, history: gateway, input, runtime });
}

/** Un lote de facturas C de esos totales. `beforeNumber`, antes de pedir cada número (desde 1). */
export async function emitBatchOf(
  totals: readonly number[],
  {
    beforeNumber,
    ...changes
  }: Pick<EmissionInterruption, 'shouldStop'> & {
    readonly beforeNumber?: (call: number) => Promise<void> | void;
    readonly pending?: PendingStore;
  } = {},
): Promise<EmissionOutcome<unknown>> {
  const { entrada, kind } = saleOf('fc') as Extract<Sale, { servicio: 'wsfe' }>;
  const plan = resolveBillingInputPlan({
    defaults: billingDefaultsFromConfig(config),
    flags: { emitir: true },
    now: clock.now(),
    shortcut: kind.shortcut,
    source: totals.map((montoTotal) => ({ ...entrada, montoTotal })),
  });
  let calls = 0;

  return emitBilling({
    clock,
    gateway: {
      createVoucher: (request) => gateways.billing.createVoucher(request),
      async getNextVoucherNumber(...args) {
        calls += 1;
        await beforeNumber?.(calls);

        return gateways.billing.getNextVoucherNumber(...args);
      },
    },
    history: gateways.history,
    items: planBillingEmission(await previewBilling({ clock, gateways, plan, runtime })),
    pending: queue(),
    records: vouchers(),
    runtime,
    scope: plan,
    ...changes,
  });
}

/** Los dos puntos de partida de un reintento. */
export const STARTS = [
  { name: 'sin confirmar', start: unconfirmed },
  { name: 'sin enviar', start: unsent },
] as const;

/** Pasa el tiempo hasta el reintento: un día, así la primera solicitud ya no puede estar en curso y hoy es otro día. */
export const nextDay = () => void advance(DAY);
/** Lo justo para que un `enviando` de un proceso muerto se lea `sin-confirmar`. */
export const expire = () => void advance(SENDING_EXPIRES_MS + 1000);

/** Le llega a ARCA esa solicitud, desde otro proceso, y la procesa. */
export async function deliver({ servicio, solicitud }: StoredPending): Promise<void> {
  await (servicio === 'wsfe'
    ? gateways.billing.createVoucher(solicitud as VoucherRequest)
    : gateways.exportation.authorize(solicitud as ExportVoucherPayload));
}

/** Otro programa emitió en ese número: la misma venta con esos cambios. */
export function sellElsewhere(request: PendingRequest, changes: Row, cae = '76000000000001'): void {
  if ('CbteTipo' in request) {
    const { CbteDesde: number, CbteTipo: type, PtoVta: pointOfSale } = request;

    arcaLedger.keep('wsfe', { number, pointOfSale, type }, { ...wsfeRow(request), CodAutorizacion: cae, ...changes });
  } else {
    const { Cbte_nro: number, Cbte_Tipo: type, Punto_vta: pointOfSale } = request;

    arcaLedger.keep('wsfex', { number, pointOfSale, type }, { ...exportRow(request), Cae: cae, ...changes });
  }
}

/** Con otro total es otra venta; con otra fecha coincide a medias. */
export const OTHER_SALE = { Imp_total: 99_999, ImpTotal: 99_999 };
export const HALF_MATCH = { CbteFch: '20261116', Fecha_cbte: '20261116' };

/** ARCA corta la conexión en esas operaciones, sin haberlas procesado. */
export const arcaIsDown = (...operations: readonly string[]) =>
  server.respond((operation) => (operations.includes(operation) ? { corta: () => undefined } : undefined));

/** Lo que hace el test en un paso de la cola. Si lanza o no vuelve, la operación tampoco. */
export interface QueueHooks {
  readonly afterRecord?: (event: PendingEvent) => Promise<void> | void;
  readonly afterTake?: () => Promise<void> | void;
  readonly beforeRecord?: (event: PendingEvent) => Promise<void> | void;
  readonly beforeTake?: () => Promise<void> | void;
}

/** La cola de verdad, con esos pasos en el medio. */
export function hookedQueue(hooks: QueueHooks): PendingStore {
  const store = queue();

  return {
    ...store,
    async record(ref, event) {
      await hooks.beforeRecord?.(event);

      const outcome = await store.record(ref, event);

      await hooks.afterRecord?.(event);

      return outcome;
    },
    async take(ref, solicitud) {
      await hooks.beforeTake?.();

      const outcome = await store.take(ref, solicitud);

      await hooks.afterTake?.();

      return outcome;
    },
  };
}

export interface Retried {
  /** Lo que se le mostró a quien confirma. */
  readonly confirmed: ReadonlyArray<readonly RetryItem[]>;
  readonly results: readonly RetryResult[];
}

/** Las opciones de siempre, confirmando que sí. */
export const retryOptions = (changes: Partial<RetryOptions> = {}): RetryOptions => ({
  clock,
  confirm: async () => true,
  gateways,
  records: vouchers(),
  runtime,
  store: queue(),
  ...changes,
});

/** Reintenta esos pendientes, leídos de nuevo de la cola. */
export async function retry(pendings: readonly StoredPending[], changes: Partial<RetryOptions> = {}): Promise<Retried> {
  const confirmed: Array<readonly RetryItem[]> = [];
  const options = retryOptions(changes);
  const store = queue();
  const stored = await Promise.all(pendings.map(async ({ id }) => (await store.find(id))!));
  const results = await retryPendings(stored, {
    ...options,
    confirm: async (toSend) => {
      confirmed.push(toSend);

      return options.confirm(toSend);
    },
  });

  return { confirmed, results };
}

export async function retryOne(pending: StoredPending, changes: Partial<RetryOptions> = {}): Promise<RetryResult> {
  const { results } = await retry([pending], changes);

  expect(results).toHaveLength(1);

  return results[0]!;
}

/** `emitido`, o `sin-emitir: motivo`. */
export const outcomeOf = (result: RetryResult) =>
  result.kind === 'sin-emitir' ? `${result.kind}: ${result.reason}` : result.kind;

/** Los números que ARCA autorizó, en orden. */
export const authorizedNumbers = () => arcaLedger.authorizations.map(({ number }) => number);

/** Lo que tiene que ser cierto de uno emitido: una sola autorización en ARCA, y su CAE en la fila y en los comprobantes. */
export async function expectIssuedOnce(pending: StoredPending, number = NEXT): Promise<void> {
  expect(authorizedNumbers(), 'autorizaciones en ARCA').toEqual([number]);

  const [{ cae } = { cae: '' }] = arcaLedger.authorizations;

  expect(rowOf(pending.id)).toMatchObject({ cae, estado: 'emitido', numero: number });
  expect(await savedVoucher(cae), 'el comprobante guardado').toMatchObject({ cae, numero: number });
}

/** Registra los hooks: un ARCA por archivo, con la numeración, la carpeta y el reloj de nuevo en cada test. */
export function useRetries(): void {
  let folder = '';

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'arcli-reintentar-'));
    server = await startArcaServer({ redirect: true });

    const context = {
      cert: server.cert,
      cuit: Number(CUIT),
      key: server.key,
      production: false,
      ticketPath: join(folder, 'tickets'),
    };
    const factory = new ArcaClientFactory();
    const client = factory.create({ context });
    const exportation: ArcaExportGateway = factory.createExportGateway({ config, context, environment: 'testing' });
    const notUsed = () => Promise.reject(new Error('Estos tests no lo consultan.'));

    gateways = {
      billing: new ArcaBillingGateway(client),
      exportation,
      fce: { getObligation: notUsed },
      fceRegistry: { getVoucherState: notUsed },
      history: new ArcaVoucherHistoryGateway(client),
      padron: { getTaxpayer: notUsed },
    };
  });

  beforeEach(() => {
    directory = mkdtempSync(join(folder, 'datos-'));
    now = SENT_AT;
    arcaLedger = server.useLedger(() => formatDateAsArcaDate(clock.now()));
    server.respond(() => undefined);

    // El comprobante que ajustan las notas.
    for (const { arcaType, isElectronicCredit, letter } of Object.values(VOUCHER_KIND_MAP)) {
      const identified = isElectronicCredit || letter === 'a';

      arcaLedger.keep(
        'wsfe',
        { number: ASSOCIATED, pointOfSale: 3, type: arcaType },
        {
          CbteDesde: ASSOCIATED,
          CbteFch: '20261101',
          CbteHasta: ASSOCIATED,
          CodAutorizacion: '74000000000012',
          Concepto: 2,
          DocNro: identified ? CLIENT_CUIT : 0,
          DocTipo: identified ? 80 : 99,
          EmisionTipo: 'CAE',
          ImpTotal: 5_000_000,
          MonCotiz: 1,
          MonId: 'PES',
          Resultado: 'A',
        },
      );
    }

    arcaLedger.keep(
      'wsfex',
      { number: ASSOCIATED, pointOfSale: 3, type: 19 },
      {
        Cae: '74000000000012',
        Cbte_nro: ASSOCIATED,
        Cbte_tipo: 19,
        Cliente: 'ACME LLC',
        Domicilio_cliente: '123 Main St',
        Dst_cmp: 212,
        Fecha_cbte: '20261101',
        Id: 12,
        Idioma_cbte: 1,
        Imp_total: 5_000_000,
        Moneda_ctz: 1,
        Moneda_Id: 'PES',
        Punto_vta: 3,
        Resultado: 'A',
        Tipo_expo: 2,
      },
    );

    const { setTimeout: wait } = globalThis;

    // Volver a mirar un número libre, sin esperar de verdad.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms = 0, ...args: []) =>
      wait(callback, ms === VERIFY_RECHECK_MS ? 0 : ms, ...args)) as typeof setTimeout);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(server.blocked, 'algo intentó salir a la red').toEqual([]);
  });

  afterAll(async () => {
    await server.stop();
    await removeFolder(folder);
  });
}
