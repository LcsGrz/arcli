import { vi } from 'vitest';

import type { Clock } from '../../../lib/time/clock';
import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, fakeExportGateway } from '../../../testing/arca-gateways';
import type { ObservedPendingStore } from '../../../testing/pending-stores';
import { emitBilling, type EmitBillingOptions, planBillingEmission } from '../../billing/billing.emission';
import { previewBilling } from '../../billing/billing.preview';
import { billingCommandSchema } from '../../billing/billing.schemas';
import type { VoucherRequest } from '../../billing/voucher-request';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { EmissionInterruption } from '../../emission/emission-interruption';
import { emitExport, type EmitExportOptions, previewExport } from '../../export/export.emission';
import type { ExportGateway } from '../../export/export.gateway';
import type { VoucherHistoryGateway } from '../../vouchers/voucher-history';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import type { PendingStore } from '../pending-store';

import { exportLookup, isTaken, type LookOptions, wsfeLookup } from './number-lookup.fixture';

/**
 * Lo común de los tests de la cola al emitir: facturas C (de a una o en lote) y una Factura E por el núcleo, con un ARCA
 * falso que contesta, rechaza o corta, y que después contesta la consulta del número (`looks`).
 */

export const START = Date.parse('2026-11-18T15:00:00.000Z');
export const SECOND = 1000;

/** El reloj de la emisión y de la cola: avanza solo si el test lo mueve. */
export function testClock() {
  let now = START;

  return { advance: (ms: number) => (now += ms), now: () => new Date(now) };
}

/** Lo que contesta ARCA; `corte` e `ilegible` son una emisión sin confirmar. */
type Answer = 'A' | 'corte' | 'ilegible' | 'R';

/** Sin `looks`, no hay con qué consultar el número. */
export interface EmitOptions extends EmissionInterruption, LookOptions {
  /** Por comprobante, en orden. Por defecto, con CAE. */
  readonly answers?: readonly Answer[];
  readonly clock: Clock;
  /** Al anotar un resultado, con CAE o rechazado. */
  readonly onEmitted?: () => void;
  /** ARCA ya recibió la solicitud y todavía no contestó. */
  readonly onReceived?: (request: object) => Promise<void> | void;
  readonly pending?: PendingStore;
  readonly records?: VoucherRecordStore;
}

const CUIT = 20111111112;
export const caeOf = (numero: number) => `751234567890${String(numero).padStart(2, '0')}`;

function failIfUnconfirmed(answer: Answer): void {
  if (answer === 'corte') {
    throw new Error('socket hang up');
  }

  if (answer === 'ilegible') {
    throw new TypeError("Cannot read properties of undefined (reading 'FeDetResp')");
  }
}

interface BatchOptions extends EmitOptions {
  readonly count?: number;
  readonly getNumber?: () => Promise<number>;
  /** Con CUIT. Por defecto, consumidor final sin identificar. */
  readonly identified?: boolean;
  /** El lote de la cola: el `loteId` de la emisión. Sin él, uno suelto. */
  readonly loteId?: string;
  /** Los lugares, desde 1, que quedan en vista previa. */
  readonly previews?: readonly number[];
}

/** Facturas C de $ 1.000, $ 2.000, etc., desde el número 42. */
export async function emitInvoices(options: BatchOptions) {
  const {
    answers = [],
    clock,
    count = 1,
    getNumber,
    identified,
    loteId,
    looks,
    onLook,
    onReceived,
    ...others
  } = options;
  const { pending, previews = [], ...rest } = others;
  const runtime = {
    config: { emisor: {}, verificarFce: false },
    cuit: CUIT,
    environment: 'testing' as const,
    pointOfSale: 3,
  };
  const inputs = Array.from({ length: count }, (_, position) =>
    billingCommandSchema.parse({
      concept: 'servicios',
      ...(identified ? { documentNumber: 30709965812, documentType: 'cuit' } : { documentType: 'consumidor-final' }),
      emit: !previews.includes(position + 1),
      ivaCondition: identified ? 'responsable-inscripto' : 'consumidor-final',
      shortcut: 'fc',
      totalAmount: 1000 * (position + 1),
    }),
  );
  const plan = {
    inputIndexes: inputs.map((_input, position) => position + 1),
    inputs,
    invalidItems: [],
    isBatch: loteId !== undefined,
    total: count,
  };
  const items = await previewBilling({
    clock,
    gateways: {
      billing: { getQuotation: vi.fn() },
      fce: { getObligation: vi.fn() } as never,
      fceRegistry: { getVoucherState: vi.fn() },
      history: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
      padron: { getTaxpayer: vi.fn() },
    },
    plan,
    runtime,
  });
  const steps = [...answers];
  let next = 42;
  let sent: VoucherRequest | undefined;
  const getVoucher = wsfeLookup(
    { looks, onLook },
    () => sent!,
    (number) => ({ CodAutorizacion: caeOf(number) }),
  );
  const emission: EmitBillingOptions & { readonly history?: Pick<VoucherHistoryGateway, 'getVoucher'> } = {
    ...rest,
    clock,
    gateway: fakeBillingGateway({
      createVoucher: async (request) => {
        const answer = steps.shift() ?? 'A';
        const numero = request.CbteDesde;

        sent = request;
        await onReceived?.(request);
        next += answer !== 'A' && answer !== 'R' && isTaken(looks) ? 1 : 0;
        failIfUnconfirmed(answer);
        next += answer === 'A' ? 1 : 0;

        return billingAnswer({
          cae: answer === 'A' ? caeOf(numero) : '',
          caeFchVto: answer === 'A' ? '20261130' : '',
          response: {
            FeDetResp: {
              FECAEDetResponse: [
                {
                  CbteDesde: numero,
                  CbteHasta: numero,
                  ...(answer === 'R' ? { Observaciones: { Obs: [{ Code: 10016, Msg: 'Fecha fuera de rango' }] } } : {}),
                  Resultado: answer,
                },
              ],
            },
          },
        });
      },
      getNextVoucherNumber: getNumber ?? (async () => next),
    }),
    history: looks && { getVoucher },
    items: planBillingEmission(items),
    loteId,
    pending,
    runtime,
    scope: plan,
  };

  return emitBilling(emission);
}

/** Una Factura E: número 42, solicitud 8. */
export async function emitExportInvoice({
  answers = [],
  clientName = 'ACME LLC',
  clock,
  looks,
  onLook,
  onReceived,
  ...rest
}: EmitOptions & { readonly clientName?: string }) {
  const [answer = 'A'] = answers;
  const runtime = {
    config: arcliConfigSchema.parse({ cuit: String(CUIT), puntoVentaPorDefecto: 3 }),
    cuit: CUIT,
    environment: 'testing' as const,
  };
  const input = {
    amount: 1500,
    clientAddress: '123 Main St',
    clientName,
    currencyCode: 'PES',
    destinationCountry: '212',
    emit: true,
    voucherKind: EXPORT_VOUCHER_KIND,
  };
  const gateway = fakeExportGateway({
    authorize: async (request) => {
      await onReceived?.(request);
      failIfUnconfirmed(answer);

      return exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: answer === 'R' ? { ErrCode: 1535, ErrMsg: 'Fecha fuera de rango' } : { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: answer === 'A' ? caeOf(request.Cbte_nro) : '',
            Cbte_nro: request.Cbte_nro,
            Cbte_tipo: request.Cbte_Tipo,
            Cuit: CUIT,
            Fch_cbte: request.Fecha_cbte,
            Fch_venc_Cae: answer === 'A' ? '20261130' : '',
            Id: request.Id,
            Motivos_Obs: '',
            Punto_vta: request.Punto_vta,
            Reproceso: 'N',
            Resultado: answer,
          },
        },
      });
    },
    getLastVoucherNumber: async () => 41,
  });
  const { resolved, warnings } = await previewExport({ clock, gateway, input, runtime });

  const getVoucher = exportLookup(
    { looks, onLook },
    () => resolved.payload,
    (number) => ({ Cae: caeOf(number) }),
  );
  const emission: EmitExportOptions & { readonly history?: Pick<ExportGateway, 'getVoucher'> } = {
    ...rest,
    clock,
    gateway,
    history: looks && { ...gateway, getVoucher },
    input,
    resolved,
    runtime,
    warnings,
  };

  return emitExport(emission);
}

export const FAMILIES = [
  {
    emit: (options: EmitOptions) => emitInvoices(options),
    name: 'A, B y C',
    rejection: '10016',
    row: {
      atajo: 'fc',
      entrada: { concepto: 'servicios', montoTotal: 1000 },
      servicio: 'wsfe',
      tipo: 11,
      totalCentavos: 100_000,
    },
  },
  {
    emit: emitExportInvoice,
    name: 'la E',
    rejection: '1535',
    row: {
      atajo: 'fe',
      entrada: { receptorNombre: 'ACME LLC' },
      idSolicitud: 8,
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 150_000,
    },
  },
] as const;

/** Lo que se le dice a la persona, o a quien lee el `--json`: el mensaje y la sugerencia. */
export function errorText(outcome: object): string {
  const { message = '', suggestion = '' } = ('error' in outcome ? outcome.error : {}) as {
    readonly message?: string;
    readonly suggestion?: string;
  };

  return `${message} ${suggestion}`;
}

export const states = async (pending: ObservedPendingStore) =>
  (await pending.rows()).map(({ estado, motivo }) => (motivo ? `${estado} (${motivo})` : estado));
