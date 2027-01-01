import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import { getVoucherKindByShortcut } from '../../../modules/catalog/voucher-kind-map';
import { formatNoVouchersEmitted } from '../../../modules/catalog/voucher-names';
import { createSalesPointsCache } from '../../../modules/interactive/sales-points';
import { BACK } from '../../../modules/interactive/wizard';
import type { SalesPoint } from '../../../modules/parameters/parameters';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import type { ArcaClient } from '../../../services/arca/arca-client.factory';
import { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { ArcaVoucherHistoryGateway } from '../../../services/arca/arca-voucher-history.gateway';
import { at } from '../../../testing/indices';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { noticePanel, stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { formatCliError, serializeCliError } from '../../error-output';
import { missingNonWebServiceInvoiceNotice, pickExportVoucher, pickInvoice, pickNoteInvoice } from '../invoice-picker';
import { finishPageSaves } from '../page-saves';
import type { InteractiveSession } from '../session';

import { localData, storedInvoice } from './local-first.fixture';
import { createScript, onlyChoices } from './script';

let script = createScript([]);
/** Lo que devuelve la proxima lista que se muestra mientras carga: la carga, o una opcion elegida antes. */
const whileLoading = vi.hoisted(() => ({
  answer: undefined as string | undefined,
  /** Lo que se escribe y se marca mientras carga, antes de que termine (lo avisa `onChange`). */
  typing: undefined as
    ((choices: ReadonlyArray<{ readonly value?: unknown }>) => { term: string; value: unknown }) | undefined,
}));

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: async (
    message: string,
    choices: Parameters<typeof script.chooseStep>[1],
    defaultValue: unknown,
    pageSize: number,
    loading: Promise<unknown>,
    listOptions?: { readonly onChange?: (state: { term: string; value: unknown }) => void },
  ) => {
    if (whileLoading.typing) {
      listOptions?.onChange?.(whileLoading.typing(choices as ReadonlyArray<{ readonly value?: unknown }>));
      whileLoading.typing = undefined;
    }

    if (whileLoading.answer === undefined) {
      return script.chooseStepWhileLoading(message, choices, defaultValue, pageSize, loading);
    }

    whileLoading.answer = undefined;

    // Se elige una opcion antes de que termine la carga.
    return { answer: await script.chooseStep(message, choices) };
  },
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

// La base de esta computadora, en memoria y vacía: el selector guarda lo que trae (LIBRO-1 PR 3b), sin SQLite.
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

/**
 * Los puntos de venta de WSFE de la sesion (TUI-38): los de la lista de "Ingresar el número a mano" y los que clasifican
 * el asociado, con la misma cache, asi una lista que llego no se vuelve a consultar.
 */
const getSalesPoints = vi.fn(async (): Promise<SalesPoint[]> => [{ blocked: false, number: 3 }]);

const invoice = (number: number): IssuedVoucher => ({
  cae: '86400940834693',
  emissionType: 'CAE',
  concept: 2,
  date: '20261001',
  documentNumber: 0,
  documentTypeCode: 99,
  ivaAmount: 21,
  netAmount: 100,
  number,
  total: 121,
});

function createSession(vouchers: IssuedVoucher[], rows = 2): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: {
      getLastNumber: vi.fn(async () => vouchers.reduce((max, voucher) => Math.max(max, voucher.number), 0)),
      getVoucher: vi.fn(async (number: number) => vouchers.find((voucher) => voucher.number === number)),
    },
    runtime: {
      config: { filasPorLista: rows },
      cuit: 20111111112,
      environment: 'testing',
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: createSalesPointsCache({ wsfe: () => getSalesPoints(), wsfex: async () => [] }),
    service: {} as never,
  };
}

/** El gateway real con `FECompConsultar` contestando un error que no es el 602, para un numero (ERR-1). */
function failQueryOf(session: InteractiveSession, failing: number, { code = 600, once = false } = {}): void {
  const real = new ArcaVoucherHistoryGateway({
    genericService: {
      call: async () => ({ FECompConsultarResult: { Errors: { Err: { Code: code, Msg: 'ValidacionDeToken' } } } }),
    },
  } as unknown as ArcaClient);
  const find = vi.mocked(session.historyGateway.getVoucher).getMockImplementation()!;
  let failed = false;

  vi.mocked(session.historyGateway.getVoucher).mockImplementation(async (number, pointOfSale, voucherType) => {
    if (number === failing && !(once && failed)) {
      failed = true;

      return real.getVoucher(number, pointOfSale, voucherType);
    }

    return find(number, pointOfSale, voucherType);
  });
}

/** El gateway real con un comprobante que tiene número y CAE, y no tiene fecha (ARQ-22). */
function makeUnreadable(session: InteractiveSession, broken: number): void {
  const real = new ArcaVoucherHistoryGateway({
    genericService: {
      call: async () => ({
        FECompConsultarResult: { ResultGet: { CbteDesde: broken, CodAutorizacion: '86400940834693' } },
      }),
    },
  } as unknown as ArcaClient);
  const find = vi.mocked(session.historyGateway.getVoucher).getMockImplementation()!;

  vi.mocked(session.historyGateway.getVoucher).mockImplementation(async (number, pointOfSale, voucherType) =>
    number === broken ? real.getVoucher(number, pointOfSale, voucherType) : find(number, pointOfSale, voucherType),
  );
}

const FC = getVoucherKindByShortcut('fc')!;
const options = { message: '¿Cuál?', pointOfSale: 3, voucherKind: FC };

let output = '';
let errors = '';

const shownErrors = () => stripAnsi(errors).replace(/[│┃\s]+/g, ' ');

beforeEach(() => {
  output = '';
  errors = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    errors += String(chunk);

    return true;
  });
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  getSalesPoints.mockReset();
  getSalesPoints.mockImplementation(async () => [{ blocked: false, number: 3 }]);
  whileLoading.answer = undefined;
  whileLoading.typing = undefined;
  expect(script.remaining()).toBe(0);
});

describe('pickInvoice', () => {
  it('sin comprobantes avisa, y solo ofrece buscarlo a mano', async () => {
    script = createScript([[/Cuál/, BACK]]);

    expect(await pickInvoice(createSession([]), options)).toBe(BACK);
    expect(stripAnsi(output)).toContain('en el punto de venta 3');
    expect(script.chooseStep.mock.calls[0]?.[1]).toEqual([expect.objectContaining({ value: 'a-mano' })]);
  });

  // Una lista vacía es el aviso gris de toda lista vacía (design system, "Un tipo, un componente"), no uno amarillo.
  it('sin comprobantes, el aviso sale en gris', async () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    script = createScript([[/Cuál/, BACK]]);

    await pickInvoice(createSession([]), options);

    expect(output).toContain(noticePanel(`${formatNoVouchersEmitted(FC)} en el punto de venta 3.`, 'muted'));
  });

  it('volver desde el punto de venta vuelve a la lista con "a mano" marcado; desde el número, al punto de venta', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, BACK],
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, BACK],
      [/Punto de venta/, BACK],
      [/Cuál/, '00003-00000005'],
    ]);

    expect(await pickInvoice(createSession([invoice(4), invoice(5)]), options)).toMatchObject({
      invoice: { number: 5 },
      pointOfSale: 3,
    });
    expect(script.chooseStep.mock.calls[1]?.[2]).toBe('a-mano');
    // REV-60: el punto de venta arranca con lo respondido (TUI-38: marcado en la lista de ARCA).
    expect(script.chooseOrTypeStep.mock.calls[2]?.[2]).toMatchObject({ previous: 3 });
  });

  it('con el elegido antes (al volver a la pregunta) arranca marcado; si no esta en la lista, "a mano" y escrito', async () => {
    script = createScript([[/Cuál/, '00003-00000005']]);
    await pickInvoice(createSession([invoice(4), invoice(5)]), { ...options, previous: { number: 4, pointOfSale: 3 } });
    expect(script.chooseStep.mock.calls[0]?.[2]).toMatchObject({ number: 4 });

    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '7'],
      [/Número/, '5'],
    ]);
    await pickInvoice(createSession([invoice(4), invoice(5)]), {
      ...options,
      previous: { number: 12, pointOfSale: 7 },
    });
    expect(script.chooseStep.mock.calls[0]?.[2]).toBe('a-mano');
    // TUI-38: el punto de venta, de la lista de ARCA, arranca en el de antes (7, que no está en la lista: escrito).
    expect(script.chooseOrTypeStep.mock.calls[0]?.[2]).toMatchObject({ previous: 7 });
    expect(script.askTextStep.mock.calls.map((call) => call[1]?.previousAnswer)).toEqual(['12']);
  });

  it('uno que no existe avisa y vuelve a la lista', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
      [/Cuál/, BACK],
    ]);

    expect(await pickInvoice(createSession([invoice(1)]), options)).toBe(BACK);
    expect(stripAnsi(output)).toContain('No existe la factura C N° 00003-00000099.');
  });

  it('si ARCA contesta con un error al buscar a mano, lo muestra y vuelve a la lista sin decir que no existe (ERR-1)', async () => {
    const session = createSession([invoice(1)]);

    failQueryOf(session, 99);
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
      [/Cuál/, '00003-00000001'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 1 } });
    expect(shownErrors()).toContain('600 ValidacionDeToken');
    expect(stripAnsi(output)).not.toContain('No existe');
    // Vuelve con "a mano" marcado, como al no encontrarlo.
    expect(script.chooseStep.mock.calls.at(-1)?.[2]).toBe('a-mano');
  });

  it('si falla "Cargar más", muestra el error, conserva lo cargado y deja reintentar (ERR-1)', async () => {
    const session = createSession([1, 2, 3, 4, 5].map(invoice));

    failQueryOf(session, 3, { once: true });
    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, 'Cargar más'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 3 } });
    expect(shownErrors()).toContain('600 ValidacionDeToken');
  });

  it('si falla la primera tanda, muestra el error y deja reintentar o buscar a mano, sin decir que no hay (ERR-1)', async () => {
    const session = createSession([1, 2, 3].map(invoice));

    failQueryOf(session, 2, { once: true });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, '00003-00000002'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 2 } });
    expect(shownErrors()).toContain('600 ValidacionDeToken');
    expect(stripAnsi(output)).not.toContain('en el punto de venta 3');
    expect(onlyChoices(at(script.chooseStep.mock.calls, 0)[1]).map((choice) => choice.value)).toEqual([
      'cargar-mas',
      'a-mano',
    ]);
    // Reintenta la misma tanda: quedan el 3 y el 2, y "cargar más" sigue con el 1.
    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 3 });
    expect(onlyChoices(at(script.chooseStep.mock.calls, 1)[1]).map((choice) => choice.value)).toContain('cargar-mas');
  });

  it('si al reintentar la primera tanda vuelve a fallar, se queda; y se puede volver o buscar a mano', async () => {
    const session = createSession([1, 2, 3].map(invoice));

    failQueryOf(session, 2);
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '1'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 1 } });

    script = createScript([[/Cuál/, BACK]]);
    expect(await pickInvoice(session, options)).toBe(BACK);
  });

  it('si el reintento de la primera tanda no trae ninguno, ahí sí lo dice', async () => {
    const session = createSession([]);

    vi.mocked(session.historyGateway.getLastNumber).mockResolvedValue(1);
    failQueryOf(session, 1, { once: true });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, BACK],
    ]);

    expect(await pickInvoice(session, options)).toBe(BACK);
    expect(stripAnsi(output)).toContain('en el punto de venta 3');
  });

  it('al volver a la pregunta, si el reintento trae el elegido antes, queda marcado', async () => {
    const session = createSession([1, 2, 3].map(invoice));

    failQueryOf(session, 3, { once: true });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, BACK],
    ]);
    await pickInvoice(session, { ...options, previous: { number: 2, pointOfSale: 3 } });

    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 2 });
  });

  it('si mientras reintenta marcaste otra opción, el cursor queda ahí y no en una factura', async () => {
    const session = createSession([1, 2, 3].map(invoice));

    failQueryOf(session, 3, { once: true });
    whileLoading.typing = () => ({ term: '', value: 'a-mano' });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, BACK],
    ]);
    await pickInvoice(session, { ...options, previous: { number: 2, pointOfSale: 3 } });

    expect(script.chooseStep.mock.calls[1]?.[2]).toBe('a-mano');
  });

  it('si mientras reintenta quedó marcado el botón de volver a cargar, no cuenta como elección', async () => {
    const session = createSession([1, 2, 3].map(invoice));

    failQueryOf(session, 3, { once: true });
    whileLoading.typing = () => ({ term: '', value: 'cargar-mas' });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, BACK],
    ]);
    await pickInvoice(session, { ...options, previous: { number: 2, pointOfSale: 3 } });

    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 2 });
  });

  it('si falla el último número, el error sale como siempre', async () => {
    const session = createSession([invoice(1)]);

    vi.mocked(session.historyGateway.getLastNumber).mockRejectedValue(new Error('11002'));
    script = createScript([]);

    await expect(pickInvoice(session, options)).rejects.toThrow('11002');
  });

  it('al fallar "Cargar más", el cursor queda donde lo dejaste', async () => {
    const session = createSession([1, 2, 3, 4, 5].map(invoice));

    failQueryOf(session, 3);
    whileLoading.typing = (choices) => ({
      term: '0004',
      value: choices.find((choice) => (choice.value as { number?: number } | undefined)?.number === 4)?.value,
    });
    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, BACK],
    ]);

    expect(await pickInvoice(session, options)).toBe(BACK);
    expect(script.chooseStep.mock.calls.at(-1)?.[2]).toMatchObject({ number: 4 });
    expect(script.chooseStep.mock.calls.at(-1)?.[4]).toMatchObject({ initialTerm: '0004' });
  });

  it('otro error al buscar a mano sigue saliendo al menú', async () => {
    const session = createSession([invoice(1)]);

    vi.mocked(session.historyGateway.getVoucher).mockImplementation(async (number) => {
      if (number === 99) {
        throw new Error('connect ETIMEDOUT');
      }

      return invoice(number);
    });
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
    ]);

    await expect(pickInvoice(session, options)).rejects.toThrow('connect ETIMEDOUT');
  });

  it('elegir otra opción mientras carga descarta lo que llegue', async () => {
    const vouchers = [1, 2, 3, 4, 5].map(invoice);

    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, '00003-00000005'],
    ]);
    whileLoading.answer = 'elegir';

    expect(await pickInvoice(createSession(vouchers), options)).toMatchObject({ invoice: { number: 5 } });
  });

  it('lo escrito y la marcada mientras carga siguen cuando la lista se redibuja con lo cargado', async () => {
    const vouchers = [1, 2, 3, 4, 5].map(invoice);

    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, BACK],
    ]);
    // Mientras carga, se escribe "0004" y queda marcado el 4.
    whileLoading.typing = (choices) => ({
      term: '0004',
      value: choices.find((choice) => (choice.value as { number?: number } | undefined)?.number === 4)?.value,
    });

    expect(await pickInvoice(createSession(vouchers), options)).toBe(BACK);

    const redrawn = script.chooseStep.mock.calls.at(-1);

    expect(redrawn?.[2]).toMatchObject({ number: 4 });
    expect(redrawn?.[4]).toMatchObject({ initialTerm: '0004' });
  });

  it('si la tanda que se carga viene vacía, el cursor queda en "Cargar más" o en "a mano"', async () => {
    // Del 6 al 3 no existen: la segunda tanda (4 y 3) viene vacia y todavia quedan numeros.
    const vouchers = [1, 2, 5, 6].map(invoice);

    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, 'Cargar más'],
      [/Cuál/, BACK],
    ]);

    expect(await pickInvoice(createSession(vouchers), options)).toBe(BACK);
    expect(script.chooseStep.mock.calls.at(-1)?.[2]).toMatchObject({ number: 2 });
  });

  it('en modo explorar, elegir uno lo muestra y vuelve a la lista con ese marcado', async () => {
    const onPick = vi.fn();

    script = createScript([
      [/Cuál/, '00003-00000002'],
      [/Cuál/, BACK],
    ]);

    expect(await pickInvoice(createSession([invoice(1), invoice(2)]), { ...options, onPick })).toBe(BACK);
    expect(onPick).toHaveBeenCalledWith({
      invoice: expect.objectContaining({ number: 2 }),
      origin: { kind: 'arca' },
      pointOfSale: 3,
    });
    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 2 });
  });
});

// Un comprobante que no sirve para lo que se arma (la nota, "Repetir"): lo dice y se elige otro sin salir del selector.
describe('pickInvoice con un comprobante que no sirve (accept)', () => {
  const accept = (picked: { readonly invoice: IssuedVoucher }) =>
    picked.invoice.number === 2 ? 'La factura C 00003-00000002 no sirve.' : undefined;

  it('de la lista: dice por qué, vuelve a la lista con ese marcado y sin volver a consultar ARCA', async () => {
    const session = createSession([invoice(1), invoice(2)]);

    script = createScript([
      [/Cuál/, '00003-00000002'],
      [/Cuál/, '00003-00000001'],
    ]);

    expect(await pickInvoice(session, { ...options, accept })).toMatchObject({ invoice: { number: 1 } });
    expect(stripAnsi(output).replace(/\s+/g, ' ')).toContain('La factura C 00003-00000002 no sirve.');
    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 2 });
    // La lista ya estaba cargada: el 1 y el 2 una vez cada uno, y el ultimo numero una sola vez.
    expect(session.historyGateway.getVoucher).toHaveBeenCalledTimes(2);
    expect(session.historyGateway.getLastNumber).toHaveBeenCalledTimes(1);
  });

  it('a mano: dice por qué y vuelve a la lista con "a mano" marcado y el número escrito', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '2'],
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '1'],
    ]);

    expect(await pickInvoice(createSession([invoice(1), invoice(2)], 1), { ...options, accept })).toMatchObject({
      invoice: { number: 1 },
    });
    expect(stripAnsi(output).replace(/\s+/g, ' ')).toContain('La factura C 00003-00000002 no sirve.');
    expect(script.chooseStep.mock.calls[1]?.[2]).toBe('a-mano');
    expect(script.askTextStep.mock.calls[1]?.[1]).toMatchObject({ previousAnswer: '2' });
  });

  it('uno que sirve sale del selector sin aviso', async () => {
    script = createScript([[/Cuál/, '00003-00000001']]);

    expect(await pickInvoice(createSession([invoice(1), invoice(2)]), { ...options, accept })).toMatchObject({
      invoice: { number: 1 },
    });
    expect(stripAnsi(output)).not.toContain('no sirve');
  });
});

// El selector de "Repetir", notas y "Mis comprobantes" de la E, con el gateway real (ERR-15).
describe('pickExportVoucher', () => {
  const row = (number: number, extra: Record<string, unknown> = {}) => ({
    Cae: '76443017205075',
    Cbte_nro: number,
    Cbte_tipo: 19,
    Cliente: 'ACME LLC',
    Fecha_cbte: '20261030',
    Imp_total: 1500,
    Moneda_Id: 'DOL',
    Punto_vta: 3,
    Tipo_expo: 2,
    ...extra,
  });

  /** Tres E; la `failing` viene sin datos, la primera vez o siempre. */
  function exportGateway(
    failing: number,
    { broken = {}, error, once = false }: { broken?: object; error?: object; once?: boolean } = {},
  ) {
    let failed = false;

    return new ArcaExportGateway(
      {
        wsfexService: {
          getCmp: async ({ Cmp: { Cbte_nro: number } }: { Cmp: { Cbte_nro: number } }) => {
            if (number === failing && !(once && failed)) {
              failed = true;

              return { FEXGetCMPResult: error ? { FEXErr: error } : { FEXResultGet: broken } };
            }

            return { FEXGetCMPResult: { FEXResultGet: row(number) } };
          },
          getLastCmp: async () => ({ FEXGetLast_CMPResult: { FEXResult_LastCMP: { Cbte_nro: 3 } } }),
        },
      } as unknown as ArcaClient,
      async () => ({ Cuit: 1, Sign: 'firma', Token: 'token' }),
    );
  }

  const exportOptions = { ...options, voucherKind: EXPORT_VOUCHER_KIND };

  it('si falla la primera tanda, muestra el error y deja reintentar', async () => {
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, '00003-00000002'],
    ]);

    expect(await pickExportVoucher(createSession([]), exportGateway(2, { once: true }), exportOptions)).toMatchObject({
      invoice: { number: 2 },
    });
    expect(shownErrors()).toContain('00003-00000002 y no se sabe si existe');
  });

  it('al buscar a mano, muestra el error y vuelve a la lista sin decir que no existe', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(await pickExportVoucher(createSession([]), exportGateway(99), exportOptions)).toMatchObject({
      invoice: { number: 3 },
    });
    expect(shownErrors()).toContain('00003-00000099 y no se sabe si existe');
    expect(stripAnsi(output)).not.toContain('No existe');
  });

  // ARQ-22: con un error de ARCA salia al menu y se perdia lo cargado.
  const ARCA_ERROR = { ErrCode: 1510, ErrMsg: 'Punto de venta' };

  it('con un error de ARCA en la lista lo muestra y deja reintentar', async () => {
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, '00003-00000002'],
    ]);

    expect(
      await pickExportVoucher(createSession([]), exportGateway(2, { error: ARCA_ERROR, once: true }), exportOptions),
    ).toMatchObject({ invoice: { number: 2 } });
    expect(shownErrors()).toContain('00003-00000002 y no se sabe si existe');
  });

  it('con un error de ARCA al buscar a mano lo muestra y vuelve a la lista', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(
      await pickExportVoucher(createSession([]), exportGateway(99, { error: ARCA_ERROR }), exportOptions),
    ).toMatchObject({ invoice: { number: 3 } });
    expect(shownErrors()).toContain('00003-00000099 y no se sabe si existe');
  });

  const shown = () => stripAnsi(output).replace(/[│┃╏║\s]+/g, ' ');
  const unreadable = (number: number) => row(number, { Tipo_expo: 3 });

  it('una con CAE y un tipo que no conocemos se saltea con un aviso; a mano, dice que existe', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '2'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(
      await pickExportVoucher(createSession([]), exportGateway(2, { broken: unreadable(2) }), exportOptions),
    ).toMatchObject({ invoice: { number: 3 } });
    expect(
      onlyChoices(at(script.chooseStep.mock.calls, 0)[1]).filter(({ value }) => typeof value === 'object'),
    ).toHaveLength(1);
    expect(shown()).toContain('No se muestra 1 comprobante, porque ARCLI no pudo leer sus datos: 00003-00000002.');
    expect(shownErrors()).toContain('00003-00000002 existe, con el CAE');
  });

  it('la que se saltea al "Cargar más" se avisa al llegar, una sola vez', async () => {
    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, '00003-00000003'],
    ]);

    await pickExportVoucher(createSession([]), exportGateway(1, { broken: unreadable(1) }), exportOptions);

    expect(shown().match(/No se muestra/g)).toHaveLength(1);
    expect(shown()).toContain('00003-00000001.');
  });

  it('si no se entiende ninguna de la primera tanda, no dice que no hay y deja cargar más', async () => {
    script = createScript([
      [/Cuál/, 'Cargar más'],
      [/Cuál/, '00003-00000001'],
    ]);

    const gateway = exportGateway(0);
    const original = gateway.getVoucher.bind(gateway);

    vi.spyOn(gateway, 'getVoucher').mockImplementation(async (query) =>
      query.number > 1
        ? exportGateway(query.number, { broken: unreadable(query.number) }).getVoucher(query)
        : original(query),
    );

    expect(await pickExportVoucher(createSession([]), gateway, exportOptions)).toMatchObject({
      invoice: { number: 1 },
    });
    expect(shown()).toContain('No se muestran 2 comprobantes');
    expect(shown()).toContain('00003-00000003 y 00003-00000002.');
    expect(shown()).not.toContain('No hay');
  });

  it('un error transitorio sale al menú sin hablar de emitir', async () => {
    const gateway = exportGateway(0);

    vi.spyOn(gateway, 'getVoucher').mockRejectedValue(new Error('Transacción Activa'));

    const error: unknown = await pickExportVoucher(createSession([]), gateway, exportOptions).catch(
      (reason: unknown) => reason,
    );

    expect(stripAnsi(formatCliError(error))).toContain('repetí la consulta');

    vi.spyOn(gateway, 'getLastVoucherNumber').mockRejectedValue(new Error('Transacción Activa'));
    expect(
      JSON.stringify(
        serializeCliError(
          await pickExportVoucher(createSession([]), gateway, exportOptions).catch((reason: unknown) => reason),
        ),
      ),
    ).toContain('repetí la consulta');
  });

  it('al buscar a mano, un error transitorio tampoco', async () => {
    const gateway = exportGateway(0);
    const original = gateway.getVoucher.bind(gateway);

    vi.spyOn(gateway, 'getVoucher').mockImplementation(async (query) =>
      query.number === 99 ? Promise.reject(new Error('Transacción Activa')) : original(query),
    );
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
    ]);

    const error: unknown = await pickExportVoucher(createSession([]), gateway, exportOptions).catch(
      (reason: unknown) => reason,
    );

    expect(JSON.stringify(serializeCliError(error))).toContain('repetí la consulta');
  });

  it('si no se entiende ninguna y no hay más, solo ofrece buscarla a mano', async () => {
    const gateway = exportGateway(0);

    vi.spyOn(gateway, 'getVoucher').mockImplementation(async (query) =>
      exportGateway(query.number, { broken: unreadable(query.number) }).getVoucher(query),
    );
    script = createScript([[/Cuál/, BACK]]);

    expect(await pickExportVoucher(createSession([], 3), gateway, exportOptions)).toBe(BACK);
    expect(script.chooseStep.mock.calls[0]?.[1]).toHaveLength(1);
  });

  it('si falla la primera tanda y al reintentar saltea una, la avisa y no dice que no hay', async () => {
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, '00003-00000003'],
    ]);

    const gateway = exportGateway(2, { once: true });
    const original = gateway.getVoucher.bind(gateway);
    let calls = 0;

    vi.spyOn(gateway, 'getVoucher').mockImplementation(async (query) =>
      query.number === 2 && ++calls > 1
        ? exportGateway(2, { broken: unreadable(2) }).getVoucher(query)
        : original(query),
    );

    await pickExportVoucher(createSession([]), gateway, exportOptions);

    expect(shown()).toContain('No se muestra 1 comprobante');
    expect(shown()).not.toContain('No hay');
  });
});

describe('pickNoteInvoice', () => {
  it('una que no existe en un PV de web service vuelve a la lista', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '99'],
      [/Cuál/, BACK],
    ]);

    expect(await pickNoteInvoice(createSession([invoice(1)]), options)).toBe(BACK);
  });

  describe('una importada que ARCA no da', () => {
    const imported = (puntoVenta: number) => {
      localData.store = () =>
        memoryVoucherRecordStore([
          { ...storedInvoice(invoice(15), { puntoVenta, tipo: 11 }), detalleCompleto: false, fuente: 'importado' },
        ]);
      onTestFinished(() => {
        localData.store = undefined;
      });
    };
    const shown = () => stripAnsi(output).replace(/[│┃╏\s]+/g, ' ');

    it('en un PV de web service dice que está guardada y vuelve a la lista', async () => {
      imported(3);
      script = createScript([...searchByHand('3'), [/Cuál/, BACK]]);

      expect(await pickNoteInvoice(createSession([invoice(1)]), options)).toBe(BACK);
      expect(shown()).toContain(
        'La factura C N° 00003-00000015 está guardada en esta computadora, pero ARCA no da su detalle.',
      );
      expect(shown()).not.toContain('No existe');
    });

    it('en un PV de otro sistema lo dice y sigue preguntando sus datos', async () => {
      imported(50);
      script = createScript(searchByHand('50'));

      expect(await pickNoteInvoice(createSession([invoice(1)]), options)).toEqual({
        number: 15,
        origin: 'other',
        otherSystem: true,
        pointOfSale: 50,
      });
      expect(shown()).toContain(
        'La factura C N° 00050-00000015 está guardada en esta computadora, pero ARCA no da su detalle y el punto de venta 50 no es de web service. Si es de Comprobantes en línea',
      );
    });
  });

  const searchByHand = (pointOfSale: string) =>
    [
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, pointOfSale],
      [/Número/, '15'],
    ] as const;

  describe.each([600, 10005, 11002])('con el error %i de ARCA (ERR-1)', (code) => {
    it('en un PV de otro sistema la acepta igual que con el 602 (REGLAS-17)', async () => {
      const session = createSession([invoice(1)]);

      failQueryOf(session, 15, { code });
      script = createScript(searchByHand('50'));

      expect(await pickNoteInvoice(session, options)).toEqual({
        number: 15,
        origin: 'other',
        otherSystem: true,
        pointOfSale: 50,
        queryReason: `${code} ValidacionDeToken`,
      });
      expect(shownErrors()).toBe('');

      const shown = stripAnsi(output).replace(/[│┃╏\s]+/g, ' ');

      expect(shown).toContain(
        `No se pudo consultar la factura C N° 00050-00000015 en ARCA (${code} ValidacionDeToken) y el punto de venta 50 no es de web service. Si es de Comprobantes en línea`,
      );
      expect(shown).not.toContain('ARCA no tiene');
    });

    it('en un PV propio muestra el error y vuelve a la lista', async () => {
      const session = createSession([invoice(1)]);

      failQueryOf(session, 15, { code });
      script = createScript([...searchByHand('3'), [/Cuál/, BACK]]);

      expect(await pickNoteInvoice(session, options)).toBe(BACK);
      expect(shownErrors()).toContain(`${code} ValidacionDeToken`);
      expect(stripAnsi(output)).not.toMatch(/No existe|ARCA no tiene/);
    });

    it('en un PV propio, con la lista vacía y el último número en 0, muestra el error y vuelve a la lista', async () => {
      const session = createSession([]);

      getSalesPoints.mockResolvedValueOnce([]);
      failQueryOf(session, 15, { code });
      script = createScript([...searchByHand('3'), [/Cuál/, BACK]]);

      expect(await pickNoteInvoice(session, options)).toBe(BACK);
      expect(shownErrors()).toContain(`${code} ValidacionDeToken`);
    });

    it('si no se puede clasificar el PV, muestra el error original y vuelve a la lista', async () => {
      const session = createSession([invoice(1)]);

      // Una para la lista del punto de venta y otra para clasificarlo: un error no queda en la cache.
      getSalesPoints.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'));
      vi.mocked(session.historyGateway.getLastNumber).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('x'));
      failQueryOf(session, 15, { code });
      script = createScript([...searchByHand('50'), [/Cuál/, BACK]]);

      expect(await pickNoteInvoice(session, options)).toBe(BACK);
      expect(shownErrors()).toContain(`${code} ValidacionDeToken`);
      expect(shownErrors()).not.toContain('timeout');
    });
  });

  it('la lista del punto de venta y la clasificación del asociado consultan ARCA una sola vez (TUI-38)', async () => {
    const session = createSession([invoice(1)]);

    failQueryOf(session, 15, { code: 600 });
    script = createScript(searchByHand('50'));

    expect(await pickNoteInvoice(session, options)).toMatchObject({ origin: 'other', pointOfSale: 50 });
    expect(script.chooseOrTypeStep.mock.calls).toHaveLength(1);
    expect(getSalesPoints).toHaveBeenCalledTimes(1);
  });

  it('si no se puede saber de qué sistema es el PV, la acepta igual y lo dice', async () => {
    // Una para la lista del punto de venta y otra para clasificarlo: un error no queda en la cache.
    getSalesPoints
      .mockRejectedValueOnce(new Error('ARCA no responde'))
      .mockRejectedValueOnce(new Error('ARCA no responde'));

    const session = createSession([]);

    vi.mocked(session.historyGateway.getLastNumber)
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new Error('ARCA no responde'));
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '50'],
      [/Número/, '15'],
    ]);

    expect(await pickNoteInvoice(session, options)).toEqual({
      number: 15,
      origin: 'unknown',
      otherSystem: true,
      pointOfSale: 50,
    });
    expect(stripAnsi(output).replace(/[│\s]+/g, ' ')).toContain(
      'no se pudo consultar si el punto de venta 50 es de web service',
    );
  });
});

it('el aviso de un PV de otro sistema lo nombra', () => {
  expect(missingNonWebServiceInvoiceNotice(FC, 50, 15, 'other')).toContain('el punto de venta 50 no es de web service');
});

describe('una A, B o C que existe y no se puede leer (ARQ-22)', () => {
  it('la lista la saltea con un aviso; a mano, dice que existe', async () => {
    const session = createSession([invoice(2), invoice(3)]);

    makeUnreadable(session, 2);
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '2'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 3 } });
    expect(stripAnsi(output).replace(/[│┃╏║\s]+/g, ' ')).toContain(
      'No se muestra 1 comprobante, porque ARCLI no pudo leer sus datos: 00003-00000002.',
    );
    expect(shownErrors()).toContain('00003-00000002 existe, con el CAE');
  });
});

describe('una nota sobre una A, B o C que existe y no se puede leer (ARQ-22)', () => {
  it('no la toma como de otro sistema ni habla de emitir, y vuelve a la lista', async () => {
    const session = createSession([invoice(2), invoice(3)]);

    makeUnreadable(session, 2);
    // El punto de venta no figura como de web service.
    getSalesPoints.mockResolvedValueOnce([{ blocked: false, number: 99 }]);
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '2'],
      [/Cuál/, '00003-00000003'],
    ]);

    expect(await pickNoteInvoice(session, options)).toMatchObject({ invoice: { number: 3 } });

    const shown = stripAnsi(output).replace(/[│┃╏║\s]+/g, ' ');

    expect(shown).toContain(
      'La factura C 00003-00000002 existe en ARCA, pero ARCLI no pudo leer sus datos para copiarlos. Elegí otro comprobante o emití la nota con un comando.',
    );
    expect(errors).toBe('');
    expect(shown).not.toContain('Comprobantes en línea');
  });
});

/**
 * ARQ-24: si ARCA contesta sin el último número, la lista no puede decir "No hay" (con eso se verifica una emisión):
 * sale el error, como cualquier otro del último número, y no se pregunta nada.
 */
describe('el selector, si ARCA contesta sin el último número (ARQ-24)', () => {
  function withoutLastNumber(session: InteractiveSession): InteractiveSession {
    const real = new ArcaVoucherHistoryGateway({
      electronicBillingService: { getLastVoucher: async () => ({}) },
      genericService: { call: vi.fn() },
    } as unknown as ArcaClient);

    return { ...session, historyGateway: real };
  }

  const exportWithoutLastNumber = () =>
    new ArcaExportGateway(
      {
        wsfexService: {
          getCmp: vi.fn(),
          getLastCmp: async () => ({
            FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: {} },
          }),
        },
      } as unknown as ArcaClient,
      async () => ({ Cuit: 1, Sign: 'firma', Token: 'token' }),
    );

  it.each([
    ['pickInvoice', pickInvoice],
    ['pickNoteInvoice', pickNoteInvoice],
  ] as const)('%s: ARCA_LAST_VOUCHER_ERROR sin decir que no hay', async (_name, pick) => {
    script = createScript([]);

    const error: unknown = await pick(withoutLastNumber(createSession([])), options).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 'ARCA_LAST_VOUCHER_ERROR', details: { errores: [] } });
    expect(stripAnsi(output)).not.toContain('No hay');
  });

  it('pickExportVoucher: ARCA_EXPORT_ERROR sin decir que no hay', async () => {
    script = createScript([]);

    const error: unknown = await pickExportVoucher(createSession([]), exportWithoutLastNumber(), {
      ...options,
      voucherKind: EXPORT_VOUCHER_KIND,
    }).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 'ARCA_EXPORT_ERROR', details: { errores: [] } });
    expect(stripAnsi(output)).not.toContain('No hay');
  });
});

/*
 * Solo las páginas de "Cargar más" usan la base con intentos cortos (`responsive`), que no cambia el texto del spinner:
 * la primera tanda, "Volver a cargar" y el número a mano siguen con la de siempre.
 */
describe('qué base usa cada búsqueda del selector', () => {
  afterEach(async () => {
    localData.store = undefined;
    await finishPageSaves();
  });

  it('las páginas, la de intentos cortos; la primera tanda, "Volver a cargar" y a mano, la de siempre', async () => {
    const calls: string[] = [];
    const store = memoryVoucherRecordStore();

    // Cada base anota sus escrituras con cómo se abrió.
    localData.store = (storeOptions) => {
      const kind = storeOptions.responsive ? 'página' : 'base';

      return {
        ...store,
        recordLastNumber: async (...args) => {
          calls.push(`${kind}: recordLastNumber`);

          return store.recordLastNumber(...args);
        },
        save: async (record) => {
          calls.push(`${kind}: save`);

          return store.save(record);
        },
        saveAll: async (list) => {
          calls.push(`${kind}: saveAll`);

          return store.saveAll(list);
        },
      };
    };

    const session = createSession(
      [1, 2, 3, 4, 5].map((number) => ({
        ...invoice(number),
        cae: `8640094083469${number}`,
        emissionType: 'CAE' as const,
      })),
    );

    failQueryOf(session, 4, { once: true });
    script = createScript([
      [/Cuál/, 'Volver a cargar'],
      [/Cuál/, 'Cargar más'],
      [/Cuál/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/Número/, '1'],
    ]);

    expect(await pickInvoice(session, options)).toMatchObject({ invoice: { number: 1 } });
    expect(calls).toEqual(['base: recordLastNumber', 'base: saveAll', 'página: saveAll', 'base: save']);
  });
});
