import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import type { ParameterEntry } from '../../../modules/parameters/parameters';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { legendLinesOf, listingPanels, offCenter, plainText } from '../../../testing/terminal-layout';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { runHistoryFlow } from '../history.flow';
import { runInvoiceFlow } from '../invoice.flow';
import { runMonotributoQuery } from '../monotributo.flow';
import type { FilterListRow } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';
import { runStatusFlow } from '../status.flow';

import { createScript, RETURN_TO_QUERIES, type ScriptedAnswer } from './script';

let script = createScript([]);

const getTaxpayer = vi.fn<(cuit: number) => Promise<null | Taxpayer>>();
const getObligation = vi.fn(async () => ({ minimumAmount: 3_958_316, obligated: true }));
const listVouchers = vi.fn(async () => []);
const listTable = vi.fn<(table: string) => Promise<ParameterEntry[]>>();
const createExportGateway = vi.fn(() => ({ getIncoterms: async () => [{ code: 'FOB', name: 'Free on board' }] }));
const getQuotation = vi.fn(async (currency: string) => ({ currency, date: '20261116', rate: 1234.5 }));

vi.mock('../../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public getTaxpayer = getTaxpayer;
  },
}));
vi.mock('../../../services/arca/arca-fce-obligation.gateway', () => ({
  ArcaFceObligationGateway: class {
    public getObligation = getObligation;
  },
}));
vi.mock('../../../services/arca/arca-fce-status.gateway', () => ({
  ArcaFceStatusGateway: class {
    public listVouchers = listVouchers;
  },
}));
vi.mock('../../../services/arca/arca-parameters.gateway', () => ({
  ArcaParametersGateway: class {
    public getQuotation = getQuotation;
    public getSalesPoints = async () => [];
    public listTable = listTable;
  },
}));
vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway = createExportGateway;
  },
}));
vi.mock('../history.flow', () => ({ runHistoryFlow: vi.fn() }));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn() }));
vi.mock('../monotributo.flow', () => ({ runMonotributoQuery: vi.fn() }));
vi.mock('../status.flow', () => ({ runStatusFlow: vi.fn() }));

/** Filas que mostro la ultima lista filtrable, para revisar el orden y el encabezado. */
const filterLists: Array<{ header?: string; message: string; rows: readonly string[] }> = [];

/** Elige de una lista filtrable la primera fila que contiene la respuesta del guion, como si se la escribiera. */
function pickFromRows<T>(answer: ScriptedAnswer, rows: ReadonlyArray<FilterListRow<T>>): T | typeof BACK {
  if (answer === BACK) {
    return BACK;
  }

  const row = rows.find((item) => item.label.includes(String(answer)));

  if (!row) {
    throw new Error(`"${String(answer)}" no esta en la lista: ${rows.map((item) => item.label).join(' | ')}`);
  }

  return row.value;
}

vi.mock('../prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../prompts')>();

  return {
    BACK_CHOICE: original.BACK_CHOICE,
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    browseFilterList: async (message: string, rows: readonly string[], options: { header?: string }) => {
      filterLists.push({ header: options.header, message, rows });
    },
    chooseFromFilterList: async <T>(
      message: string,
      rows: ReadonlyArray<FilterListRow<T>>,
      options: { header?: string },
    ) => {
      filterLists.push({ header: options.header, message, rows: rows.map((row) => row.label) });

      // Como si se escribiera en el filtro: el guion dice que fila elegir.
      return pickFromRows(await script.askTextStep(message), rows);
    },
    chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
      script.chooseStep(message, [
        { name: yesLabel, value: true },
        { name: noLabel, value: false },
      ]),
    FILTER_LIST_EXTRA_LINES: original.FILTER_LIST_EXTRA_LINES,
    fitPageSize: (count: number) => Math.max(12, count),
    isPromptCancellation: original.isPromptCancellation,
  };
});

const TAXPAYER: Taxpayer = {
  activities: [],
  address: 'Av. Siempreviva 742, CABA',
  cuit: 20201797064,
  ivaCondition: 'responsable-inscripto',
  keyStatus: 'ACTIVO',
  monotributoCategory: null,
  monotributoCategoryLetter: null,
  monotributoCategorySince: null,
  name: 'Empresa de Ejemplo SRL',
  notices: [],
  personType: 'juridica',
  taxes: [],
};

function createSession(config: Record<string, unknown> = {}): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: { cert: {}, entornoPorDefecto: 'testing', key: {}, output: {}, ...config },
      context: { cuit: 20333333334 },
      cuit: 20333333334,
      environment: 'testing',
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

let output = '';
let errors = '';

describe('Consultas del modo interactivo', () => {
  beforeEach(() => {
    output = '';
    errors = '';
    filterLists.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      errors += String(chunk);

      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    getTaxpayer.mockReset();
    listTable.mockReset();
    vi.mocked(runInvoiceFlow).mockReset();
    expect(script.remaining()).toBe(0);
  });

  it('"Mis comprobantes" corre lo que antes era "Consultar comprobantes" y vuelve al submenú', async () => {
    script = createScript([
      [/consultar/, 'Mis comprobantes'],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(runHistoryFlow).toHaveBeenCalledTimes(1);
  });

  // Antes en el menú principal (11/12): así el menú entra en 80x24 sin esperar a ARCA.
  it('"Estado de ARCA" es la última opción, avisa que se mostró y vuelve al submenú', async () => {
    const onStatusShown = vi.fn();

    script = createScript([[/consultar/, 'Estado de ARCA'], RETURN_TO_QUERIES, [/consultar/, BACK]]);

    await runQueriesMenu(createSession(), onStatusShown);

    const names = (script.chooseStep.mock.calls[0]?.[1] ?? []).map((choice) =>
      stripAnsi((choice as { name: string }).name),
    );

    expect(names.at(-1)).toContain('Estado de ARCA');
    expect(runStatusFlow).toHaveBeenCalledTimes(1);
    expect(onStatusShown).toHaveBeenCalledTimes(1);
  });

  it('"Categorías del monotributo" va entre monedas y tablas, y vuelve al submenú', async () => {
    script = createScript([
      [/consultar/, 'Categorías del monotributo'],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    const names = (script.chooseStep.mock.calls[0]?.[1] ?? []).map((choice) =>
      stripAnsi((choice as { name: string }).name),
    );

    expect(runMonotributoQuery).toHaveBeenCalledTimes(1);
    expect(names.findIndex((name) => name.startsWith('Categorías del monotributo'))).toBe(
      names.findIndex((name) => name.startsWith('Monedas y cotizaciones')) + 1,
    );
    expect(names.findIndex((name) => name.startsWith('Tablas de ARCA'))).toBe(
      names.findIndex((name) => name.startsWith('Categorías del monotributo')) + 1,
    );
  });

  describe('datos de un CUIT', () => {
    it('muestra el padrón y emite una factura con el CUIT y la condición IVA cargados', async () => {
      getTaxpayer.mockResolvedValueOnce(TAXPAYER);
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20-20179706-4'],
        [/emitimos una factura a Empresa de Ejemplo SRL/, 'Emitir una factura a este CUIT'],
      ]);

      await runQueriesMenu(createSession());

      expect(getTaxpayer).toHaveBeenCalledWith(20201797064);
      expect(stripAnsi(output)).toContain('PADRÓN DE ARCA');
      expect(runInvoiceFlow).toHaveBeenCalledWith(expect.anything(), undefined, {
        address: 'Av. Siempreviva 742, CABA',
        cuit: 20201797064,
        ivaCondition: 'responsable-inscripto',
        name: 'Empresa de Ejemplo SRL',
      });
    });

    it('volver desde la factura vuelve a la pregunta; "No, volver", al submenú', async () => {
      getTaxpayer.mockResolvedValueOnce(TAXPAYER);
      vi.mocked(runInvoiceFlow).mockResolvedValueOnce(BACK);
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20201797064'],
        [/emitimos una factura/, 'Emitir una factura a este CUIT'],
        [/emitimos una factura/, 'No, volver'],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      expect(runInvoiceFlow).toHaveBeenCalledTimes(1);
    });

    it('un CUIT que no está en el padrón muestra el error y vuelve al submenú', async () => {
      getTaxpayer.mockResolvedValueOnce(null);
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20333333334'],
        RETURN_TO_QUERIES,
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      expect(stripAnsi(errors)).toContain('no figura en el padrón');
      expect(stripAnsi(errors)).toContain('20201797064');
    });

    it('un error de red de ARCA se muestra y vuelve al submenú, sin salir', async () => {
      getTaxpayer.mockRejectedValueOnce(new Error('socket hang up'));
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20333333334'],
        RETURN_TO_QUERIES,
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      expect(stripAnsi(errors)).toContain('socket hang up');
    });

    it('Ctrl+C no se queda en el submenú: vuelve al menú principal', async () => {
      const cancellation = Object.assign(new Error('cancelado'), { name: 'ExitPromptError' });

      getTaxpayer.mockRejectedValueOnce(cancellation);
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20333333334'],
      ]);

      await expect(runQueriesMenu(createSession())).rejects.toThrow('cancelado');
    });
  });

  it('si un cliente recibe FCE, con la fecha de hoy', async () => {
    script = createScript([
      [/consultar/, 'Si un cliente recibe FCE'],
      [/CUIT del cliente/, '20201797064'],
      RETURN_TO_QUERIES,
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(getObligation).toHaveBeenCalledWith(20201797064, expect.stringMatching(/^\d{8}$/));
    expect(stripAnsi(output)).toContain('RÉGIMEN FCE MIPYMES');
  });

  it('estado de las FCE: las que te hicieron, como `arcli fce estado --recibidas`', async () => {
    script = createScript([
      [/consultar/, 'Estado de las FCE'],
      [/Cuáles/, 'Las que te hicieron'],
      RETURN_TO_QUERIES,
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(listVouchers).toHaveBeenCalledWith(expect.objectContaining({ rol: 'receptor' }));
    expect(stripAnsi(output)).toContain('No hay FCE recibidas');
  });

  it('estado de las FCE: volver desde la pregunta no consulta', async () => {
    listVouchers.mockClear();
    script = createScript([
      [/consultar/, 'Estado de las FCE'],
      [/Cuáles/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(listVouchers).not.toHaveBeenCalled();
  });

  it('monedas y cotizaciones: dólar primero y sin pesos; muestra la cotización y vuelve a la lista', async () => {
    listTable.mockResolvedValueOnce([
      { description: 'Pesos Argentinos', id: 'PES' },
      { description: 'Euro', id: '060' },
      { description: 'Dólar Estadounidense', id: 'DOL' },
    ]);
    script = createScript([
      [/consultar/, 'Monedas y cotizaciones'],
      [/moneda/, 'Euro'],
      [/moneda/, 'Euro'],
      [/moneda/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(listTable).toHaveBeenCalledWith('monedas');
    expect(filterLists[0]?.header).toMatch(/CÓDIGO\s+MONEDA/);
    expect(filterLists[0]?.rows.map((row) => row.split(/\s+/)[0])).toEqual(['DOL', '060']);
    // ARCA da la cotización de a una moneda; la segunda vez sale de lo ya consultado.
    expect(getQuotation).toHaveBeenCalledTimes(1);
    expect(getQuotation).toHaveBeenCalledWith('060');
    expect(stripAnsi(output)).toContain('COTIZACIÓN OFICIAL');
    // El nombre sale de la tabla de monedas, sin otra consulta a ARCA.
    expect(stripAnsi(output)).toMatch(/Moneda\s+Euro \(060\)/);
  });

  describe('tablas de ARCA', () => {
    it('ofrece las tablas de `arcli parametros` menos monedas, con la ayuda abajo', async () => {
      script = createScript([
        [/consultar/, 'Tablas de ARCA'],
        [/tabla/, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      const [, choices] = script.chooseStep.mock.calls[1] ?? [];

      expect(choices).toHaveLength(14);
      expect(choices).not.toContainEqual(expect.objectContaining({ value: 'monedas' }));
      expect(choices?.[0]).toMatchObject({
        description: expect.stringContaining('--alicuota'),
        name: 'Alícuotas de IVA',
      });
      expect(createExportGateway).not.toHaveBeenCalled();
    });

    it('una de exportación sale de WSFEX, en el mismo menú', async () => {
      script = createScript([
        [/consultar/, 'Tablas de ARCA'],
        [/tabla/, 'Incoterms (exportación)'],
        [/tabla/, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      expect(stripAnsi(output)).toMatch(/FOB\s+Free on board/);
      expect(stripAnsi(output)).toContain('`--incoterm`');
      expect(listTable).not.toHaveBeenCalled();
    });

    it('una tabla corta va en su panel, con encabezado y ayuda', async () => {
      listTable.mockResolvedValueOnce([
        { description: 'Productos', id: '1' },
        { description: 'Servicios', id: '2' },
      ]);
      script = createScript([
        [/consultar/, 'Tablas de ARCA'],
        [/tabla/, 'Conceptos'],
        [/tabla/, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      const text = stripAnsi(output);

      expect(text).toMatch(/CÓDIGO\s+CONCEPTO/);
      expect(text).toContain('`--concepto` va con el nombre');
      expect(filterLists).toHaveLength(0);
    });

    it('la ayuda de la tabla corta va afuera del panel, centrada, sin el divisor ═ de adentro', async () => {
      listTable.mockResolvedValueOnce([
        { description: 'Productos', id: '1' },
        { description: 'Servicios', id: '2' },
      ]);
      script = createScript([
        [/consultar/, 'Tablas de ARCA'],
        [/tabla/, 'Conceptos'],
        [/tabla/, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      const panel = listingPanels(output).find((item) => item.inside.some((line) => line.includes('CONCEPTO')));
      const legend = legendLinesOf(panel ?? { after: [], inside: [], width: 0 }).map(plainText);
      const help = '`--concepto` va con el nombre: `productos`, `servicios` o `productos-servicios`.';

      expect((panel?.inside ?? []).map(plainText).join('\n')).not.toMatch(/═|--concepto/);
      expect(legend.map((line) => line.trim())).toEqual([help]);
      expect(offCenter(legend[0] ?? '', panel?.width ?? 0)).toBeLessThanOrEqual(0.5);
    });

    it('una tabla que no entra en una página (`filasPorLista`) va en la lista filtrable', async () => {
      listTable.mockResolvedValueOnce(
        Array.from({ length: 6 }, (_, index) => ({ description: `Tributo ${index + 1}`, id: String(index + 1) })),
      );
      script = createScript([
        [/consultar/, 'Tablas de ARCA'],
        [/tabla/, 'Tributos'],
        [/tabla/, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession({ filasPorLista: 5 }));

      expect(filterLists).toEqual([
        { header: expect.stringMatching(/CÓDIGO\s+TRIBUTO/), message: 'Tributos', rows: expect.any(Array) },
      ]);
      expect(filterLists[0]?.rows).toHaveLength(6);
    });
  });
});

describe('Consultas: volver, datos que faltan y tablas vacias', () => {
  beforeEach(() => {
    output = '';
    errors = '';
    filterLists.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      errors += String(chunk);

      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    getTaxpayer.mockReset();
    listTable.mockReset();
    getObligation.mockClear();
    vi.mocked(runInvoiceFlow).mockReset();
    expect(script.remaining()).toBe(0);
  });

  it('volver al pedir el CUIT del padrón o el del cliente FCE no consulta ARCA', async () => {
    script = createScript([
      [/consultar/, 'Datos de un CUIT'],
      [/CUIT a consultar/, BACK],
      [/consultar/, 'Si un cliente recibe FCE'],
      [/CUIT del cliente/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(getTaxpayer).not.toHaveBeenCalled();
    expect(getObligation).not.toHaveBeenCalled();
  });

  it('un CUIT sin nombre, domicilio ni condición en el padrón se nombra por su número y la factura los pregunta', async () => {
    getTaxpayer.mockResolvedValueOnce({ ...TAXPAYER, address: null, ivaCondition: null, name: null });
    vi.mocked(runInvoiceFlow).mockResolvedValueOnce(undefined);
    script = createScript([
      [/consultar/, 'Datos de un CUIT'],
      [/CUIT a consultar/, '20-20179706-4'],
      [/Le emitimos una factura a 20-20179706-4/, 'Emitir una factura a este CUIT'],
    ]);

    await runQueriesMenu(createSession());

    expect(runInvoiceFlow).toHaveBeenCalledWith(expect.anything(), undefined, {
      address: undefined,
      cuit: 20201797064,
      ivaCondition: undefined,
      name: undefined,
    });
  });

  it('sin puntos de venta en ARCA, la tabla lo muestra vacía sin romperse', async () => {
    script = createScript([
      [/consultar/, 'Tablas de ARCA'],
      [/tabla/, 'Puntos de venta'],
      [/tabla/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(errors).toBe('');
    expect(stripAnsi(output).toUpperCase()).toContain('PUNTOS DE VENTA');
    expect(filterLists).toHaveLength(0);
  });

  it('una tabla de ARCA vacía tampoco rompe, y al volver queda marcada la elegida', async () => {
    listTable.mockResolvedValueOnce([]);
    script = createScript([
      [/consultar/, 'Tablas de ARCA'],
      [/tabla/, 'Conceptos'],
      [/tabla/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(errors).toBe('');
    expect(script.chooseStep.mock.calls[2]?.[2]).toBe('conceptos');
  });

  it('si ARCA no devuelve monedas, la lista queda vacía y se puede volver', async () => {
    listTable.mockResolvedValueOnce([]);
    script = createScript([
      [/consultar/, 'Monedas y cotizaciones'],
      [/moneda/, BACK],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(filterLists[0]?.rows).toEqual([]);
    expect(getQuotation).not.toHaveBeenCalledWith(expect.anything());
  });

  it('si ARCA falla al leer una tabla, avisa y sigue en el submenú', async () => {
    listTable.mockRejectedValueOnce(new Error('ETIMEDOUT: ARCA tardó demasiado'));
    script = createScript([
      [/consultar/, 'Tablas de ARCA'],
      [/tabla/, 'Conceptos'],
      RETURN_TO_QUERIES,
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(stripAnsi(errors)).toContain('ETIMEDOUT');
  });
});
