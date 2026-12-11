import { truncateSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLIENT_CUIT,
  companyClient,
  OTHER_CLIENT_CUIT,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientStore } from '../../../modules/clients/client-store';
import { approveWsfe, type WsfeRequest } from '../../__tests__/clock.fixture';

import {
  expectNothingSentToArca,
  failure,
  failureText,
  type Json,
  json,
  savedVoucherRows,
  sdk,
  useSavedClientFixture,
  warningsOf,
  wsfeSent,
} from './saved-client.fixture';

/**
 * Tests primero de CLIENTES-1 PR 5 en A, B y C (docs/backlog/diseno-clientes-1-5.md §2 y "Decidido el 5/12"):
 * `--guardar-cliente [alias]` guarda el receptor como cliente después del CAE, con `clienteGuardado: { id, alias,
 * nuevo }` en el `--json` y `cliente_id` en comprobantes.db. El número de criterio es el del plan de la tarea.
 *
 * Lo que eligieron estos tests y el diseño no fija (va en el informe):
 *
 * - El aviso de "ya es tu cliente" (P1) nombra al guardado por su alias o su razón social, y se busca en `avisos` del
 *   `--json` o en stderr (como los avisos del PR 3).
 * - En un lote, un receptor repetido se guarda una vez: se mira la base, no el `nuevo` de cada comprobante.
 * - "Lo del padrón marcado como `clientes agregar`" se fija con `padronConsultadoEl` (lo que hoy deja `clientes
 *   agregar`); `extras.arcli.padron` no se mira, porque `clientes agregar` todavía no lo escribe.
 */

/** `create` del store de clientes, que falla si el test lo pide (ver `openSqliteClientStore` abajo). */
const faults = vi.hoisted(() => ({ create: false }));

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]): ClientStore => {
      const store = actual.openSqliteClientStore(options);

      return {
        ...store,
        create: (data) => (faults.create ? Promise.reject(new Error('database is locked')) : store.create(data)),
      };
    },
  };
});

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

afterEach(() => {
  faults.create = false;
});

/** Una empresa responsable inscripta con alias `loro` (CUIT 30711111111). */
const COMPANY = companyClient();

const SERVICES = ['-m', '1000', '--cs'];
const EMIT = ['--emitir', '--json'];
const TO_COMPANY = ['--cuit', CLIENT_CUIT, '--ir-ri'];
const NAMED = ['--receptor-nombre', 'ACME S.A.', '--receptor-domicilio', 'Av. Siempreviva 742, CABA'];
const ITEM = { concepto: 'servicios', ivaReceptor: 'responsable-inscripto', montoTotal: 1000, tipoDocumento: 'cuit' };

/** Un id de cliente (UUID). */
const ID = expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/);

/** Los clientes guardados, por documento. */
async function savedClients() {
  return [...(await fixture.store().list())].sort((a, b) =>
    String(a.numeroDocumento).localeCompare(String(b.numeroDocumento)),
  );
}

/** ARCA rechaza lo que se emite: sin CAE. */
function arcaRejects(): void {
  sdk.wsfe.createVoucher.mockImplementation(async (request: { CbteDesde: number }) => ({
    cae: '',
    caeFchVto: '',
    response: {
      FeDetResp: {
        FECAEDetResponse: [
          {
            CbteDesde: request.CbteDesde,
            CbteHasta: request.CbteDesde,
            Observaciones: { Obs: [{ Code: 10016, Msg: 'Fecha fuera de rango' }] },
            Resultado: 'R',
          },
        ],
      },
    },
  }));
}

describe('guarda: sin --guardar-cliente no se guarda ningún cliente (vale hoy)', () => {
  it('fc --cuit emite, el JSON no trae clienteGuardado y la base de clientes sigue vacía', async () => {
    const result = json(await run('fc', ...SERVICES, ...TO_COMPANY, ...NAMED, ...EMIT));

    expect(result).toMatchObject({ cae: '76463926585341' });
    expect(result).not.toHaveProperty('clienteGuardado');
    expect(await savedClients()).toEqual([]);
  });
});

describe('--guardar-cliente guarda el receptor después del CAE (CLIENTES-1 PR 5)', () => {
  it('criterio 1: con alias, clienteGuardado con nuevo true, el cliente guardado y el comprobante vinculado', async () => {
    const result = json(await run('fc', ...TO_COMPANY, ...NAMED, '--guardar-cliente', 'acme', ...SERVICES, ...EMIT));

    expect(result).toMatchObject({ cae: '76463926585341', clienteGuardado: { alias: 'acme', id: ID, nuevo: true } });

    const { id } = result.clienteGuardado as { id: string };

    expect(await savedClients()).toEqual([
      expect.objectContaining({ alias: 'acme', id, numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 }),
    ]);
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([
      expect.objectContaining({ cliente_id: id, numero: 42, tipo_arca: 11 }),
    ]);
    expect(json<{ clientes: Json[] }>(await run('clientes', '--json')).clientes).toEqual([
      expect.objectContaining({ alias: 'acme', id }),
    ]);
  });

  it('criterio 2: sin alias (al final), se guarda sin alias y el JSON dice alias null', async () => {
    const result = json(
      await run('fc', ...SERVICES, ...TO_COMPANY, ...NAMED, '--emitir', '--json', '--guardar-cliente'),
    );

    expect(result.clienteGuardado).toEqual({ alias: null, id: ID, nuevo: true });
    expect((await savedClients())[0]?.alias).toBeUndefined();
  });

  it('criterio 2: con =alias también vale (la forma de la ayuda)', async () => {
    const result = json(await run('fc', '--guardar-cliente=acme', ...SERVICES, ...TO_COMPANY, ...EMIT));

    expect(result.clienteGuardado).toEqual({ alias: 'acme', id: ID, nuevo: true });
  });

  it('criterio 3: ARCA rechaza: no guarda el cliente y el JSON no trae clienteGuardado', async () => {
    arcaRejects();

    const result = await run('fc', ...SERVICES, ...TO_COMPANY, ...NAMED, '--guardar-cliente', 'acme', ...EMIT);

    // Guarda: llegó a ARCA (no cortó un flag desconocido).
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect(result.stdout, String(result.error)).toMatch(/"estado": "rechazado"/);
    expect(result.stdout).not.toContain('clienteGuardado');
    expect(await savedClients()).toEqual([]);
  });

  it('criterio 3: vista previa (sin --emitir): no guarda nada', async () => {
    const result = json(await run('fc', ...SERVICES, ...TO_COMPANY, ...NAMED, '--guardar-cliente', 'acme', '--json'));

    expect(result).toMatchObject({ estado: 'previsualizacion' });
    expect(result).not.toHaveProperty('clienteGuardado');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
    expect(await savedClients()).toEqual([]);
  });

  it('criterio 4: el documento ya está guardado: emite, no lo cambia, avisa y vincula con nuevo false', async () => {
    const [saved] = await seed(COMPANY);
    const result = await run(
      ...['fc', ...SERVICES, ...TO_COMPANY, '--receptor-nombre', 'Otro Nombre SA'],
      ...['--emitir', '--json', '--guardar-cliente'],
    );

    expect(json(result)).toMatchObject({
      cae: '76463926585341',
      clienteGuardado: { alias: 'loro', id: saved!.id, nuevo: false },
    });
    expect(warningsOf(result)).toMatch(/Ya es tu cliente (loro|Distribuidora Ñandú SRL): no se guardó de nuevo/);
    // No cambian sus datos; sí el último uso, como con `--cliente` (decisión D de la revisión).
    expect(await savedClients()).toEqual([{ ...saved, lastUsedAt: expect.any(String) }]);
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ cliente_id: saved!.id })]);
  });

  it('criterio 7: si falla el guardado después del CAE: exit 0, aviso, sin clienteGuardado y sin vínculo', async () => {
    faults.create = true;

    const result = await run('fc', ...SERVICES, ...TO_COMPANY, ...NAMED, '--guardar-cliente', 'acme', ...EMIT);

    expect(result.code).toBe(0);
    expect(json(result)).toMatchObject({ cae: '76463926585341', estado: 'aprobado' });
    expect(json(result)).not.toHaveProperty('clienteGuardado');
    expect(result.stderr).not.toBe('');
    expect(await savedClients()).toEqual([]);
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ cliente_id: null })]);
  });
});

describe('cuándo --guardar-cliente no aplica: INPUT_VALIDATION_ERROR antes de ARCA (CLIENTES-1 PR 5, criterio 5)', () => {
  /** El error del flag, y que no salió nada a ARCA. */
  function expectRejectedBeforeArca(result: Awaited<ReturnType<typeof run>>, text: RegExp | string): void {
    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(text);
    expectNothingSentToArca();
  }

  it('criterio 5: junto con --cliente (ya es un guardado)', async () => {
    await seed(COMPANY);

    const result = await run('fc', ...SERVICES, '--cliente', 'loro', '--guardar-cliente', 'otro', ...EMIT);

    expectRejectedBeforeArca(result, /--guardar-cliente[\s\S]*--cliente|--cliente[\s\S]*--guardar-cliente/);
  });

  it.each([
    ['la clave guardarCliente', { cliente: 'noexiste', guardarCliente: true }, []],
    ['--guardar-cliente', { cliente: 'noexiste' }, ['--guardar-cliente']],
  ])('H3 con --cargar de un solo objeto y %s: el conflicto antes de buscar el cliente', async (_name, item, flags) => {
    const file = fixture.writeInput('comprobante.json', { concepto: 'servicios', montoTotal: 1000, ...item });
    const result = await run('fc', '--cargar', file, ...EMIT, ...flags);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/--cliente/);
    expectNothingSentToArca();
  });

  it('H3: con un --cliente que no está, el conflicto y no CLIENT_NOT_FOUND', async () => {
    const result = await run('fc', ...SERVICES, '--cliente', 'noexiste', ...EMIT, '--guardar-cliente');

    expectRejectedBeforeArca(result, /--guardar-cliente[\s\S]*--cliente/);
  });

  it.each([
    ['solo dígitos', '12345'],
    ['con forma de id', '0f8fad5b-d9cb-469f-a165-70867728950e'],
  ])('criterio 5: alias inválido (%s), con la regla de clientes agregar', async (_name, alias) => {
    const result = await run('fc', ...SERVICES, ...TO_COMPANY, '--guardar-cliente', alias, ...EMIT);

    expectRejectedBeforeArca(result, /alias/i);
  });

  it('criterio 5: alias ya usado por otro cliente', async () => {
    await seed(COMPANY);

    const result = await run(
      ...['fc', ...SERVICES, '--cuit', OTHER_CLIENT_CUIT, '--ir-ri', '--guardar-cliente', 'loro', ...EMIT],
    );

    expectRejectedBeforeArca(result, /loro/);
    expect(await savedClients()).toHaveLength(1);
  });

  it('criterio 5: consumidor final sin documento (no hay a quién guardar)', async () => {
    const result = await run('fc', ...SERVICES, '--cfinal', ...EMIT, '--guardar-cliente');

    expectRejectedBeforeArca(result, /consumidor final|documento/i);
  });

  it('--cargar con tipoDocumento cuit y sin numeroDocumento: falta el número, no es un consumidor final', async () => {
    const file = fixture.writeInput('sin-numero.json', { ...ITEM, guardarCliente: true });
    const result = await run('fc', '--cargar', file, ...EMIT);

    expectRejectedBeforeArca(result, 'La factura C requiere documento del receptor. Usá --cuit.');
    expect(failureText(result)).not.toMatch(/consumidor final/);
  });

  it('criterio 5: una nota sobre un asociado (el receptor sale de la factura)', async () => {
    const result = await run(
      ...['nca', '-m', '1210', '--cs', '--ac', 'fa', '--apv', '3', '--ar', '12'],
      ...[...EMIT, '--guardar-cliente'],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/asociad/i);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('criterio 6: clientes.db dañada: LOCAL_DATA_ERROR con cómo volver a una copia, antes de ARCA', async () => {
    await seed(COMPANY);
    truncateSync(fixture.clientsFile(), 100);

    const result = await run('fc', ...SERVICES, ...TO_COMPANY, '--guardar-cliente', 'acme', ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      sugerencia: expect.stringContaining('--clientes'),
    });
    expectNothingSentToArca();
  });
});

describe('los datos que se guardan son los del comprobante (CLIENTES-1 PR 5, criterio 10)', () => {
  it('criterio 10: con CUIT: documento, condición de IVA, nombre y domicilio escritos', async () => {
    json(await run('fa', ...SERVICES, ...TO_COMPANY, ...NAMED, '--guardar-cliente', 'acme', ...EMIT));

    expect(await savedClients()).toEqual([
      expect.objectContaining({
        alias: 'acme',
        condicionIva: 1,
        domicilio: 'Av. Siempreviva 742, CABA',
        nombre: 'ACME S.A.',
        numeroDocumento: CLIENT_CUIT,
        tipoDocumento: 80,
      }),
    ]);
  });

  it('criterio 10: con DNI y sin nombre: documento y condición; nada inventado', async () => {
    json(await run('fb', ...SERVICES, '--dni', '30123456', '--ir-cf', ...EMIT, '--guardar-cliente'));

    const [saved] = await savedClients();

    expect(saved).toMatchObject({ condicionIva: 5, numeroDocumento: '30123456', tipoDocumento: 96 });
    expect(saved?.nombre).toBeUndefined();
    expect(saved?.domicilio).toBeUndefined();
  });

  it('criterio 10: con CUIT en producción: lo que ya trajo el padrón, sin consulta nueva, con padronConsultadoEl', async () => {
    fixture.configure({ consultarPadron: true, entornoPorDefecto: 'produccion' });
    json(await run('fa', ...SERVICES, '--cuit', CLIENT_CUIT, ...EMIT, '--guardar-cliente'));

    expect(sdk.padron.getTaxpayerDetails).toHaveBeenCalledTimes(1);
    expect(await savedClients()).toEqual([
      expect.objectContaining({
        condicionIva: 1,
        domicilio: expect.stringContaining('AV SIEMPRE VIVA 742'),
        nombre: 'CLIENTE DE PRUEBA SA',
        numeroDocumento: CLIENT_CUIT,
        padronConsultadoEl: expect.any(String),
      }),
    ]);
  });

  it('criterio 10: lo escrito gana a lo del padrón', async () => {
    fixture.configure({ consultarPadron: true, entornoPorDefecto: 'produccion' });
    json(await run('fa', ...SERVICES, '--cuit', CLIENT_CUIT, ...NAMED, ...EMIT, '--guardar-cliente'));

    expect(await savedClients()).toEqual([
      expect.objectContaining({ domicilio: 'Av. Siempreviva 742, CABA', nombre: 'ACME S.A.' }),
    ]);
  });
});

describe('en un lote de --cargar (CLIENTES-1 PR 5, P4, criterio 9)', () => {
  const lastNumbers = (count: number) =>
    Array.from({ length: count }, (_unused, index) =>
      sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 + index }),
    );

  // Como ARCA: un CAE por comprobante. El cliente se vincula por el CAE de lo guardado (decisión C de la revisión).
  beforeEach(() => {
    sdk.wsfe.createVoucher.mockImplementation(async (request: WsfeRequest) => ({
      ...(await approveWsfe(request)),
      cae: String(76_463_926_585_300 + request.CbteDesde),
    }));
  });

  it('criterio 9: --guardar-cliente sin alias guarda cada receptor distinto que no estaba, una vez', async () => {
    const [saved] = await seed(COMPANY);
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, numeroDocumento: Number(OTHER_CLIENT_CUIT), receptorNombre: 'Otra SA' },
      { ...ITEM, numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, montoTotal: 2000, numeroDocumento: Number(OTHER_CLIENT_CUIT), receptorNombre: 'Otra SA' },
      { ...ITEM, numeroDocumento: 30712222227, receptorNombre: 'Tercera SA' },
    ]);

    lastNumbers(4);

    const results = json<Json[]>(await run('fc', '--cargar', file, ...EMIT, '--guardar-cliente'));
    const clients = await savedClients();

    expect(wsfeSent()).toHaveLength(4);
    expect(clients.map(({ nombre, numeroDocumento }) => [numeroDocumento, nombre])).toEqual([
      [OTHER_CLIENT_CUIT, 'Otra SA'],
      [CLIENT_CUIT, COMPANY.nombre],
      ['30712222227', 'Tercera SA'],
    ]);
    // El que ya estaba no cambia sus datos; sí su último uso (decisión D de la revisión).
    expect(clients.find(({ id }) => id === saved!.id)).toEqual({ ...saved, lastUsedAt: expect.any(String) });
    expect(results.map((result) => (result.clienteGuardado as { id?: string } | undefined)?.id)).toEqual([
      clients[0]!.id,
      saved!.id,
      clients[0]!.id,
      clients[2]!.id,
    ]);
    expect(results[1]?.clienteGuardado).toMatchObject({ nuevo: false });
  });

  it('criterio 9: con alias y más de un receptor distinto: BATCH_VALIDATION_ERROR y no emite ninguno', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, numeroDocumento: Number(OTHER_CLIENT_CUIT) },
    ]);
    const result = await run('fc', '--cargar', file, '--guardar-cliente', 'acme', ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'BATCH_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/alias|--guardar-cliente/);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
    expect(await savedClients()).toEqual([]);
  });

  it('criterio 9: con alias y un solo receptor (repetido): lo guarda una vez con ese alias', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, montoTotal: 2000, numeroDocumento: Number(CLIENT_CUIT) },
    ]);

    lastNumbers(2);
    json(await run('fc', '--cargar', file, '--guardar-cliente', 'acme', ...EMIT));

    expect(await savedClients()).toEqual([expect.objectContaining({ alias: 'acme', numeroDocumento: CLIENT_CUIT })]);
  });

  it('criterio 9: la clave guardarCliente por comprobante: true sin alias, un texto es el alias y sin la clave no guarda', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, guardarCliente: 'uno', numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, guardarCliente: true, numeroDocumento: Number(OTHER_CLIENT_CUIT) },
      { ...ITEM, numeroDocumento: 30712222227 },
    ]);

    lastNumbers(3);

    const results = json<Json[]>(await run('fc', '--cargar', file, ...EMIT));

    expect(results.map((result) => result.clienteGuardado)).toEqual([
      { alias: 'uno', id: ID, nuevo: true },
      { alias: null, id: ID, nuevo: true },
      undefined,
    ]);
    expect((await savedClients()).map(({ numeroDocumento }) => numeroDocumento)).toEqual([
      OTHER_CLIENT_CUIT,
      CLIENT_CUIT,
    ]);
  });

  it('criterio 9: el flag gana a la clave guardarCliente del archivo', async () => {
    const file = fixture.writeInput('comprobante.json', {
      ...ITEM,
      guardarCliente: 'del-archivo',
      numeroDocumento: Number(CLIENT_CUIT),
    });

    json(await run('fc', '--cargar', file, '--guardar-cliente', 'del-flag', ...EMIT));

    expect((await savedClients()).map(({ alias }) => alias)).toEqual(['del-flag']);
  });

  it('criterio 9: la clave guardarCliente con un alias inválido: BATCH_VALIDATION_ERROR con su índice, antes de ARCA', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, guardarCliente: true, numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, guardarCliente: '12345', numeroDocumento: Number(OTHER_CLIENT_CUIT) },
    ]);
    const result = await run('fc', '--cargar', file, ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [expect.objectContaining({ codigo: 'INPUT_VALIDATION_ERROR', indice: 2 })] },
    });
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('H4: el mismo receptor con dos alias: BATCH_VALIDATION_ERROR antes de emitir', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, guardarCliente: 'uno', numeroDocumento: Number(CLIENT_CUIT) },
      { ...ITEM, guardarCliente: 'dos', numeroDocumento: Number(CLIENT_CUIT), tipoDocumento: 'cuil' },
    ]);
    const result = await run('fc', '--cargar', file, ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [expect.objectContaining({ codigo: 'INPUT_VALIDATION_ERROR', indice: 2 })] },
    });
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('B: --guardar-cliente sin alias saltea con un aviso lo que no se puede guardar, sin cortar el lote', async () => {
    await seed(COMPANY);

    const file = fixture.writeInput('lote.json', [
      { ...ITEM, numeroDocumento: Number(OTHER_CLIENT_CUIT), receptorNombre: 'Otra SA' },
      { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 500, tipoDocumento: 'consumidor-final' },
      { cliente: 'loro', concepto: 'servicios', montoTotal: 700 },
      { ...ITEM, guardarCliente: false, numeroDocumento: 30712222227 },
    ]);

    lastNumbers(4);

    const result = await run('fc', '--cargar', file, ...EMIT, '--guardar-cliente');
    const results = json<Json[]>(result);

    expect(wsfeSent()).toHaveLength(4);
    expect((await savedClients()).map(({ numeroDocumento }) => numeroDocumento)).toEqual([
      OTHER_CLIENT_CUIT,
      CLIENT_CUIT,
    ]);
    expect(results.map(({ avisos }) => (avisos as string[]).filter((text) => /como cliente/.test(text)))).toEqual([
      [],
      ['No se guardó el receptor como cliente: es un consumidor final sin documento.'],
      ['No se guardó el receptor como cliente: ya es un cliente guardado (la clave `cliente`).'],
      [],
    ]);
    // El panel de stderr parte las líneas: se lee como un solo texto.
    const stderr = result.stderr.replace(/[│╏]/g, ' ').replace(/\s+/g, ' ');

    expect(stderr).toContain('fc 43: no se guardó el receptor como cliente: es un consumidor final sin documento.');
    expect(stderr).toContain('fc 44: no se guardó el receptor como cliente: ya es un cliente guardado');
  });

  it('B sin --json: el aviso del salteado sale una sola vez (en el comprobante, no también en el panel)', async () => {
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, numeroDocumento: Number(OTHER_CLIENT_CUIT), receptorNombre: 'Otra SA' },
      { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 500, tipoDocumento: 'consumidor-final' },
    ]);

    lastNumbers(2);

    const result = await run('fc', '--cargar', file, '--emitir', '--guardar-cliente');
    const output = `${result.stdout}\n${result.stderr}`.replace(/[│╏]/g, ' ').replace(/\s+/g, ' ');

    expect(result.code, String(result.error)).toBe(0);
    expect(output.match(/es un consumidor final sin documento/g)).toHaveLength(1);
  });

  it('B: con alias en el flag o con la clave en el comprobante, lo que no se puede guardar sigue siendo error', async () => {
    const consumer = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 500 };
    const withAlias = await run(
      'fc',
      '--cargar',
      fixture.writeInput('a.json', [consumer]),
      ...EMIT,
      '--guardar-cliente=acme',
    );
    const withKey = await run(
      'fc',
      '--cargar',
      fixture.writeInput('b.json', [{ ...consumer, guardarCliente: true }]),
      ...EMIT,
      '--guardar-cliente',
    );

    for (const result of [withAlias, withKey]) {
      expect(failure(result)).toMatchObject({
        codigo: 'BATCH_VALIDATION_ERROR',
        detalles: { comprobantes: [expect.objectContaining({ codigo: 'INPUT_VALIDATION_ERROR', indice: 1 })] },
      });
    }

    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});
