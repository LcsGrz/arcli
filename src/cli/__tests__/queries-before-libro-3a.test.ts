import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openSqliteVoucherRecordStore } from '../../services/data';
import { createProgram } from '../program';

/**
 * LIBRO-1 PR 2 guarda al emitir, pero `consultar` y `ultimos` todavía no leen la base (eso es el PR 3a, diseño 2.4):
 * aunque el comprobante esté guardado y el entorno sea producción, siguen preguntando a ARCA, sin `origen` en el JSON
 * y sin guardar lo que traen. El PR 3a cambia este archivo a propósito.
 */

const CUIT = '20111111112';
const CAE = '75123456789012';

const runtime = {
  certificateNotices: [],
  config: { cuit: CUIT, filasPorLista: 2 },
  cuit: Number(CUIT),
  environment: 'produccion' as const,
  outputJson: true,
  pointOfSale: 3,
};

vi.mock('../arca-runtime', () => ({ resolveArcaRuntime: () => runtime }));
vi.mock('../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): object {
      return {};
    }
  },
}));

const history = { getLastNumber: vi.fn(), getVoucher: vi.fn() };

vi.mock('../../services/arca/arca-voucher-history.gateway', () => ({
  ArcaVoucherHistoryGateway: class {
    public constructor() {
      return history;
    }
  },
}));

const issued = (number: number) => ({
  cae: number === 14 ? CAE : `7512345678900${number % 10}`,
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  ivaAmount: 0,
  netAmount: 100,
  number,
  result: 'A',
  total: 100,
});

let directory = '';
let written = '';

const store = () =>
  openSqliteVoucherRecordStore({
    clock: { now: () => new Date('2026-11-18T15:00:00.000Z') },
    cuit: CUIT,
    dataDirectory: directory,
    environment: 'produccion',
    version: '0.0.0-test',
  });

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-consultas-'));
  written = '';
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written += String(chunk);

    return true;
  });
  history.getLastNumber.mockReset().mockResolvedValue(14);
  history.getVoucher.mockReset().mockImplementation(async (number: number) => issued(number));

  // El 14 ya está guardado, como si se hubiera emitido con ARCLI.
  await store().save({
    cae: CAE,
    fecha: '2026-11-05',
    fuente: 'emitido',
    numero: 14,
    puntoVenta: 3,
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: 10_000,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe('consultar y ultimos antes del PR 3a', () => {
  it('consultar pregunta a ARCA aunque esté guardado, y el JSON no trae origen', async () => {
    await createProgram().parseAsync(['node', 'arcli', 'consultar', 'fc', '14', '--json']);

    expect(history.getVoucher).toHaveBeenCalledWith(14, 3, 11);
    expect(JSON.parse(written)).not.toHaveProperty('origen');
    expect(JSON.parse(written)).not.toHaveProperty('guardadoEl');
  });

  it('ultimos pregunta a ARCA cada fila, sin origen, y no guarda lo que trae', async () => {
    await createProgram().parseAsync(['node', 'arcli', 'ultimos', 'fc', '--json']);

    const { comprobantes } = JSON.parse(written) as { comprobantes: Array<Record<string, unknown>> };

    expect(history.getVoucher.mock.calls.map(([number]) => number)).toEqual([14, 13]);
    expect(comprobantes.map((row) => 'origen' in row)).toEqual([false, false]);
    expect(await store().findByNumber({ numero: 13, puntoVenta: 3, tipo: 11 })).toBeUndefined();
  });
});
