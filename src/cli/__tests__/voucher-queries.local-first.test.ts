import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';
import { recordFromExportIssuedVoucher, recordFromIssuedVoucher } from '../../modules/vouchers/voucher-record.mapping';
import type { VoucherRecord, VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import type { ArcaClient as Arca } from '../../services/arca/arca-client.factory';
import { ArcaExportGateway } from '../../services/arca/arca-export.gateway';
import { loadArcaProfile } from '../../services/arca/arca-profile.loader';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { openSqliteVoucherRecordStore } from '../../services/data';
import { stripAnsi } from '../../ui';
import { createArcaQuery, createExportQuery } from '../arca-query';
import { resolveArcaRuntime } from '../arca-runtime';
import { outputState } from '../closed-output';
import { reportCliError, reportOutputFailure } from '../error-output';
import { createProgram } from '../program';

import { PROFILE_CUIT } from './arca-profile.fixture';
import { CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

/**
 * Tests primero de LIBRO-1 PR 3a (docs/backlog/diseno-libro-1.md, 2.4 y 2.5; diseno-arq-12.md, decisiones 3, 5, 7 a 10):
 * `consultar` y `ultimos` leen primero lo guardado en esta computadora. Entra por el CLI entero, con la config real en
 * una carpeta temporal, el SDK de ARCA falso y la base real (SQLite) en `datos/` de esa carpeta. Lo guardado se precarga
 * con el store del index, con el mapeo de lo que trae ARCA: así lo local y lo de ARCA son el mismo comprobante.
 */

const log = vi.hoisted(() => [] as string[]);

/** Las operaciones del store que abre el CLI, y las que fallan a propósito. */
const storeSpy = vi.hoisted(() => ({
  calls: [] as Array<{ readonly args: unknown[]; readonly method: string }>,
  faults: {} as Partial<Record<string, Error>>,
  /** Las operaciones que encuentran la base tomada: avisan que esperan (`onWaiting`) antes de seguir. */
  waits: [] as string[],
}));

/** Los textos de cada spinner, el del principio y los que se le cambian, y cuándo para. */
const spinnerLog = vi.hoisted(() => [] as string[]);

vi.mock('ora', () => ({
  default: ({ text }: { text: string }) => {
    let current = text;
    const spinner = {
      start: () => {
        spinnerLog.push(`gira: ${current}`);

        return spinner;
      },
      stop: () => {
        spinnerLog.push('para');

        return spinner;
      },
      get text() {
        return current;
      },
      set text(next: string) {
        current = next;
        spinnerLog.push(`texto: ${next}`);
      },
    };

    return spinner;
  },
}));

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

// La base real, con cada operación anotada y la falla que pida el test.
vi.mock('../../services/data', async (original) => {
  const actual = await original<typeof import('../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) => {
      const store = actual.openSqliteVoucherRecordStore(options);

      return new Proxy(store, {
        get(target, property, receiver) {
          const value = Reflect.get(target, property, receiver) as unknown;

          if (typeof value !== 'function' || typeof property !== 'string') {
            return value;
          }

          return async (...args: unknown[]) => {
            storeSpy.calls.push({ args, method: property });

            if (storeSpy.waits.includes(property)) {
              options.onWaiting?.();
            }

            const fault = storeSpy.faults[property];

            if (fault) {
              throw fault;
            }

            return (value as (...values: unknown[]) => Promise<unknown>).apply(target, args);
          };
        },
      });
    },
  };
});

// Lo que lee el certificado: se cuenta si se llamó, y hace lo de siempre.
vi.mock('../arca-query', async (original) => {
  const actual = await original<typeof import('../arca-query')>();

  return {
    ...actual,
    createArcaQuery: vi.fn(actual.createArcaQuery),
    createExportQuery: vi.fn(actual.createExportQuery),
  };
});
vi.mock('../arca-runtime', async (original) => {
  const actual = await original<typeof import('../arca-runtime')>();

  return { ...actual, resolveArcaRuntime: vi.fn(actual.resolveArcaRuntime) };
});
vi.mock('../../services/arca/arca-profile.loader', async (original) => {
  const actual = await original<typeof import('../../services/arca/arca-profile.loader')>();

  return { ...actual, loadArcaProfile: vi.fn(actual.loadArcaProfile) };
});

const profile = useClockFixture();

/** Cuándo se guardó lo precargado: las 12:00 del 18/11 en Argentina. */
const SAVED_AT = '2026-11-18T15:00:00.000Z';
const SAVED_LINE = 'Guardado en esta computadora el 18/11';

const POINT_OF_SALE = 3;
const LAST_NUMBER = 41;
const TYPES = { fc: 11, fe: 19 } as const;

type Service = keyof typeof TYPES;

const SERVICES: readonly Service[] = ['fc', 'fe'];

/** Un CAE de 14 dígitos distinto por número: con uno solo, guardar varios sería "el CAE ya está con otro número". */
const caeOf = (number: number) => `7600000000${String(number).padStart(4, '0')}`;

interface ArcaAnswers {
  /** `EmisionTipo` de A/B/C; `null`, sin informarlo. */
  readonly emissionType?: 'CAE' | 'CAEA' | null;
  readonly unreadable?: readonly number[];
}

/** Una Factura C aprobada con todo el detalle que muestra `consultar`. */
function wsfeRow(number: number, emissionType: ArcaAnswers['emissionType']) {
  return {
    CbteDesde: number,
    CbteFch: '20261105',
    CbteHasta: number,
    CodAutorizacion: caeOf(number),
    Concepto: 2,
    CondicionIVAReceptorId: 1,
    DocNro: 20111111112,
    DocTipo: 80,
    ...(emissionType === null ? {} : { EmisionTipo: emissionType }),
    FchServDesde: '20261001',
    FchServHasta: '20261031',
    FchVto: '20261115',
    FchVtoPago: '20261120',
    ImpIVA: 0,
    ImpNeto: 1000,
    ImpOpEx: 0,
    ImpTotConc: 0,
    ImpTotal: 1035,
    ImpTrib: 35,
    MonCotiz: 1,
    MonId: 'PES',
    Resultado: 'A',
    Tributos: { Tributo: [{ Alic: 3.5, BaseImp: 1000, Desc: 'IIBB', Id: 2, Importe: 35 }] },
  };
}

/** Una Factura E aprobada, con ítems, país y actividad. */
function wsfexRow(number: number, type: number) {
  return {
    Cae: caeOf(number),
    Cbte_nro: number,
    Cbte_tipo: type,
    Cliente: 'ACME LLC',
    Cuit_pais_cliente: 55000002126,
    Domicilio_cliente: '123 Main St',
    Dst_cmp: 212,
    Fch_venc_Cae: '20261109',
    Fecha_cbte: '20261030',
    Forma_pago: 'Transferencia Internacional',
    Idioma_cbte: 1,
    Imp_total: 1500,
    Incoterms: 'FOB',
    Items: { Item: { Pro_ds: 'Consultoría', Pro_precio_uni: 1500, Pro_qty: 1, Pro_total_item: 1500, Pro_umed: 7 } },
    Moneda_Id: 'DOL',
    Moneda_ctz: 1450.25,
    Punto_vta: POINT_OF_SALE,
    Resultado: 'A',
    Tipo_expo: 2,
  };
}

const NO_FEX_ERROR = { FEXErr: { ErrCode: 0, ErrMsg: 'OK' } };

/** ARCA tiene todos los números hasta el 41, aprobados; anota cada pedido en `log`. */
function answer({ emissionType = 'CAE', unreadable = [] }: ArcaAnswers = {}): void {
  sdk.generic.call.mockImplementation(
    async (_service: string, method: string, params: { FeCompConsReq: { CbteNro: number } }) => {
      if (method !== 'FECompConsultar') {
        throw new Error(`genericService.call(${method}) sin respuesta falsa`);
      }

      const { CbteNro } = params.FeCompConsReq;

      log.push(`wsfe ${CbteNro}`);

      return {
        FECompConsultarResult: {
          ResultGet: unreadable.includes(CbteNro)
            ? { CbteDesde: CbteNro, CbteHasta: CbteNro, CodAutorizacion: caeOf(CbteNro) }
            : wsfeRow(CbteNro, emissionType),
        },
      };
    },
  );
  sdk.wsfe.getLastVoucher.mockImplementation(async () => {
    log.push('wsfe último');

    return { cbteNro: LAST_NUMBER };
  });
  sdk.wsfex.getCmp.mockImplementation(async ({ Cmp }: { Cmp: { Cbte_nro: number; Cbte_tipo: number } }) => {
    const { Cbte_nro: number, Cbte_tipo: type } = Cmp;

    log.push(`wsfex ${number}`);

    return {
      FEXGetCMPResult: {
        ...NO_FEX_ERROR,
        FEXResultGet: { ...wsfexRow(number, type), ...(unreadable.includes(number) ? { Moneda_Id: '' } : {}) },
      },
    };
  });
  sdk.wsfex.getLastCmp.mockImplementation(async () => {
    log.push('wsfex último');

    return { FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: { Cbte_nro: LAST_NUMBER } } };
  });
}

/** La base de este CUIT y entorno, como la abre el CLI, con el reloj en `SAVED_AT`. */
function localStore(environment: ArcliEnvironment = 'produccion'): VoucherRecordStore {
  return openSqliteVoucherRecordStore({
    clock: { now: () => new Date(SAVED_AT) },
    cuit: PROFILE_CUIT,
    dataDirectory: profile.configDirectory,
    environment,
    version: '0.0.0-test',
  });
}

/** Lo que ARCA tiene de ese número, como registro para guardar (`fuente = 'arca'`, con el detalle completo). */
async function arcaRecord(service: Service, number: number): Promise<VoucherRecord> {
  const scope = { puntoVenta: POINT_OF_SALE, tipo: TYPES[service] };
  const record =
    service === 'fe'
      ? recordFromExportIssuedVoucher(
          (await new ArcaExportGateway({ wsfexService: sdk.wsfex } as unknown as Arca).getVoucher({
            arcaType: TYPES.fe,
            number,
            pointOfSale: POINT_OF_SALE,
          })) ?? expect.fail(`ARCA no tiene la fe ${number}`),
          scope,
        )
      : recordFromIssuedVoucher(
          (await new ArcaVoucherHistoryGateway({ genericService: sdk.generic } as unknown as Arca).getVoucher(
            number,
            POINT_OF_SALE,
            TYPES.fc,
          )) ?? expect.fail(`ARCA no tiene la fc ${number}`),
          scope,
        );

  return record ?? expect.fail(`la ${service} ${number} no se puede guardar`);
}

/** Guarda esos números como si ya se hubieran emitido o consultado, sin dejar rastro en `log` ni en `storeSpy`. */
async function storeFromArca(
  service: Service,
  numbers: readonly number[],
  environment: ArcliEnvironment = 'produccion',
): Promise<void> {
  const store = localStore(environment);

  for (const number of numbers) {
    await store.save(await arcaRecord(service, number));
  }

  log.length = 0;
  storeSpy.calls.length = 0;
}

const find = (service: Service, numero: number, environment: ArcliEnvironment = 'produccion') =>
  localStore(environment).findByNumber({ numero, puntoVenta: POINT_OF_SALE, tipo: TYPES[service] });

const callsOf = (method: string) => storeSpy.calls.filter((call) => call.method === method).map((call) => call.args);

interface Run {
  readonly code: number;
  readonly error?: Record<string, unknown>;
  readonly stderr: string;
  readonly stdout: string;
}

/** Corre el comando y termina como `index.ts`. */
async function run(args: readonly string[]): Promise<Run> {
  const json = args.includes('--json');
  const [stdoutStart, stderrStart] = [profile.stdout.length, profile.stderr.length];
  let code = 0;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    code = reportCliError(error, json);
  }

  const stderr = stripAnsi(profile.stderr.slice(stderrStart));

  return {
    code,
    ...(json && code !== 0 ? { error: JSON.parse(stderr) as Record<string, unknown> } : {}),
    stderr,
    stdout: stripAnsi(profile.stdout.slice(stdoutStart)),
  };
}

type Json = Record<string, unknown>;

/** El JSON de stdout de una corrida que tiene que terminar bien: si no, el error dice por qué. */
function jsonOf(result: Run): Json {
  expect(result.code, `la consulta tiene que terminar bien; stderr: ${flat(result.stderr)}`).toBe(0);

  return JSON.parse(result.stdout) as Json;
}

const rowsOf = (result: Run) => (jsonOf(result).comprobantes ?? []) as Json[];

/** Sin `origen` ni `guardadoEl`: lo que tiene que ser igual venga de donde venga. */
function withoutOrigin({ guardadoEl: _savedAt, origen: _origin, ...rest }: Json): Json {
  return rest;
}

const flat = (text: string) => text.replace(/[│┃║╏╎┊▎┌┐└┘\s]+/g, ' ').trim();

const configure = (extra: Record<string, unknown> = {}) =>
  profile.writeConfig(
    profile.configWith(profile.healthy, { ...CLOCK_CONFIG, entornoPorDefecto: 'produccion', ...extra }),
  );

const fault = (reason: LocalDataErrorReason) => new LocalDataError(reason, `la base falla: ${reason}`);

/** Por qué no se pudo leer, como lo dice el aviso. */
const READ_TEXTS: Partial<Record<LocalDataErrorReason, string>> = {
  damaged: 'la base está dañada',
  locked: 'la base la está usando otro ARCLI',
  'newer-version': 'la base la actualizó un ARCLI más nuevo (actualizá ARCLI para usarla)',
};

/** Los que leen la base, por si uno se usa en lugar de otro. */
const READS = ['findByCae', 'findByNumber', 'findByNumbers'] as const;

beforeEach(() => {
  log.length = 0;
  storeSpy.calls.length = 0;
  storeSpy.faults = {};
  storeSpy.waits = [];
  spinnerLog.length = 0;
  vi.mocked(createArcaQuery).mockClear();
  vi.mocked(createExportQuery).mockClear();
  vi.mocked(resolveArcaRuntime).mockClear();
  vi.mocked(loadArcaProfile).mockClear();
  configure();
  answer();
});

describe.each(SERVICES)('consultar %s en producción', (service) => {
  it('guardado: contesta con lo local, sin ARCA ni certificado, y dice cuándo se guardó', async () => {
    await storeFromArca(service, [12]);

    const json = jsonOf(await run(['consultar', service, '12', '--json']));

    expect(log, 'no le pide nada a ARCA').toEqual([]);
    expect(json).toMatchObject({ cae: caeOf(12), entorno: 'produccion', numero: 12, origen: 'local' });
    expect(new Date(String(json.guardadoEl)).toISOString()).toBe(SAVED_AT);
    expect(String(json.guardadoEl)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    expect(vi.mocked(createArcaQuery)).not.toHaveBeenCalled();
    expect(vi.mocked(createExportQuery)).not.toHaveBeenCalled();
    expect(vi.mocked(resolveArcaRuntime)).not.toHaveBeenCalled();
    expect(vi.mocked(loadArcaProfile)).not.toHaveBeenCalled();
  });

  it('guardado, en texto: la línea "Guardado en esta computadora el DD/MM"', async () => {
    await storeFromArca(service, [12]);

    const result = await run(['consultar', service, '12']);

    expect(result.code).toBe(0);
    expect(log).toEqual([]);
    // Tampoco la tabla de países de la E: lo guardado no toca ARCA y el destino sale con su código.
    expect(vi.mocked(createExportQuery)).not.toHaveBeenCalled();
    expect(flat(result.stdout)).toContain(SAVED_LINE);
    expect(flat(result.stdout)).toContain(caeOf(12));
  });

  it('guardado: el JSON es el mismo que el de ARCA, más origen y guardadoEl', async () => {
    await storeFromArca(service, [12]);

    const local = jsonOf(await run(['consultar', service, '12', '--json']));
    const arca = jsonOf(await run(['consultar', service, '12', '--arca', '--json']));

    expect(local.origen).toBe('local');
    expect(arca.origen).toBe('arca');
    expect(arca).not.toHaveProperty('guardadoEl');
    expect(withoutOrigin(local)).toEqual(withoutOrigin(arca));
  });

  it('guardado y sin el certificado en el disco: contesta igual', async () => {
    await storeFromArca(service, [12]);

    const missing = join(profile.configDirectory, 'no-existe');

    configure({
      cert: { produccion: `${missing}.crt`, testing: profile.healthy.certPath },
      exportacion: { actividad: 620100 },
      key: { produccion: `${missing}.key`, testing: profile.healthy.keyPath },
    });

    const json = jsonOf(await run(['consultar', service, '12', '--json']));

    expect(json).toMatchObject({ numero: 12, origen: 'local' });
    expect(log).toEqual([]);
  });

  it('no guardado: va a ARCA, contesta con origen "arca" y lo guarda (fuente arca)', async () => {
    const json = jsonOf(await run(['consultar', service, '12', '--json']));

    expect(log).toEqual([`${service === 'fe' ? 'wsfex' : 'wsfe'} 12`]);
    expect(json).toMatchObject({ cae: caeOf(12), numero: 12, origen: 'arca' });
    expect(json).not.toHaveProperty('guardadoEl');
    await expect(find(service, 12)).resolves.toMatchObject({
      cae: caeOf(12),
      fuente: 'arca',
      servicio: service === 'fe' ? 'wsfex' : 'wsfe',
    });
  });

  it('lo traído de ARCA y guardado se contesta después de lo local, sin volver a ARCA', async () => {
    const first = jsonOf(await run(['consultar', service, '12', '--json']));

    log.length = 0;

    const second = jsonOf(await run(['consultar', service, '12', '--json']));

    expect(log).toEqual([]);
    expect(second.origen).toBe('local');
    expect(withoutOrigin(second)).toEqual(withoutOrigin(first));
  });

  it('si guardar lo traído falla, la consulta no falla y avisa en stderr', async () => {
    storeSpy.faults = { save: fault('read-only'), saveAll: fault('read-only') };

    const result = await run(['consultar', service, '12', '--json']);

    expect(jsonOf(result)).toMatchObject({ numero: 12, origen: 'arca' });
    expect(callsOf('save').length + callsOf('saveAll').length, 'intentó guardarlo').toBeGreaterThan(0);
    expect(flat(result.stderr)).toContain(
      'Lo que trajo ARCA no se pudo guardar en esta computadora: no se puede escribir en la carpeta de datos. Cuando lo arregles, se guarda en la próxima consulta.',
    );
  });

  it.each<LocalDataErrorReason>(['damaged', 'locked', 'newer-version'])(
    'si leer la base falla (%s), va a ARCA con un aviso',
    async (reason) => {
      await storeFromArca(service, [12]);
      storeSpy.faults = Object.fromEntries(READS.map((method) => [method, fault(reason)]));

      const result = await run(['consultar', service, '12', '--json']);

      expect(jsonOf(result)).toMatchObject({ numero: 12, origen: 'arca' });
      expect(log).toEqual([`${service === 'fe' ? 'wsfex' : 'wsfe'} 12`]);
      expect(
        READS.some((method) => callsOf(method).length > 0),
        'intentó leer la base',
      ).toBe(true);
      expect(flat(result.stderr)).toContain(
        `No se pudo leer lo guardado en esta computadora: ${READ_TEXTS[reason]}. Se consultó a ARCA.`,
      );
    },
  );

  it('guardado sin el detalle completo: no se muestra como local, va a ARCA', async () => {
    await localStore().save({
      cae: caeOf(12),
      fecha: service === 'fe' ? '2026-10-30' : '2026-11-05',
      fuente: 'emitido',
      numero: 12,
      puntoVenta: POINT_OF_SALE,
      servicio: service === 'fe' ? 'wsfex' : 'wsfe',
      tipo: TYPES[service],
      totalCentavos: service === 'fe' ? 150_000 : 103_500,
    });

    const json = jsonOf(await run(['consultar', service, '12', '--json']));

    expect(log).toEqual([`${service === 'fe' ? 'wsfex' : 'wsfe'} 12`]);
    expect(json).toMatchObject({ numero: 12, origen: 'arca' });
  });
});

describe.each(SERVICES)('consultar %s: siempre a ARCA', (service) => {
  const consulted = `${service === 'fe' ? 'wsfex' : 'wsfe'} 12`;

  it('con --arca, aunque esté guardado', async () => {
    await storeFromArca(service, [12]);

    const json = jsonOf(await run(['consultar', service, '12', '--arca', '--json']));

    expect(log).toEqual([consulted]);
    expect(json).toMatchObject({ numero: 12, origen: 'arca' });
  });

  it('en testing, aunque esté guardado (decisión 10)', async () => {
    await storeFromArca(service, [12], 'testing');

    const json = jsonOf(await run(['consultar', service, '12', '--testing', '--json']));

    expect(log).toEqual([consulted]);
    expect(json).toMatchObject({ entorno: 'testing', numero: 12, origen: 'arca' });
  });

  it('en testing, lo traído se guarda igual (decisión 10)', async () => {
    jsonOf(await run(['consultar', service, '12', '--testing', '--json']));

    await expect(find(service, 12, 'testing')).resolves.toMatchObject({ cae: caeOf(12), fuente: 'arca' });
  });
});

describe('consultar: lo traído de ARCA distinto de lo guardado (como al emitir)', () => {
  it('en producción, un número guardado con otro CAE: vale el de ARCA y se avisa', async () => {
    await localStore().save({ ...(await arcaRecord('fc', 12)), cae: '76999999999999' });
    log.length = 0;

    const result = await run(['consultar', 'fc', '12', '--arca', '--json']);

    expect(jsonOf(result)).toMatchObject({ cae: caeOf(12), origen: 'arca' });
    expect(flat(result.stderr)).toContain(
      `Al guardar fc 12 del punto de venta 3: ese número ya estaba guardado con otro CAE (76999999999999). Vale el que dio ARCA (${caeOf(12)}); el anterior quedó marcado como reemplazado.`,
    );
    await expect(find('fc', 12)).resolves.toMatchObject({ cae: caeOf(12) });
  });
});

describe('consultar: CAEA (decisión 3)', () => {
  it.each([
    ['CAEA', 'CAEA'],
    ['sin tipo de emisión', null],
  ] as const)('%s: muestra lo de ARCA y no lo guarda', async (_name, emissionType) => {
    answer({ emissionType });

    const json = jsonOf(await run(['consultar', 'fc', '12', '--json']));

    expect(json).toMatchObject({ cae: caeOf(12), numero: 12, origen: 'arca' });
    await expect(find('fc', 12)).resolves.toBeUndefined();

    // Y la próxima vez vuelve a ARCA: no hay nada local.
    log.length = 0;
    expect(jsonOf(await run(['consultar', 'fc', '12', '--json']))).toMatchObject({ origen: 'arca' });
    expect(log).toEqual(['wsfe 12']);
  });
});

describe.each(SERVICES)('ultimos %s en producción', (service) => {
  const prefix = service === 'fe' ? 'wsfex' : 'wsfe';
  const LIST = ['ultimos', service, '--cantidad', '4'];

  it('el último número a ARCA; de la lista, solo los que faltan; cada fila con su origen', async () => {
    await storeFromArca(service, [41, 39]);

    const rows = rowsOf(await run([...LIST, '--json']));

    expect(log[0], 'el último número, siempre a ARCA').toBe(`${prefix} último`);
    expect(log.slice(1).sort()).toEqual([`${prefix} 38`, `${prefix} 40`]);
    expect(rows.map((row) => [row.numero, row.origen])).toEqual([
      [41, 'local'],
      [40, 'arca'],
      [39, 'local'],
      [38, 'arca'],
    ]);
    expect(rows.map((row) => row.guardadoEl === undefined)).toEqual([false, true, false, true]);
    expect(new Date(String(rows[0]?.guardadoEl)).toISOString()).toBe(SAVED_AT);
  });

  it('una sola lectura de la base, el último número registrado y lo traído en un solo saveAll', async () => {
    await storeFromArca(service, [41, 39]);

    rowsOf(await run([...LIST, '--json']));

    expect(callsOf('findByNumbers')).toHaveLength(1);

    const [[type, pointOfSale, numbers] = []] = callsOf('findByNumbers');

    expect([type, pointOfSale]).toEqual([TYPES[service], POINT_OF_SALE]);
    expect([...(numbers as number[])].sort()).toEqual([38, 39, 40, 41]);
    expect(callsOf('recordLastNumber')).toEqual([[TYPES[service], POINT_OF_SALE, LAST_NUMBER]]);
    expect(callsOf('saveAll')).toHaveLength(1);

    const [[saved] = []] = callsOf('saveAll');

    expect((saved as VoucherRecord[]).map((record) => [record.numero, record.fuente]).sort()).toEqual([
      [38, 'arca'],
      [40, 'arca'],
    ]);
    await expect(find(service, 40)).resolves.toMatchObject({ cae: caeOf(40), fuente: 'arca' });
    await expect(find(service, 38)).resolves.toMatchObject({ cae: caeOf(38), fuente: 'arca' });
  });

  it('las filas locales tienen el mismo JSON que las de ARCA, más origen y guardadoEl', async () => {
    await storeFromArca(service, [41, 39]);

    const mixed = rowsOf(await run([...LIST, '--json']));
    const arca = rowsOf(await run([...LIST, '--arca', '--json']));

    expect(arca.map((row) => row.origen)).toEqual(['arca', 'arca', 'arca', 'arca']);
    expect(mixed.map(withoutOrigin)).toEqual(arca.map(withoutOrigin));
  });

  it('en texto, el pie: "N traídos de ARCA y guardados en esta computadora"', async () => {
    await storeFromArca(service, [41, 39]);

    const result = await run(LIST);

    expect(result.code).toBe(0);
    expect(flat(result.stdout)).toContain('2 traídos de ARCA y guardados en esta computadora');
  });

  it('la segunda vez todo sale de lo guardado: sin leyenda de orígenes', async () => {
    await run(LIST);
    log.length = 0;

    const result = await run(LIST);

    expect(result.code).toBe(0);
    expect(log, 'a ARCA, solo el último número').toEqual([`${prefix} último`]);
    expect(flat(result.stdout)).not.toMatch(/de ARCA|De esta computadora/);
  });

  it('en testing, la leyenda cuenta lo que trajo y guardó; si vuelve a traer lo mismo, sin leyenda', async () => {
    answer({ emissionType: 'CAE' });

    const first = await run([...LIST, '--testing']);

    log.length = 0;

    const second = await run([...LIST, '--testing']);

    expect(first.code).toBe(0);
    expect(flat(first.stdout)).toContain('4 traídos de ARCA y guardados en esta computadora');
    expect(log.slice(1), 'en testing, todo a ARCA otra vez').toHaveLength(4);
    expect(second.code).toBe(0);
    expect(flat(second.stdout)).not.toMatch(/de ARCA y guardados?/);
  });

  it('una fila ilegible lleva origen "arca"', async () => {
    answer({ unreadable: [40] });

    const rows = rowsOf(await run([...LIST, '--json']));

    expect(rows[1]).toEqual({
      cae: caeOf(40),
      error: 'No se pudieron leer los datos que devolvió ARCA.',
      numero: 40,
      origen: 'arca',
    });
  });

  it('uno guardado sin el detalle completo se pide a ARCA', async () => {
    await storeFromArca(service, [39]);
    await localStore().save({
      cae: caeOf(41),
      fecha: service === 'fe' ? '2026-10-30' : '2026-11-05',
      fuente: 'emitido',
      numero: 41,
      puntoVenta: POINT_OF_SALE,
      servicio: service === 'fe' ? 'wsfex' : 'wsfe',
      tipo: TYPES[service],
      totalCentavos: service === 'fe' ? 150_000 : 103_500,
    });
    log.length = 0;

    const rows = rowsOf(await run([...LIST, '--json']));

    expect(log.slice(1).sort()).toEqual([`${prefix} 38`, `${prefix} 40`, `${prefix} 41`]);
    expect(rows.map((row) => row.origen)).toEqual(['arca', 'arca', 'local', 'arca']);
  });

  it('con --arca, todo a ARCA aunque esté guardado', async () => {
    await storeFromArca(service, [41, 40, 39, 38]);

    const rows = rowsOf(await run([...LIST, '--arca', '--json']));

    expect(log.slice(1).sort()).toEqual([`${prefix} 38`, `${prefix} 39`, `${prefix} 40`, `${prefix} 41`]);
    expect(rows.map((row) => row.origen)).toEqual(['arca', 'arca', 'arca', 'arca']);
  });

  it('en testing, todo a ARCA aunque esté guardado (decisión 10)', async () => {
    await storeFromArca(service, [41, 40, 39, 38], 'testing');

    const rows = rowsOf(await run([...LIST, '--testing', '--json']));

    expect(log.slice(1)).toHaveLength(4);
    expect(rows.map((row) => row.origen)).toEqual(['arca', 'arca', 'arca', 'arca']);
  });

  it('si leer la base falla, todo a ARCA con un aviso', async () => {
    await storeFromArca(service, [41, 39]);
    storeSpy.faults = Object.fromEntries(READS.map((method) => [method, fault('locked')]));

    const result = await run([...LIST, '--json']);

    expect(rowsOf(result).map((row) => row.origen)).toEqual(['arca', 'arca', 'arca', 'arca']);
    expect(log.slice(1)).toHaveLength(4);
    expect(flat(result.stderr)).toContain(
      'No se pudo leer lo guardado en esta computadora: la base la está usando otro ARCLI. Se consultó a ARCA.',
    );
  });

  it('si guardar lo traído o el último número falla, la lista sale igual con un aviso', async () => {
    storeSpy.faults = { recordLastNumber: fault('disk-full'), save: fault('disk-full'), saveAll: fault('disk-full') };

    const result = await run([...LIST, '--json']);

    expect(rowsOf(result).map((row) => [row.numero, row.origen])).toEqual([
      [41, 'arca'],
      [40, 'arca'],
      [39, 'arca'],
      [38, 'arca'],
    ]);
    expect(callsOf('saveAll').length + callsOf('recordLastNumber').length, 'intentó guardar').toBeGreaterThan(0);
    expect(flat(result.stderr)).toContain(
      'Lo que trajo ARCA no se pudo guardar en esta computadora: no hay lugar en el disco. Cuando lo arregles, se guarda en la próxima consulta.',
    );
  });
});

describe('con --json y stdout caído', () => {
  /** Corre con stdout fallando un turno después (como un disco lleno) y termina como `index.ts`: lo que queda en stderr. */
  async function runWithStdoutLost(args: readonly string[]): Promise<string> {
    let stderr = '';

    vi.mocked(process.stdout.write).mockImplementation(() => {
      setImmediate(() => outputState.failures.set('stdout', Object.assign(new Error('write'), { code: 'ENOSPC' })));

      return true;
    });
    vi.mocked(process.stderr.write).mockImplementation((chunk) => ((stderr += String(chunk)), true));

    try {
      await createProgram().parseAsync(['node', 'arcli', ...args]);
      reportOutputFailure(outputState.failures, { commandError: undefined, json: true });
    } finally {
      outputState.failures.clear();
    }

    return stderr;
  }

  it('ultimos: el aviso de la base no acompaña a OUTPUT_WRITE_ERROR', async () => {
    storeSpy.faults = { recordLastNumber: fault('disk-full'), saveAll: fault('disk-full') };

    const stderr = await runWithStdoutLost(['ultimos', 'fc', '--cantidad', '2', '--json']);

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'OUTPUT_WRITE_ERROR' });
  });

  it('consultar: el aviso de la base no acompaña a OUTPUT_WRITE_ERROR', async () => {
    storeSpy.faults = { save: fault('disk-full') };

    const stderr = await runWithStdoutLost(['consultar', 'fc', '12', '--json']);

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'OUTPUT_WRITE_ERROR' });
  });
});

describe('la base tomada: se ve que espera', () => {
  const WAITING = 'Esperando la base de esta computadora: la está usando otro ARCLI (hasta unos 35 s)...';
  const original = [
    process.stdout.isTTY,
    process.stdout.columns,
    process.stderr.isTTY,
    process.stderr.columns,
  ] as const;

  /** En una terminal, donde hay spinner. */
  async function runInTerminal(args: readonly string[]): Promise<Run> {
    // El spinner mira stderr, donde escribe.
    [process.stdout.isTTY, process.stdout.columns, process.stderr.isTTY, process.stderr.columns] = [
      true,
      100,
      true,
      100,
    ];

    try {
      return await run(args);
    } finally {
      [process.stdout.isTTY, process.stdout.columns, process.stderr.isTTY, process.stderr.columns] = original;
    }
  }

  it('consultar: leer lo guardado con la base tomada muestra un spinner que espera, y para antes de mostrarlo', async () => {
    await storeFromArca('fc', [12]);
    storeSpy.waits = ['findByNumber'];

    const result = await runInTerminal(['consultar', 'fc', '12']);

    expect(result.code).toBe(0);
    expect(log).toEqual([]);
    expect(spinnerLog).toEqual([`gira: ${WAITING}`, 'para']);
  });

  it('consultar --json: sin spinner, aunque espere', async () => {
    await storeFromArca('fc', [12]);
    storeSpy.waits = ['findByNumber'];

    jsonOf(await runInTerminal(['consultar', 'fc', '12', '--json']));

    expect(spinnerLog).toEqual([]);
  });

  it('consultar: guardar lo traído con la base tomada cambia el texto del spinner de ARCA', async () => {
    storeSpy.waits = ['save'];

    await runInTerminal(['consultar', 'fc', '12']);

    expect(spinnerLog).toEqual(['gira: Consultando ARCA...', `texto: ${WAITING}`, 'para']);
  });

  it('ultimos: con la base tomada, el spinner dice que espera', async () => {
    storeSpy.waits = ['findByNumbers'];

    await runInTerminal(['ultimos', 'fc', '--cantidad', '2']);

    expect(spinnerLog).toEqual(['gira: Consultando ARCA...', `texto: ${WAITING}`, 'para']);
  });

  it('consultar: si lo guardado no alcanza, el spinner que espera para antes de que gire el de ARCA', async () => {
    storeSpy.waits = ['findByNumber'];

    expect((await runInTerminal(['consultar', 'fc', '12'])).code).toBe(0);
    expect(spinnerLog).toEqual([`gira: ${WAITING}`, 'para', 'gira: Consultando ARCA...', 'para']);
  });

  it('ultimos --json, sin spinner: esperar a la base no la vuelve ilegible', async () => {
    await storeFromArca('fc', [41]);
    storeSpy.waits = ['findByNumbers'];

    const result = await run(['ultimos', 'fc', '--cantidad', '2', '--json']);

    expect(rowsOf(result).map((row) => [row.numero, row.origen])).toEqual([
      [41, 'local'],
      [40, 'arca'],
    ]);
    expect(flat(result.stderr)).not.toContain('No se pudo leer');
  });
});

describe('sin --json, los avisos de la base van a stderr', () => {
  const READ_FAILED =
    'No se pudo leer lo guardado en esta computadora: la base la está usando otro ARCLI. Se consultó a ARCA.';

  beforeEach(() => {
    storeSpy.faults = Object.fromEntries(READS.map((method) => [method, fault('locked')]));
  });

  it.each([
    { args: ['consultar', 'fc', '12'], command: 'consultar' },
    { args: ['ultimos', 'fc', '--cantidad', '2'], command: 'ultimos' },
  ])('$command', async ({ args }) => {
    const result = await run(args);

    expect(result.code).toBe(0);
    expect(flat(result.stderr)).toContain(READ_FAILED);
  });

  it('aunque stdout se haya cortado: solo con --json se callan', async () => {
    vi.mocked(process.stdout.write).mockImplementation(() => {
      outputState.failures.set('stdout', Object.assign(new Error('write'), { code: 'EPIPE' }));

      return true;
    });

    try {
      expect(flat((await run(['consultar', 'fc', '12'])).stderr)).toContain(READ_FAILED);
    } finally {
      outputState.failures.clear();
    }
  });
});
