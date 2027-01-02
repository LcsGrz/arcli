import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../ui';
import { createProgram } from '../program';

// Los comandos de consulta con ARCA mockeado: runtime, cliente y gateways. Verifican el armado de la consulta, la
// salida en texto o JSON y los errores, sin red.
const runtime = {
  certificateNotices: [],
  config: { emisor: {}, filasPorLista: undefined as number | undefined },
  cuit: 20111111112,
  environment: 'testing' as const,
  outputJson: false,
  pointOfSale: 3 as number | undefined,
};

// `consultar` lee la config sin el certificado (`loadLocalRuntime`); en testing va siempre a ARCA.
vi.mock('../arca-runtime', () => ({ loadLocalRuntime: () => runtime, resolveArcaRuntime: () => runtime }));

vi.mock('../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): object {
      return {};
    }
    public createExportGateway(): object {
      return createExportGateway();
    }
  },
}));

const createExportGateway = vi.fn();
const parameters = {
  getQuotation: vi.fn(),
  getSalesPoints: vi.fn(),
  getServerStatus: vi.fn(),
  listTable: vi.fn(),
};
const history = { getLastNumber: vi.fn(), getVoucher: vi.fn() };
const padron = { getTaxpayer: vi.fn() };
const fce = { getObligation: vi.fn() };
const fceStatus = { listVouchers: vi.fn() };

vi.mock('../../services/arca/arca-parameters.gateway', () => ({
  ArcaParametersGateway: class {
    public constructor() {
      return parameters;
    }
  },
}));
vi.mock('../../services/arca/arca-voucher-history.gateway', () => ({
  ArcaVoucherHistoryGateway: class {
    public constructor() {
      return history;
    }
  },
}));
vi.mock('../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public constructor() {
      return padron;
    }
  },
}));
vi.mock('../../services/arca/arca-fce-obligation.gateway', () => ({
  ArcaFceObligationGateway: class {
    public constructor() {
      return fce;
    }
  },
}));
vi.mock('../../services/arca/arca-fce-status.gateway', () => ({
  ArcaFceStatusGateway: class {
    public constructor() {
      return fceStatus;
    }
  },
}));

vi.mock('../../services/arca/wsfex-status', () => ({
  fetchWsfexServerStatus: async () => ({ app: 'OK', auth: 'OK', db: 'OK' }),
}));

const written: string[] = [];

function output(): string {
  return written.join('');
}

async function run(...args: string[]): Promise<void> {
  await createProgram().parseAsync(['node', 'arcli', ...args]);
}

beforeEach(() => {
  runtime.outputJson = false;
  runtime.pointOfSale = 3;
  runtime.config.filasPorLista = undefined;
  for (const mock of [
    ...Object.values(parameters),
    ...Object.values(history),
    padron.getTaxpayer,
    fce.getObligation,
    fceStatus.listVouchers,
  ]) {
    mock.mockReset();
  }
  written.length = 0;
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));

    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('arcli parametros', () => {
  it('cotizacion: pide la moneda y devuelve el JSON', async () => {
    runtime.outputJson = true;
    parameters.getQuotation.mockResolvedValue({ currency: 'DOL', date: '20261105', rate: 1452.5 });

    await run('parametros', 'cotizacion', 'USD', '--json');

    expect(parameters.getQuotation).toHaveBeenCalledWith('USD');
    expect(JSON.parse(output())).toEqual({ cotizacion: 1452.5, entorno: 'testing', fecha: '20261105', moneda: 'DOL' });
  });

  it('cotizacion sin moneda es un error de entrada, sin consultar', async () => {
    await expect(run('parametros', 'cotizacion')).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(parameters.getQuotation).not.toHaveBeenCalled();
  });

  it('puntos-venta: lista los de ARCA', async () => {
    runtime.outputJson = true;
    parameters.getSalesPoints.mockResolvedValue([{ blocked: false, emissionType: 'CAE - RECE', number: 3 }]);

    await run('parametros', 'puntos-venta', '--json');

    expect(JSON.parse(output())).toMatchObject({ tabla: 'puntos-venta', valores: [{ id: '3' }] });
  });

  it('una de exportación se lee de WSFEX, y una de wsfe no lo toca', async () => {
    runtime.outputJson = true;
    createExportGateway.mockReturnValue({ getDestinationCountries: async () => [{ code: 203, name: 'BRASIL' }] });

    await run('parametros', 'paises', '--json');

    expect(JSON.parse(output())).toEqual({
      entorno: 'testing',
      tabla: 'paises',
      valores: [{ descripcion: 'BRASIL', detalle: null, id: '203', vigenteHasta: null }],
    });
    expect(parameters.listTable).not.toHaveBeenCalled();

    createExportGateway.mockClear();
    parameters.listTable.mockResolvedValue([]);
    await run('parametros', 'comprobantes', '--json');

    expect(createExportGateway).not.toHaveBeenCalled();
  });

  it('una tabla en texto', async () => {
    parameters.listTable.mockResolvedValue([{ description: 'Factura A', id: '1' }]);

    await run('parametros', 'comprobantes');

    expect(parameters.listTable).toHaveBeenCalledWith('comprobantes');
    expect(output()).toContain('Factura A');
  });
});

describe('arcli estado', () => {
  it('si ARCA no responde es ARCA_UNAVAILABLE', async () => {
    parameters.getServerStatus.mockRejectedValue(new Error('socket hang up'));

    await expect(run('estado')).rejects.toMatchObject({
      code: 'ARCA_UNAVAILABLE',
      message: 'ARCA no respondió: socket hang up',
    });
  });

  it('si ARCA contesta algo que no es XML, lo dice en vez de mostrar el objeto que lanza soap', async () => {
    parameters.getServerStatus.mockRejectedValue({ Fault: { faultcode: 500, faultstring: 'Invalid XML' } });

    await expect(run('estado')).rejects.toMatchObject({
      code: 'ARCA_UNAVAILABLE',
      message: 'ARCA no respondió: llegó una página de error en vez de la respuesta. Probá en unos minutos.',
    });
  });

  it('un error de archivo va traducido, con el mismo código', async () => {
    parameters.getServerStatus.mockRejectedValue(
      Object.assign(new Error("EACCES: permission denied, open '/Users/ana/x/y.json'"), {
        code: 'EACCES',
        path: '/Users/ana/x/y.json',
        syscall: 'open',
      }),
    );

    await expect(run('estado')).rejects.toMatchObject({
      code: 'ARCA_UNAVAILABLE',
      message: 'ARCA no respondió: No se pudo abrir .../x/y.json: no tenés permiso.',
    });
  });

  it('con --json devuelve listo y el punto de venta', async () => {
    runtime.outputJson = true;
    parameters.getServerStatus.mockResolvedValue({ app: 'OK', auth: 'OK', db: 'OK' });
    parameters.getSalesPoints.mockResolvedValue([]);

    await run('estado', '--json');

    expect(JSON.parse(output())).toMatchObject({ entorno: 'testing', puntoVenta: { numero: 3 } });
  });
});

describe('arcli ultimos y consultar', () => {
  it('ultimos usa filasPorLista de la config', async () => {
    runtime.outputJson = true;
    runtime.config.filasPorLista = 2;
    history.getLastNumber.mockResolvedValue(10);
    history.getVoucher.mockImplementation(async (number: number) => ({
      date: '20261105',
      documentNumber: 0,
      documentTypeCode: 99,
      ivaAmount: 0,
      netAmount: 100,
      number,
      total: 100,
    }));

    await run('ultimos', 'fc', '--json');

    expect(history.getLastNumber).toHaveBeenCalledWith(3, 11);
    expect(JSON.parse(output()).comprobantes).toHaveLength(2);
  });

  it('ultimos sin punto de venta es un error de entrada, sin consultar', async () => {
    runtime.pointOfSale = undefined;

    await expect(run('ultimos', 'fc')).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(history.getLastNumber).not.toHaveBeenCalled();
  });

  it('un tipo que no existe es un error de entrada', async () => {
    await expect(run('ultimos', 'xx')).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
  });

  it('consultar uno que no existe es VOUCHER_NOT_FOUND', async () => {
    history.getVoucher.mockResolvedValue(undefined);

    await expect(run('consultar', 'fb', '14', '--pv', '5')).rejects.toMatchObject({ code: 'VOUCHER_NOT_FOUND' });
    expect(history.getVoucher).toHaveBeenCalledWith(14, 5, 6);
  });

  it('consultar en texto', async () => {
    history.getVoucher.mockResolvedValue({
      cae: '75123456789012',
      date: '20261105',
      documentNumber: 0,
      documentTypeCode: 99,
      ivaAmount: 0,
      netAmount: 100,
      number: 14,
      total: 100,
    });

    await run('consultar', 'fc', '14');

    expect(output()).toContain('75123456789012');
  });
});

describe('arcli padron', () => {
  it('un CUIT que no figura es TAXPAYER_NOT_FOUND, con la sugerencia de testing', async () => {
    padron.getTaxpayer.mockResolvedValue(null);

    await expect(run('padron', '20111111112')).rejects.toMatchObject({
      code: 'TAXPAYER_NOT_FOUND',
      suggestion: expect.stringContaining('testing'),
    });
  });

  it('con --json devuelve el contribuyente', async () => {
    runtime.outputJson = true;
    padron.getTaxpayer.mockResolvedValue({
      activities: [],
      cuit: 20111111112,
      ivaCondition: 'responsable-monotributo',
      name: 'ANA GOMEZ',
      taxes: [],
    });

    await run('padron', '20-11111111-2', '--json');

    expect(padron.getTaxpayer).toHaveBeenCalledWith(20111111112);
    expect(JSON.parse(output())).toMatchObject({ condicionIva: 'responsable-monotributo', entorno: 'testing' });
  });
});

describe.each([['fce obligado'], ['fce-obligado']])('arcli %s', (name) => {
  const obligado = name.split(' ');

  it('consulta con la fecha de --fecha y devuelve el JSON', async () => {
    runtime.outputJson = true;
    fce.getObligation.mockResolvedValue({ minimumAmount: 3958316, obligated: true });

    await run(...obligado, '30546689979', '--fecha', '01/11/2026', '--json');

    expect(fce.getObligation).toHaveBeenCalledWith(30546689979, '20261101');
    expect(JSON.parse(output())).toMatchObject({ obligado: true });
  });

  it('un error de ARCA sale tal cual', async () => {
    fce.getObligation.mockRejectedValue(new Error('socket hang up'));

    await expect(run(...obligado, '30546689979')).rejects.toThrow('socket hang up');
  });
});

describe('arcli fce estado', () => {
  const DECEMBER = ['--desde', '1/12/2026', '--hasta', '31/12/2026'];
  const PENDING = {
    contraparte: { cuit: '30709965812', nombre: 'Empresa de Ejemplo SA' },
    estado: 'Recepcionado',
    estadoDesde: '2026-12-21T02:00:00.000Z',
    fecha: '2026-12-20',
    moneda: 'PES',
    numero: 8,
    puntoVenta: 3,
    tipo: 201,
    totalCentavos: 605000010,
    // Siempre a tiempo, sin fijar el reloj.
    vencimiento: '2999-01-12',
  };
  const EXPIRED = {
    ...PENDING,
    aceptacion: 'tacita',
    estado: 'Aceptado',
    fecha: '2026-12-02',
    numero: 2,
    tipo: 203,
    vencimiento: '2026-12-20',
  };

  it('pasa los filtros a ARCA y los devuelve en el JSON', async () => {
    runtime.outputJson = true;
    fceStatus.listVouchers.mockResolvedValue([PENDING, EXPIRED]);

    await run('fce', 'estado', ...DECEMBER, '--recibidas', '--estado', 'recibido', '--cuit', '30-70996581-2', '--json');

    expect(fceStatus.listVouchers).toHaveBeenCalledWith({
      cuit: '30709965812',
      estado: 'Recepcionado',
      periodo: { desde: '2026-12-01', hasta: '2026-12-31' },
      rol: 'receptor',
    });
    expect(JSON.parse(output())).toEqual({
      comprobantes: [
        {
          aceptacion: null,
          atajo: 'fcea',
          comprobante: 'Factura de crédito electrónica A',
          contestarHasta: '2999-01-12',
          emisor: { cuit: '30709965812', nombre: 'Empresa de Ejemplo SA' },
          estado: 'recibido',
          estadoDesde: '2026-12-21T02:00:00.000Z',
          fecha: '2026-12-20',
          moneda: 'PES',
          numero: 8,
          puntoVenta: 3,
          tipoArca: 201,
          total: 6050000.1,
        },
        expect.objectContaining({ aceptacion: 'tacita', atajo: 'ncea', contestarHasta: null, total: -6050000.1 }),
      ],
      cuit: '20111111112',
      entorno: 'testing',
      filtros: { cuit: '30709965812', estado: 'recibido' },
      periodo: { desde: '2026-12-01', hasta: '2026-12-31' },
      recibidas: true,
    });
  });

  it('en texto, el estado con su día en la Argentina y hasta cuándo se puede contestar', async () => {
    fceStatus.listVouchers.mockResolvedValue([PENDING, EXPIRED]);

    await run('fce', 'estado', ...DECEMBER);

    const text = stripAnsi(output());

    expect(text).toMatch(/fcea 00003-00000008\s+20\/12\/2026\s+Empresa de Ejemplo SA\s+\$ 6\.050\.000,10/);
    expect(text).toContain('Recibido (20/12/2026) · se puede contestar hasta el 12/01/2999');
    expect(text).toContain('Aceptado por vencerse el plazo (20/12/2026)');
    expect(text).toContain('2 comprobantes.');
    expect(text.match(/Si el plazo vence sin respuesta, ARCA la da por aceptada\./g)).toHaveLength(1);
  });

  it('una aceptada por el plazo y después informada: el texto no dice que se informó por el plazo; el JSON lo conserva', async () => {
    fceStatus.listVouchers.mockResolvedValue([{ ...EXPIRED, estado: 'InformadaAgDpto' }]);

    await run('fce', 'estado', ...DECEMBER);

    expect(stripAnsi(output())).toContain('Informado al agente de depósito (20/12/2026)');
    expect(stripAnsi(output())).not.toContain('por vencerse el plazo');

    written.length = 0;
    runtime.outputJson = true;
    await run('fce', 'estado', ...DECEMBER, '--json');

    expect(JSON.parse(output())).toMatchObject({ comprobantes: [{ aceptacion: 'tacita', estado: 'informado' }] });
  });

  it('sin resultados lo dice, con los días que miró', async () => {
    fceStatus.listVouchers.mockResolvedValue([]);

    await run('fce', 'estado', ...DECEMBER, '--recibidas', '--estado', 'rechazado');

    expect(stripAnsi(output()).replace(/[\s│]+/g, ' ')).toContain(
      'No hay FCE recibidas con esos filtros: 01/12/2026 a 31/12/2026, testing.',
    );
  });

  it('un estado que no existe es un error de entrada, sin consultar', async () => {
    await expect(run('fce', 'estado', '--estado', 'pagado')).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(fceStatus.listVouchers).not.toHaveBeenCalled();
  });
});

describe('arcli fce: solo agrupa las consultas', () => {
  it.each([
    [['fce', 'obligado', '--fecha', '01/11/2026', '30546689979']],
    [['fce', 'obligado', '30546689979', '-f', '01/11/2026']],
    [['fce', 'obligado', '--testing', '--json', '30546689979', '--fecha', '01/11/2026']],
    [['--json', 'fce', 'obligado', '30546689979', '--produccion', '--fecha=01/11/2026']],
  ])('%j llega a la consulta', async (argv) => {
    fce.getObligation.mockResolvedValue({ minimumAmount: 1, obligated: true });

    await run(...argv);

    expect(fce.getObligation).toHaveBeenCalledWith(30546689979, '20261101');
  });

  it.each([
    [['fce', 'a']],
    [['fce-estado']],
    [['fce', '--emitir', 'estado']],
    [['fce', 'estado', '--emitir']],
    [['fce', 'estado', '--monto', '100', '--emitir']],
    [['fce', 'obligado', '30546689979', '--cuit', '30546689979']],
  ])('%j es un error de uso, sin consultar', async (argv) => {
    await expect(run(...argv)).rejects.toMatchObject({ code: expect.stringMatching(/^commander\./) });
    expect(fce.getObligation).not.toHaveBeenCalled();
    expect(fceStatus.listVouchers).not.toHaveBeenCalled();
  });

  it('la ayuda general muestra `fce` y no el nombre viejo', () => {
    const program = createProgram();
    const names = program
      .createHelp()
      .visibleCommands(program)
      .map((command) => command.name());

    expect(names).toContain('fce');
    expect(names).not.toContain('fce-obligado');
  });
});
