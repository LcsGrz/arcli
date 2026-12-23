import { describe, expect, it, vi } from 'vitest';

import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, fakeExportGateway } from '../../../testing/arca-gateways';
import { memoryClientStore } from '../../../testing/client-stores';
import { failingVoucherRecordStore, fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { type BillingEmissionItem, emitBilling, type EmitBillingOptions } from '../../billing/billing.emission';
import { billingCommandSchema } from '../../billing/billing.schemas';
import { serializeBillingResult } from '../../billing/billing.serialize';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import type { ClientStore } from '../../clients/client-store';
import type { EmittedClientSave } from '../../clients/client-to-save';
import { describeSavedClientUses } from '../../clients/client-warnings.presenter';
import type { SavedClientLink } from '../../clients/saved-client';
import { type ArcliConfig, arcliConfigSchema } from '../../config/config.schemas';
import { emitExport, previewExport } from '../../export/export.emission';
import { serializeExportResult } from '../../export/export.serialize';
import type { ExportVoucherInput } from '../../export/export.types';
import { LocalDataError } from '../../local-data/local-data-error';
import type { LocalSaveReport } from '../../vouchers/voucher-record-saving';
import type { SaveOutcome, VoucherRecordStore } from '../../vouchers/voucher-record-store';

/**
 * Lo que sigue al CAE, con los mismos casos en las dos familias: avisar que salió, guardar el comprobante, guardar el
 * cliente y anotar el último uso. Nada de eso puede cortar la emisión ni mostrarla como no emitida.
 */

const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };
const CAE = '75123456789042';
const LINK: SavedClientLink = { alias: 'loro', id: 'cliente-1' };
const config = arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 });

interface Scenario {
  readonly abandoned?: Promise<unknown>;
  readonly answer?: 'A' | 'R';
  readonly clients?: ClientStore;
  readonly config?: ArcliConfig;
  readonly onEmitted?: () => Promise<void> | void;
  readonly onSaving?: (saving: boolean) => void;
  /** Cuándo contesta ARCA. */
  readonly onSent?: () => void;
  readonly records?: VoucherRecordStore;
  readonly saveClient?: { readonly alias?: string };
  readonly savedClient?: SavedClientLink;
}

interface Emitted {
  readonly json: Record<string, unknown>;
  readonly outcome: { readonly results: readonly unknown[] };
  readonly result: {
    readonly localRecord?: LocalSaveReport;
    readonly response: { readonly cae: string | null };
    readonly savedClientSave?: EmittedClientSave;
  };
  /** Lo que va a stderr, en orden. */
  readonly stderr: string[];
}

const textsOf = (results: Parameters<typeof describeSavedClientUses>[0]) =>
  describeSavedClientUses(results).map(({ text }) => text);

const billingInput = (extra: Record<string, unknown> = {}) =>
  billingCommandSchema.parse({
    concept: 'servicios',
    documentNumber: 30711111111,
    documentType: 'cuit',
    emit: true,
    ivaCondition: 'responsable-inscripto',
    receiverName: 'ACME LLC',
    shortcut: 'fc',
    totalAmount: 1500,
    ...extra,
  });

const billingAnswerFor = (answer: 'A' | 'R', number = 42) =>
  billingAnswer({
    cae: answer === 'A' ? `751234567890${number}` : '',
    caeFchVto: answer === 'A' ? '20261130' : '',
    response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: number, CbteHasta: number, Resultado: answer }] } },
  });

async function emitC({ answer = 'A', onSent, saveClient, savedClient, ...options }: Scenario): Promise<Emitted> {
  const outcome = await emitBilling({
    ...options,
    clock,
    gateway: fakeBillingGateway({
      createVoucher: async () => {
        onSent?.();

        return billingAnswerFor(answer);
      },
    }),
    // Sin pasar por el esquema: `saveClient` puede ser uno que falla al leerlo.
    items: [{ index: 1, input: { ...billingInput(), saveClient, savedClient }, kind: 'emission', warnings: [] }],
    runtime: { config: options.config ?? config, cuit: 20111111112, environment: 'testing', pointOfSale: 3 },
    scope: { isBatch: false, total: 1 },
  });
  const result = outcome.results[0]!;

  return { json: serializeBillingResult(result), outcome, result, stderr: textsOf(outcome.results) };
}

async function emitE({ answer = 'A', onSent, saveClient, savedClient, ...options }: Scenario): Promise<Emitted> {
  const input: ExportVoucherInput = {
    amount: 1500,
    clientAddress: '123 Main St',
    clientName: 'ACME LLC',
    currencyCode: 'PES',
    destinationCountry: '212',
    emit: true,
    saveClient,
    savedClient,
    voucherKind: EXPORT_VOUCHER_KIND,
  };
  const gateway = fakeExportGateway({
    authorize: async (payload) => {
      onSent?.();

      return exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: answer === 'R' ? { ErrCode: 1500, ErrMsg: 'fecha' } : { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: answer === 'A' ? CAE : '',
            Cbte_nro: payload.Cbte_nro,
            Cbte_tipo: payload.Cbte_Tipo,
            Cuit: 20111111112,
            Fch_cbte: payload.Fecha_cbte,
            Fch_venc_Cae: '20261130',
            Id: payload.Id,
            Motivos_Obs: '',
            Punto_vta: payload.Punto_vta,
            Reproceso: 'N',
            Resultado: answer,
          },
        },
      });
    },
  });
  const runtime = { config, cuit: 20111111112, environment: 'testing' as const };
  const { resolved, warnings } = await previewExport({ clock, gateway, input, runtime });
  const outcome = await emitExport({
    ...options,
    clock,
    gateway,
    input,
    resolved,
    runtime: { ...runtime, config: options.config ?? config },
    warnings,
  });
  const result = outcome.results[0]!;

  return { json: serializeExportResult(result), outcome, result, stderr: textsOf(outcome.results) };
}

const FAMILIES = [
  { emit: emitC, name: 'A, B y C', rememberedCountry: false },
  { emit: emitE, name: 'E', rememberedCountry: true },
];

/** Las dos bases, que anotan en `calls` lo que escriben. */
function loggedStores(calls: string[]) {
  // El cliente guardado, del exterior y sin el nombre del país: la E se lo suma.
  const clients = memoryClientStore([{ alias: 'loro', nombre: 'Loro SA', pais: 212 }]);
  const records = fakeVoucherRecordStore();

  return {
    clients: {
      ...clients,
      create: async (data) => {
        calls.push('crear cliente');

        return clients.create(data);
      },
      touch: async (id) => {
        calls.push(`usar ${id}`);
        await clients.touch(id);
      },
      update: async (...change) => {
        calls.push('guardar país');

        return clients.update(...change);
      },
    } satisfies ClientStore,
    records: {
      ...records,
      linkClient: async (cae, id) => {
        calls.push('vincular');

        return records.linkClient(cae, id);
      },
      save: async (record) => {
        calls.push('guardar comprobante');

        return records.save(record);
      },
    } satisfies VoucherRecordStore,
  };
}

/** Una promesa que se resuelve cuando el test quiere: Ctrl+C. */
function ctrlC() {
  let press: () => void = () => undefined;
  const abandoned = new Promise<void>((resolve) => {
    press = resolve;
  });

  return { abandoned, press };
}

const failing = (message: string) => async (): Promise<never> => {
  throw new Error(message);
};
const never = () => new Promise<never>(() => undefined);

const VOUCHER_NOT_SAVED =
  'No se guardó el receptor como cliente: el comprobante no quedó guardado en esta computadora y no hay con qué vincularlo. Lo emitido no cambia.';

describe.each(FAMILIES)('después del CAE: $name', ({ emit, rememberedCountry }) => {
  describe('el orden', () => {
    /** Avisa con demora: lo que sigue la tiene que esperar. */
    const slowNotice = (calls: string[]) => async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      calls.push('avisar');
    };

    it('avisa que salió antes de guardar nada; después el comprobante y el cliente', async () => {
      const calls: string[] = [];

      await emit({
        ...loggedStores(calls),
        onEmitted: slowNotice(calls),
        onSent: () => calls.push('ARCA'),
        saveClient: {},
      });

      expect(calls).toEqual(['ARCA', 'avisar', 'guardar comprobante', 'crear cliente', 'vincular', 'usar cliente-2']);
    });

    it('con un cliente guardado, el último uso va después del comprobante y, en la E, el país al final', async () => {
      const calls: string[] = [];

      await emit({ ...loggedStores(calls), onEmitted: slowNotice(calls), savedClient: LINK });

      expect(calls).toEqual([
        'avisar',
        'guardar comprobante',
        'usar cliente-1',
        ...(rememberedCountry ? ['guardar país'] : []),
      ]);
    });

    // La entrada no deja pedir las dos cosas: acá, para fijar cuál va primero.
    it('guardar el cliente va antes que el último uso del guardado', async () => {
      const calls: string[] = [];

      await emit({ ...loggedStores(calls), saveClient: {}, savedClient: LINK });

      expect(calls.filter((call) => call.startsWith('usar'))).toEqual(['usar cliente-2', 'usar cliente-1']);
    });
  });

  describe('la emisión sale igual, con su CAE y el aviso que corresponde', () => {
    const throwing = {
      get alias(): string {
        throw new Error('armador roto');
      },
    };
    const saved = { guardado: true };

    it.each<{
      readonly client?: Record<string, unknown>;
      readonly local?: unknown;
      readonly name: string;
      readonly options: () => Scenario;
      readonly stderr?: readonly string[];
    }>([
      {
        client: { alias: 'acme', id: 'cliente-1', nuevo: true },
        local: saved,
        name: 'todo bien',
        options: () => ({
          clients: memoryClientStore(),
          records: fakeVoucherRecordStore(),
          saveClient: { alias: 'acme' },
        }),
      },
      {
        local: saved,
        name: 'falla el aviso de que salió',
        options: () => ({ onEmitted: failing('sin salida'), records: fakeVoucherRecordStore() }),
      },
      {
        local: { guardado: false, motivo: 'solo-lectura' },
        name: 'falla la base de comprobantes',
        options: () => ({
          clients: memoryClientStore(),
          records: failingVoucherRecordStore('read-only'),
          saveClient: {},
        }),
        stderr: [VOUCHER_NOT_SAVED],
      },
      {
        local: saved,
        name: 'falla guardar el cliente',
        options: () => ({
          clients: { ...memoryClientStore(), create: failing('disk I/O error') },
          records: fakeVoucherRecordStore(),
          saveClient: {},
        }),
        stderr: ['No se pudo guardar el cliente (disk I/O error): lo emitido no cambia.'],
      },
      {
        client: { alias: 'loro', id: 'cliente-1' },
        local: saved,
        name: 'falla el último uso',
        options: () => ({
          clients: { ...memoryClientStore(), touch: failing('disk I/O error') },
          records: fakeVoucherRecordStore(),
          savedClient: LINK,
        }),
        stderr: ['No se pudo anotar el último uso del cliente loro (disk I/O error): lo emitido no cambia.'],
      },
      {
        client: { alias: 'loro', id: 'cliente-1' },
        local: { guardado: false, motivo: 'inesperado' },
        name: 'no se puede armar lo que se guarda del comprobante',
        options: () => ({
          clients: memoryClientStore([{ alias: 'loro', nombre: 'Loro SA' }]),
          config: Object.defineProperty({ ...config }, 'emisor', { get: () => throwing.alias }),
          records: fakeVoucherRecordStore(),
          savedClient: LINK,
        }),
      },
      {
        local: saved,
        name: 'no se puede armar el cliente',
        options: () => ({
          clients: memoryClientStore(),
          records: fakeVoucherRecordStore(),
          saveClient: throwing,
        }),
        stderr: ['No se pudo guardar el cliente (armador roto): lo emitido no cambia.'],
      },
    ])('$name', async ({ client, local, options, stderr = [] }) => {
      const plain = await emit({});
      const emitted = await emit(options());

      expect(emitted.outcome).not.toHaveProperty('error');
      expect(emitted.result.response.cae).toBe(CAE);
      expect(emitted.stderr).toEqual(stderr);
      expect(emitted.json).toEqual({
        ...plain.json,
        guardadoLocal: local,
        ...(client && { clienteGuardado: client }),
      });
      // `toEqual` no mira el orden de las claves, que es contrato.
      expect(Object.keys(emitted.json).filter((key) => key !== 'clienteGuardado')).toEqual(Object.keys(plain.json));
    });

    it.each([
      ['guardar el receptor', { saveClient: {} }],
      ['un cliente guardado', { savedClient: LINK }],
    ])('rechazado, con %s: avisa el rechazo y no guarda ni anota nada', async (_name, input) => {
      const calls: string[] = [];
      const onEmitted = vi.fn();
      const { json, outcome, result, stderr } = await emit({
        ...loggedStores(calls),
        ...input,
        answer: 'R',
        onEmitted,
      });

      expect(onEmitted).toHaveBeenCalledTimes(1);
      expect(calls).toEqual([]);
      expect(outcome).not.toHaveProperty('error');
      expect(json).toMatchObject({ cae: null, estado: 'rechazado', guardadoLocal: null });
      expect(result).not.toHaveProperty('localRecord');
      expect(result).not.toHaveProperty('savedClientSave');
      expect(stderr).toEqual([]);
    });
  });

  describe('el cliente se guarda solo si el comprobante quedó guardado', () => {
    const answering = (outcome: SaveOutcome) => fakeVoucherRecordStore(() => outcome);

    it.each([
      ['guardado', answering({ kind: 'saved' })],
      ['ya estaba', answering({ kind: 'already-saved' })],
    ])('%s: guarda el cliente', async (_name, records) => {
      const { result } = await emit({ clients: memoryClientStore(), records, saveClient: {} });

      expect(result.savedClientSave?.result.kind).toBe('created');
    });

    it.each([
      ['la base falla', failingVoucherRecordStore('damaged')],
      [
        'ese CAE ya estaba con otro número',
        answering({ kind: 'cae-on-other-number', saved: { numero: 7, puntoVenta: 3, tipo: 11 } }),
      ],
      ['no hay base', undefined],
    ])('%s: no lo guarda', async (_name, records) => {
      const clients = memoryClientStore();
      const { json, result, stderr } = await emit({ clients, records, saveClient: {} });

      expect(clients.calls).toEqual([]);
      expect(result.savedClientSave).toEqual({ result: { kind: 'voucher-not-saved' } });
      expect(json).not.toHaveProperty('clienteGuardado');
      expect(stderr).toEqual([VOUCHER_NOT_SAVED]);
    });
  });

  describe('Ctrl+C mientras guarda: se deja de esperar y sigue emitido', () => {
    it('el comprobante: queda interrumpido y el cliente no se guarda', async () => {
      const { abandoned, press } = ctrlC();
      const clients = memoryClientStore();
      const records = fakeVoucherRecordStore(() => {
        press();

        return never();
      });
      const { outcome, result } = await emit({ abandoned, clients, records, saveClient: {} });

      expect(outcome).not.toHaveProperty('error');
      expect(result.response.cae).toBe(CAE);
      expect(result.localRecord).toEqual({ kind: 'failed', reason: 'interrupted' });
      expect(result.savedClientSave).toEqual({ result: { kind: 'voucher-not-saved' } });
      expect(clients.calls).toEqual([]);
    });

    it('el cliente: el comprobante ya quedó guardado y se avisa', async () => {
      const { abandoned, press } = ctrlC();
      const create = () => {
        press();

        return never();
      };
      const { outcome, result, stderr } = await emit({
        abandoned,
        clients: { ...memoryClientStore(), create },
        records: fakeVoucherRecordStore(),
        saveClient: {},
      });

      expect(outcome).not.toHaveProperty('error');
      expect(result.response.cae).toBe(CAE);
      expect(result.localRecord).toEqual({ kind: 'saved' });
      expect(stderr).toEqual([
        'No se pudo guardar el cliente (se dejó de esperar a la base de clientes): lo emitido no cambia.',
      ]);
    });

    it('avisa cuándo empieza y termina cada espera, para que Ctrl+C diga que ARCA ya contestó', async () => {
      const waits: string[] = [];

      await emit({
        ...loggedStores(waits),
        onSaving: (saving) => waits.push(saving ? 'empieza' : 'termina'),
        saveClient: {},
      });

      expect(waits).toEqual([
        'empieza',
        'guardar comprobante',
        'termina',
        'empieza',
        'crear cliente',
        'vincular',
        'usar cliente-2',
        'termina',
      ]);
    });
  });
});

it('E: el último uso y el país fallan juntos: cada uno con su aviso, en ese orden', async () => {
  const stores = loggedStores([]);
  const { outcome, stderr } = await emitE({
    clients: { ...stores.clients, touch: failing('uno'), update: failing('dos') },
    savedClient: LINK,
  });

  expect(outcome).not.toHaveProperty('error');
  expect(stderr).toEqual([
    'No se pudo anotar el último uso del cliente loro (uno): lo emitido no cambia.',
    'No se pudo guardar el nombre del país en el cliente loro (dos): lo emitido no cambia.',
  ]);
});

describe('un lote de A, B y C: cada aviso en su comprobante', () => {
  type Extra = Partial<ReturnType<typeof billingInput>>;

  /** Emite las entradas en orden; las de `rejected` (por posición), rechazadas. */
  function emitLote(
    inputs: ReadonlyArray<Extra | 'preview'>,
    options: Pick<EmitBillingOptions, 'clients' | 'records'>,
    rejected: readonly number[] = [],
  ) {
    let next = 42;
    const answers = inputs.flatMap((input, position) =>
      input === 'preview' ? [] : [rejected.includes(position) ? ('R' as const) : ('A' as const)],
    );
    const items = inputs.map((input, position): BillingEmissionItem => {
      const index = position + 1;

      return input === 'preview'
        ? { index, kind: 'preview', result: PREVIEW }
        : { index, input: { ...billingInput(), ...input }, kind: 'emission', warnings: [`aviso ${index}`] };
    });

    return emitBilling({
      ...options,
      clock,
      gateway: fakeBillingGateway({
        createVoucher: async () => {
          const answer = answers.shift()!;
          const number = next;

          next += answer === 'A' ? 1 : 0;

          return billingAnswerFor(answer, number);
        },
        getNextVoucherNumber: async () => next,
      }),
      items,
      loteId: 'lote-1',
      runtime: { config, cuit: 20111111112, environment: 'testing', pointOfSale: 3 },
      scope: { isBatch: true, total: inputs.length },
    });
  }

  const PREVIEW = { dryRun: true, warnings: ['vista previa'] } as unknown as Extract<
    BillingEmissionItem,
    { kind: 'preview' }
  >['result'];

  it('guardado, vista previa, salteado, rechazado y con un cliente guardado', async () => {
    const records = fakeVoucherRecordStore();
    const clients = memoryClientStore([{ alias: 'loro', nombre: 'Loro SA' }]);
    const touch = async (id: string) => (id === LINK.id ? failing('disk I/O error')() : undefined);
    const { results, ...rest } = await emitLote(
      [
        { saveClient: {} },
        'preview',
        { saveClientSkipped: 'consumidor-final' },
        { saveClientSkipped: 'consumidor-final' },
        { savedClient: LINK },
      ],
      { clients: { ...clients, touch }, records },
      [3],
    );
    const skipNotice = expect.stringContaining('consumidor final') as string;

    expect(rest).toEqual({});
    expect(results[1]).toBe(PREVIEW);
    expect(results.map(({ warnings }) => warnings)).toEqual([
      ['aviso 1'],
      ['vista previa'],
      ['aviso 3', skipNotice],
      ['aviso 4'],
      ['aviso 5'],
    ]);
    expect(results.map(({ localRecord }) => localRecord?.kind)).toEqual([
      'saved',
      undefined,
      'saved',
      undefined,
      'saved',
    ]);
    expect(results.map(({ savedClient }) => savedClient)).toEqual([
      { id: 'cliente-2', nuevo: true },
      undefined,
      undefined,
      undefined,
      LINK,
    ]);
    expect(results.map(({ savedClientSkipped }) => savedClientSkipped)).toEqual([
      undefined,
      undefined,
      'consumidor-final',
      undefined,
      undefined,
    ]);
    expect(textsOf(results)).toEqual([
      expect.stringMatching(/^fc 43: .*consumidor final/),
      'No se pudo anotar el último uso del cliente loro (disk I/O error): lo emitido no cambia.',
    ]);
    expect(records.saved.map(({ loteId }) => loteId)).toEqual(['lote-1', 'lote-1', 'lote-1']);
  });

  it('con la base de clientes tomada no se vuelve a esperar por los que siguen', async () => {
    const create = vi.fn(async (): Promise<never> => {
      throw new LocalDataError('locked', 'tomada');
    });
    const { results } = await emitLote([{ saveClient: {} }, { saveClient: {} }], {
      clients: { ...memoryClientStore(), create },
      records: fakeVoucherRecordStore(),
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(results.map(({ savedClientSave }) => savedClientSave?.result.kind)).toEqual(['failed', 'skipped']);
    expect(results.map(({ localRecord }) => localRecord?.kind)).toEqual(['saved', 'saved']);
  });
});
