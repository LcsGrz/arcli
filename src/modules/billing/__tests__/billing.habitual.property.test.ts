import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { memoryClientStore } from '../../../testing/client-stores';
import { CLIENT_CUIT, companyClient } from '../../clients/__tests__/client-store.fixtures';
import { findClient } from '../../clients/client-actions';
import type { ClientData } from '../../clients/client-store';
import { billingPdfVoucher } from '../../pdf/pdf-generation';
import { DEFAULT_CURRENCY_CODE } from '../billing.constants';
import { isForeignCurrency } from '../billing.currency';
import type { BillingDefaults } from '../billing.defaults';
import type { BillingFlags } from '../billing.input';
import { resolveBillingInputPlan } from '../billing.input-plan';
import type { BillingJsonInput } from '../billing.json-input';
import { ignoredHabitualWarnings, lookupBillingSavedClients } from '../billing.saved-client';
import type { VoucherShortcut } from '../billing.types';
import type { BillingExecutionResult } from '../billing.types.internal';
import { isSameCurrency } from '../currency-codes';

/**
 * Los valores habituales del cliente guardado como capa: flags > `--cargar` > cliente > config, clave por clave, para
 * lo que se le factura casi siempre (concepto, descripción, alícuota, moneda y condición de venta).
 */

const NOW = new Date('2026-12-07T15:00:00Z');
/** Lo emitido, para el PDF: solo importa la entrada. */
const PREVIEW = {
  dryRun: false,
  response: { cae: '75123456789012', status: 'aprobado' },
} as unknown as BillingExecutionResult;

async function inputOf(options: {
  readonly client?: ClientData['valoresPorDefecto'];
  /** Otros datos del cliente guardado (el de siempre es la empresa con alias `loro`). */
  readonly clientData?: Partial<ClientData>;
  readonly defaults?: BillingDefaults;
  readonly file?: BillingJsonInput | readonly BillingJsonInput[];
  readonly flags?: BillingFlags;
  readonly shortcut?: VoucherShortcut;
}) {
  const store = memoryClientStore([companyClient({ ...options.clientData, valoresPorDefecto: options.client })]);
  const flags = { cliente: 'loro', montoTotal: 1000, ...options.flags };
  const savedClients = await lookupBillingSavedClients({
    find: (ref) => findClient(store, ref),
    flags,
    padron: false,
    source: options.file,
  });

  return resolveBillingInputPlan({
    defaults: options.defaults ?? {},
    flags,
    now: NOW,
    savedClients,
    shortcut: options.shortcut ?? 'fa',
    source: options.file,
  });
}

/** Cada clave: sus valores posibles en cada capa (sin definir es que no está). */
const maybe = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });
const concept = fc.constantFrom('productos', 'servicios', 'productos-servicios');
const rate = fc.constantFrom('0', '2.5', '5', '10.5', '21', '27');
const currency = fc.constantFrom('PES', 'DOL', '060');
const text = fc.constantFrom('Contado', 'Cuenta corriente', 'Abono de diciembre', 'Transferencia');

const layer = fc.record({
  alicuotaIva: maybe(rate),
  codigoMoneda: maybe(currency),
  concepto: maybe(concept),
  condicionVenta: maybe(text),
  descripcion: maybe(text),
});

/** Lo que no está no va: `exactOptionalPropertyTypes` y las capas solo llevan lo definido. */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

describe('valores habituales del cliente guardado: precedencia (propiedades)', () => {
  it('cada clave sale del primer nivel que la tiene: flag, archivo, cliente, config', async () => {
    await fc.assert(
      fc.asyncProperty(
        layer,
        layer,
        layer,
        fc.record({ alicuotaIva: maybe(rate), codigoMoneda: maybe(currency), concepto: maybe(concept) }),
        fc.boolean(),
        fc.boolean(),
        async (flags, file, client, config, flagWithoutSale, fileWithoutSale) => {
          // `--sin-condicion-venta` en los flags, o `"condicionVenta": null` en el archivo: dicen que no va.
          const flagSale = flagWithoutSale ? null : flags.condicionVenta;
          const fileSale = fileWithoutSale ? null : file.condicionVenta;
          const concepto = flags.concepto ?? file.concepto ?? client.concepto ?? config.concepto;
          const plan = inputOf({
            client: { abc: defined(client) },
            defaults: defined({
              defaultConcept: config.concepto as BillingDefaults['defaultConcept'],
              defaultCurrencyCode: config.codigoMoneda,
              defaultIvaRate: config.alicuotaIva as BillingDefaults['defaultIvaRate'],
            }),
            file: defined({ ...file, condicionVenta: fileSale }),
            flags: defined({ ...flags, condicionVenta: flagSale }),
          });

          if (concepto === undefined) {
            await expect(plan).rejects.toThrow('Falta el concepto.');

            return;
          }

          const input = (await plan).inputs[0]!;
          const fromClient = {
            concept: flags.concepto === undefined && file.concepto === undefined && client.concepto !== undefined,
            currencyCode:
              flags.codigoMoneda === undefined && file.codigoMoneda === undefined && client.codigoMoneda !== undefined,
            ivaRate:
              flags.alicuotaIva === undefined && file.alicuotaIva === undefined && client.alicuotaIva !== undefined,
            pdfDescription:
              flags.descripcion === undefined && file.descripcion === undefined && client.descripcion !== undefined,
            saleCondition: flagSale === undefined && fileSale === undefined && client.condicionVenta !== undefined,
            // El nombre y el domicilio del cliente: acá nunca se escriben.
            receiverAddress: true,
            receiverName: true,
          };

          expect(input.concept).toBe(concepto);
          expect(input.ivaRate).toBe(flags.alicuotaIva ?? file.alicuotaIva ?? client.alicuotaIva ?? config.alicuotaIva);
          expect(input.currencyCode).toBe(
            flags.codigoMoneda ??
              file.codigoMoneda ??
              client.codigoMoneda ??
              config.codigoMoneda ??
              DEFAULT_CURRENCY_CODE,
          );
          expect(input.pdfDescription).toBe(flags.descripcion ?? file.descripcion ?? client.descripcion);
          expect(input.saleCondition).toBe(
            flagSale !== undefined ? flagSale : fileSale !== undefined ? fileSale : client.condicionVenta,
          );
          expect([...(input.fromSavedClient ?? [])].sort()).toEqual(
            (Object.keys(fromClient) as Array<keyof typeof fromClient>).filter((field) => fromClient[field]).sort(),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('la cotización del archivo sin moneda y la moneda habitual (propiedades)', () => {
  it('la moneda habitual cuenta como un flag: si no es la de la config, la cotización del archivo no va', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('PES', 'DOL', '060'),
        maybe(fc.constantFrom('PES', 'DOL', 'USD', '060')),
        async (config, habitual) => {
          const { inputs } = await inputOf({
            client: { abc: defined({ codigoMoneda: habitual, concepto: 'servicios' }) },
            defaults: { defaultCurrencyCode: config },
            file: { cotizacionMoneda: 1000 },
          });
          const discarded =
            habitual !== undefined && isForeignCurrency({ currencyCode: config }) && !isSameCurrency(habitual, config);

          expect(inputs[0]?.currencyCode).toBe(habitual ?? config);
          expect(inputs[0]?.exchangeRate).toBe(discarded ? undefined : 1000);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('config en dólares, cliente en euros y el archivo con la cotización del dólar: va la oficial del euro', async () => {
    const { inputs } = await inputOf({
      client: { abc: { codigoMoneda: '060', concepto: 'servicios' } },
      defaults: { defaultCurrencyCode: 'DOL', defaultExchangeRate: 900 },
      file: { cotizacionMoneda: 1000 },
    });

    expect(inputs[0]).toMatchObject({ currencyCode: '060', exchangeRate: undefined });
  });
});

describe('valores habituales del cliente guardado: ejemplos', () => {
  it('`fa --cliente loro` sin nada más usa los habituales y no la config', async () => {
    const { inputs } = await inputOf({
      client: { abc: { alicuotaIva: '10.5', codigoMoneda: 'DOL', concepto: 'servicios' } },
      defaults: { defaultConcept: 'productos', defaultCurrencyCode: 'PES', defaultIvaRate: '21' },
    });

    expect(inputs[0]).toMatchObject({ concept: 'servicios', currencyCode: 'DOL', ivaRate: '10.5' });
  });

  it('una cotización escrita va con la moneda habitual; otra moneda escrita la descarta', async () => {
    const client = { abc: { codigoMoneda: 'DOL', concepto: 'servicios' } };

    expect((await inputOf({ client, flags: { cotizacionMoneda: 1000 } })).inputs[0]).toMatchObject({
      currencyCode: 'DOL',
      exchangeRate: 1000,
    });
    expect((await inputOf({ client, file: { codigoMoneda: 'PES' } })).inputs[0]).toMatchObject({
      currencyCode: 'PES',
    });
  });

  it('las alícuotas del archivo pisan la habitual', async () => {
    const { inputs } = await inputOf({
      client: { abc: { alicuotaIva: '10.5', concepto: 'servicios' } },
      file: { alicuotas: [{ monto: 1000, tasa: '21' }] },
    });

    expect(inputs[0]?.ivaRate).toBeUndefined();
    expect(inputs[0]?.ivaRateAmounts).toEqual([{ amount: 1000, rate: '21' }]);
    expect(inputs[0]?.savedClientIgnored).toBeUndefined();
  });

  it('en una C la alícuota habitual no se manda a ARCA y se avisa', async () => {
    const { inputs } = await inputOf({
      client: { abc: { alicuotaIva: '21', concepto: 'servicios' } },
      shortcut: 'fc',
    });
    const input = inputs[0]!;

    expect(input.ivaRate).toBeUndefined();
    expect(input.savedClientIgnored).toEqual(['alicuotaIva']);
    expect(ignoredHabitualWarnings(input)).toEqual([
      'La alícuota habitual del cliente "loro" no se usa: la factura C no discrimina IVA.',
    ]);
  });

  // Sin alias, el aviso nombra al cliente por su documento (como lo escribió quien factura), no por su id interno.
  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin alias, el aviso de la C nombra al cliente por su documento, nunca por el id', async () => {
    const { inputs } = await inputOf({
      client: { abc: { alicuotaIva: '21', concepto: 'servicios' } },
      clientData: { alias: undefined },
      flags: { cliente: CLIENT_CUIT },
      shortcut: 'fc',
    });
    const input = inputs[0]!;

    expect(ignoredHabitualWarnings(input)).toEqual([
      `La alícuota habitual del cliente "${CLIENT_CUIT}" no se usa: la factura C no discrimina IVA.`,
    ]);
  });

  it('en un lote cada comprobante usa los habituales de su cliente', async () => {
    const store = memoryClientStore([
      companyClient({ valoresPorDefecto: { abc: { codigoMoneda: 'DOL', concepto: 'servicios' } } }),
      companyClient({
        alias: 'nandu',
        numeroDocumento: '27222222228',
        valoresPorDefecto: { abc: { concepto: 'productos' } },
      }),
    ]);
    const source = [
      { cliente: 'loro', montoTotal: 100 },
      { cliente: 'nandu', montoTotal: 200 },
    ];
    const savedClients = await lookupBillingSavedClients({
      find: (ref) => findClient(store, ref),
      flags: {},
      padron: false,
      source,
    });
    const { inputs, invalidItems } = resolveBillingInputPlan({
      defaults: {},
      now: NOW,
      savedClients,
      shortcut: 'fa',
      source,
    });

    expect(invalidItems).toEqual([]);

    expect(inputs.map(({ concept, currencyCode }) => ({ concept, currencyCode }))).toEqual([
      { concept: 'servicios', currencyCode: 'DOL' },
      { concept: 'productos', currencyCode: DEFAULT_CURRENCY_CODE },
    ]);
  });

  it('la condición de venta y la descripción habituales van al PDF, por encima de la de la config', async () => {
    const { inputs } = await inputOf({
      client: { abc: { concepto: 'servicios', condicionVenta: 'Contado', descripcion: 'Abono mensual' } },
    });
    const voucher = billingPdfVoucher(PREVIEW, inputs[0]!, { condicionVenta: 'Cuenta corriente' });

    expect(voucher).toMatchObject({ extras: { condicionVenta: 'Contado', descripcion: 'Abono mensual' } });
  });
});
