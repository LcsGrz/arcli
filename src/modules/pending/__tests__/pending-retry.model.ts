import { vi } from 'vitest';

import type { Clock } from '../../../lib/time/clock';
import { SENDING_EXPIRES_MS, VERIFY_RECHECK_MS } from '../../../lib/time/times';
import { readBillingAnswer } from '../../../services/arca/authorization-answer';
import { observedPendingStore } from '../../../testing/pending-stores';
import { billingDefaultsFromConfig } from '../../billing/billing.defaults';
import { emitBilling, planBillingEmission } from '../../billing/billing.emission';
import { resolveBillingInputPlan } from '../../billing/billing.input-plan';
import { pendingFromBilling } from '../../billing/billing.pending';
import { previewBilling } from '../../billing/billing.preview';
import type { VoucherRequest } from '../../billing/voucher-request';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { retryOtherSale } from '../pending-other-sale';
import { retryPendings } from '../pending-retry';
import type { RetryOptions } from '../pending-retry.types';
import type { NewPending, StoredPending } from '../pending-store';

import { readWsfe } from './voucher-match.fixtures';

/**
 * Una persona que carga ventas iguales, a veces la misma dos veces, y las reintenta con la conexión que se corta. El
 * modelo sabe qué venta es cada carga; ARCLI no. Todo en memoria, para recorrer miles de historias, con la emisión y el
 * reintento de verdad.
 *
 * Lo que se afirma se cuenta acá con esa verdad, sin usar ninguna regla de ARCLI: nunca hay más autorizaciones que ventas
 * distintas, y al final cada venta tiene una y nada queda abierto.
 */

const CUIT = '20111111112';
const START = Date.parse('2026-11-17T15:00:00.000Z');
const config = arcliConfigSchema.parse({
  cert: { testing: 'cert.pem' },
  consultarPadron: false,
  cuit: CUIT,
  key: { testing: 'key.pem' },
  puntoVentaPorDefecto: 3,
  verificarFce: false,
});
const runtime = { config, cuit: Number(CUIT), environment: 'testing', pointOfSale: 3 } as const;
/** Una factura C a consumidor final: todas las cargas son iguales. */
const ENTRY = {
  concepto: 'productos',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  tipoDocumento: 'consumidor-final',
} as const;

/** Qué hace la conexión al mandar. `sin número`: ARCA se cae antes de dar el número, y no se manda nada. */
export type Line = 'bien' | 'llega y se corta' | 'no llega' | 'sin número';
export type Label = 'a' | 'b' | 'c';

/** La persona contesta la verdad sobre la emitida que se le muestra, en la dudosa más vieja. */
export type Step =
  | { readonly carga: Label; readonly line: 'pendiente' | Exclude<Line, 'sin número'> }
  | { readonly contesta: Line }
  | { readonly reintenta: 'la más nueva' | 'la más vieja' | 'todas'; readonly line: Line };

export function stepText(step: Step): string {
  if ('carga' in step) {
    return `carga ${step.carga} (${step.line})`;
  }

  return 'contesta' in step ? `contesta (${step.contesta})` : `reintenta ${step.reintenta} (${step.line})`;
}

export const storyText = (steps: readonly Step[]) => steps.map(stepText).join('; ');

const isOpen = ({ estado }: StoredPending) => estado !== 'emitido' && estado !== 'descartado';
const isAsked = ({ estado, motivo }: StoredPending) => estado === 'a-revisar' && motivo === 'dudoso';

/** Volver a mirar un número libre, sin esperar de verdad. */
export function skipRechecks(): void {
  const wait = globalThis.setTimeout;

  vi.stubGlobal('setTimeout', (callback: () => void, ms = 0, ...args: []) =>
    ms === VERIFY_RECHECK_MS ? setImmediate(callback) : wait(callback, ms, ...args),
  );
}

export function createStory() {
  let now = START;
  let line: Line = 'bien';
  /** Después de un corte no se puede consultar hasta el paso siguiente. */
  let isDown = false;
  const clock: Clock = { now: () => new Date(now) };
  const store = observedPendingStore(clock);
  const authorized: Array<{ readonly cae: string; readonly voucher: Promise<IssuedVoucher> }> = [];
  /** Qué venta es cada pendiente. */
  const saleOf = new Map<string, Label>();
  const wasSent = new Set<string>();

  const hangUp = () => new Error('socket hang up');
  const query = <T>(answer: () => T) => (isDown ? Promise.reject(hangUp()) : Promise.resolve(answer()));

  async function createVoucher(request: VoucherRequest) {
    for (const { estado, id } of await store.rows()) {
      if (estado === 'enviando') {
        wasSent.add(id);
      }
    }

    const isNext = request.CbteDesde === authorized.length + 1;
    const cae = String(74_000_000_000_000 + request.CbteDesde);

    if (line !== 'no llega' && isNext) {
      authorized.push({ cae, voucher: readWsfe(request).then((voucher) => ({ ...voucher, cae })) });
    }

    if (line !== 'bien') {
      isDown = true;
      throw hangUp();
    }

    const Resultado = isNext ? 'A' : 'R';

    return readBillingAnswer({
      cae: isNext ? cae : '',
      caeFchVto: isNext ? '20991231' : '',
      response: {
        FeCabResp: { Resultado },
        FeDetResp: {
          FECAEDetResponse: [
            {
              CbteDesde: request.CbteDesde,
              Observaciones: isNext ? undefined : { Obs: [{ Code: 10_016, Msg: 'No es el próximo' }] },
              Resultado,
            },
          ],
        },
      },
    } as unknown as Parameters<typeof readBillingAnswer>[0]);
  }

  const notUsed = () => Promise.reject(new Error('El modelo no lo consulta.'));
  const gateways: RetryOptions['gateways'] = {
    billing: {
      createVoucher,
      getNextVoucherNumber: () =>
        line === 'sin número' ? Promise.reject(hangUp()) : query(() => authorized.length + 1),
      getQuotation: notUsed,
    },
    exportation: undefined as unknown as RetryOptions['gateways']['exportation'],
    fce: { getObligation: notUsed },
    fceRegistry: { getVoucherState: notUsed },
    history: {
      getLastNumber: () => query(() => authorized.length),
      getVoucher: (number) => query(() => authorized[number - 1]?.voucher),
    },
    padron: { getTaxpayer: notUsed },
  };
  const options: RetryOptions = { clock, confirm: async () => true, gateways, runtime, store };

  async function preview() {
    const plan = resolveBillingInputPlan({
      defaults: billingDefaultsFromConfig(config),
      flags: { emitir: true },
      now: clock.now(),
      shortcut: 'fc',
      source: { ...ENTRY, fechaComprobante: '17/11/2026' },
    });

    return { items: await previewBilling({ clock, gateways, plan, runtime }), plan };
  }

  const read = async () => (await store.rows()).toSorted((a, b) => a.creadoEl.localeCompare(b.creadoEl));

  /** Qué venta es la emitida que se le muestra. */
  async function shownSale(cae: string | undefined): Promise<Label> {
    const owner = (await read()).find((row) => row.estado === 'emitido' && row.cae === cae);
    const sale = owner && saleOf.get(owner.id);

    if (!sale) {
      throw new Error(`Se mostró el CAE ${cae}, que no es de ninguna emitida.`);
    }

    return sale;
  }

  /**
   * La deja pendiente sin mandarla. Si ya la había dejado y tampoco se mandó, no es un paso: es lo único que ARCLI no
   * puede saber.
   */
  async function leave(sale: Label): Promise<boolean> {
    const isLeft = ({ id, origen }: StoredPending) => origen === 'cola' && saleOf.get(id) === sale && !wasSent.has(id);

    if ((await read()).some((row) => isOpen(row) && isLeft(row))) {
      return false;
    }

    const [item] = (await preview()).items;
    const { input, preview: ready } = item!;
    const { atajo, contexto, entrada, puntoVenta, receptor, servicio, tipo } = pendingFromBilling({
      config,
      input,
      request: { ...ready.payload, CbteDesde: 1, CbteHasta: 1 },
    });
    const { id } = await store.create({
      atajo,
      contexto,
      entrada,
      fecha: '2026-11-17',
      moneda: 'PES',
      origen: 'cola',
      puntoVenta,
      receptor,
      servicio,
      tipo,
      totalCentavos: 100_000,
    } as NewPending);

    saleOf.set(id, sale);

    return true;
  }

  /** La emite. Si ARCLI la frena mostrando otra, contesta la verdad. */
  async function emit(sale: Label): Promise<boolean> {
    const seenSales: string[] = [];

    for (;;) {
      const before = new Set((await read()).map(({ id }) => id));
      const { items, plan } = await preview();
      const outcome = await emitBilling({
        clock,
        gateway: gateways.billing,
        history: gateways.history,
        items: planBillingEmission(items),
        pending: store,
        runtime,
        scope: plan,
        seenSales,
      });

      for (const { id } of await read()) {
        if (!before.has(id)) {
          saleOf.set(id, sale);
        }
      }

      const repeated = 'error' in outcome ? (outcome.repeated ?? []) : [];

      if (repeated.length === 0) {
        return true;
      }

      for (const { cae, pending } of repeated) {
        if ((await shownSale(cae)) === sale) {
          return true;
        }

        seenSales.push(pending.id);
      }
    }
  }

  async function answer(pending: StoredPending): Promise<void> {
    const isSame = (await shownSale(pending.hallazgo?.cae)) === saleOf.get(pending.id);

    if (!isSame) {
      await retryOtherSale(pending, options);
    } else if ((await store.record(pending, { hecho: 'descartado' })).kind !== 'done') {
      throw new Error('No se pudo descartar.');
    }
  }

  async function run(step: Step): Promise<boolean> {
    const rows = await read();

    if ('carga' in step) {
      // Sabe que esa ya salió: no la carga otra vez.
      if (rows.some(({ estado, id }) => estado === 'emitido' && saleOf.get(id) === step.carga)) {
        return false;
      }

      line = step.line === 'pendiente' ? 'bien' : step.line;

      return step.line === 'pendiente' ? leave(step.carga) : emit(step.carga);
    }

    if ('contesta' in step) {
      const asked = rows.find(isAsked);

      line = step.contesta;
      await (asked && answer(asked));

      return asked !== undefined;
    }

    const open = (await store.list())
      .toSorted((a, b) => a.creadoEl.localeCompare(b.creadoEl))
      .filter((row) => !isAsked(row));
    const chosen = { 'la más nueva': open.slice(-1), 'la más vieja': open.slice(0, 1), todas: open }[step.reintenta];

    line = step.line;
    await retryPendings(chosen, options);

    return chosen.length > 0;
  }

  const sales = () => new Set(saleOf.values());

  function checkNotMore(when: string): void {
    if (authorized.length > sales().size) {
      throw new Error(`${authorized.length} comprobantes para ${sales().size} ventas, ${when}.`);
    }
  }

  return {
    /** `false` si no había nada que hacer, o si es lo que ARCLI no puede saber. */
    async take(step: Step): Promise<boolean> {
      isDown = false;

      const result = await run(step);

      now += 1000;
      checkNotMore(stepText(step));

      return result;
    },
    wait: (ms: number) => void (now += ms),
    /** Con ARCA andando, reintenta y contesta hasta que no queda nada abierto. */
    async end(): Promise<void> {
      isDown = false;

      for (let turn = 0; (await read()).some(isOpen); turn += 1) {
        if (turn === 20) {
          throw new Error(
            `Quedaron abiertas: ${(await read()).filter(isOpen).map(({ estado, id }) => `${saleOf.get(id)} ${estado}`)}.`,
          );
        }

        // Lo que se mandó recién ya no puede llegar.
        now += SENDING_EXPIRES_MS + 1000;
        await run({ line: 'bien', reintenta: 'todas' });
        checkNotMore('al final');

        await run({ contesta: 'bien' });
        checkNotMore('al final');
      }

      const issued = (await read())
        .filter(({ estado }) => estado === 'emitido')
        .map(({ id }) => saleOf.get(id))
        .sort();

      if (authorized.length !== sales().size || String(issued) !== String([...sales()].sort())) {
        throw new Error(`Ventas ${[...sales()].sort()}; emitidas ${issued}; ${authorized.length} en ARCA.`);
      }
    },
  };
}
