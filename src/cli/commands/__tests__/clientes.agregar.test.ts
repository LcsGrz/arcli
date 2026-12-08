import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  CLIENT_DNI,
  companyClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import { runCli } from '../../__tests__/config-keys.fixture';

import {
  type Cliente,
  clientsFile,
  ISO,
  json,
  plain,
  run,
  savedCount,
  seedClients,
  storeOfTest,
  useClientsCommandFixture,
} from './clientes.fixture';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, `clientes agregar`): los flags, lo mínimo para
 * guardar y los errores de entrada, por el programa entero con clientes.db de verdad. Sin ARCA: el padrón que completa
 * está en clientes.padron.test.ts. Lo que eligieron estos tests y el diseño no fija está en clientes.fixture.ts.
 */

useClientsCommandFixture();

describe('arcli clientes agregar (CLIENTES-1 PR 2)', () => {
  it('con todos los flags: guarda y saca el Cliente, con avisos vacío', async () => {
    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT_DASHED,
        '--nombre',
        'Distribuidora Ñandú SRL',
        '--nombre-fantasia',
        'Pájaro Azul',
        '--alias',
        'Loro',
        '--iva-receptor',
        'responsable-inscripto',
        '--domicilio',
        'Calle Falsa 123, CABA',
        '--email',
        'compras@example.com',
        '--email',
        'pagos@example.com',
        '--telefono',
        '11 4444-5555',
        '--contacto',
        'María (compras)',
        '--notas',
        'Factura a 30 días',
        '--concepto',
        'servicios',
        '--alicuota',
        '21',
        '--moneda',
        'dol',
        '--condicion-venta',
        'Contado',
        '--descripcion',
        'Abono mensual',
        '--sin-padron',
        '--json',
      ),
    );

    expect(saved).toEqual({
      actualizadoEl: expect.stringMatching(ISO),
      alias: 'loro',
      avisos: [],
      condicionIva: 'responsable-inscripto',
      contacto: 'María (compras)',
      creadoEl: expect.stringMatching(ISO),
      documento: { numero: CLIENT_CUIT, tipo: 'cuit' },
      domicilio: 'Calle Falsa 123, CABA',
      emails: ['compras@example.com', 'pagos@example.com'],
      exterior: null,
      id: expect.any(String),
      nombre: 'Distribuidora Ñandú SRL',
      nombreFantasia: 'Pájaro Azul',
      notas: 'Factura a 30 días',
      padronConsultadoEl: null,
      telefono: '11 4444-5555',
      ultimoUsoEl: null,
      valoresHabituales: {
        abc: {
          alicuotaIva: '21',
          codigoMoneda: 'DOL',
          concepto: 'servicios',
          condicionVenta: 'Contado',
          descripcion: 'Abono mensual',
        },
        e: null,
      },
    });

    const stored = await storeOfTest().findById(saved.id);

    expect(stored).toMatchObject({ alias: 'loro', condicionIva: 1, numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 });
  });

  it.each([
    ['--ir', ['--ir', 'responsable-monotributo'], 'responsable-monotributo'],
    ['--ir-cf', ['--ir-cf'], 'consumidor-final'],
    ['--ir-ri', ['--ir-ri'], 'responsable-inscripto'],
  ])('la condición de IVA también con %s', async (_name, flags, expected) => {
    const saved = json<Cliente>(
      await run('clientes', 'agregar', '--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', ...flags, '--json'),
    );

    expect(saved.condicionIva).toBe(expected);
  });

  it('--email repetido: en el orden en que se pasaron, uno repetido una sola vez', async () => {
    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--dni',
        CLIENT_DNI,
        '--nombre',
        'Juan Pérez',
        '--email',
        'juan@example.org',
        '--email',
        'otro@example.org',
        '--email',
        'JUAN@example.org',
        '--json',
      ),
    );

    expect(saved.emails).toEqual(['juan@example.org', 'otro@example.org']);
  });

  it('uno del exterior: --pais-destino con el código, --cuit-pais y --id-impositivo, sin documento', async () => {
    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--nombre',
        'Acme Inc.',
        '--alias',
        'acme-us',
        '--pais-destino',
        '212',
        '--cuit-pais',
        '55000002126',
        '--id-impositivo',
        'US-000-TEST',
        '--json',
      ),
    );

    expect(saved).toMatchObject({
      documento: null,
      exterior: { cuitPais: '55000002126', idImpositivo: 'US-000-TEST', pais: 212 },
      nombre: 'Acme Inc.',
    });
  });

  it.each([
    ['DNI y razón social', ['--dni', CLIENT_DNI, '--nombre', 'Juan Pérez']],
    ['CUIT y alias, sin razón social', ['--cuit', CLIENT_CUIT, '--alias', 'loro', '--sin-padron']],
    ['CUIT y nombre de fantasía', ['--cuit', CLIENT_CUIT, '--nombre-fantasia', 'Pájaro Azul', '--sin-padron']],
    ['alias y razón social, sin documento', ['--alias', 'acme-us', '--nombre', 'Acme Inc.']],
    // Lo mínimo es la razón social o el documento (decidido el 3/12, tras los tests de aceptación).
    ['solo el CUIT', ['--cuit', CLIENT_CUIT, '--sin-padron']],
    ['solo la razón social', ['--nombre', 'Juan Pérez']],
  ])('alcanza con %s', async (_name, flags) => {
    json(await run('clientes', 'agregar', ...flags, '--json'));

    expect(await savedCount()).toBe(1);
  });

  it.each([['nada', [], /documento|alias/i]])(
    'no alcanza con %s: INPUT_VALIDATION_ERROR que dice qué falta, y no crea la base',
    async (_name, flags, missing) => {
      const result = await run('clientes', 'agregar', ...flags, '--json');
      const error = JSON.parse(result.stderr) as Record<string, unknown>;

      expect(result.code).toBe(1);
      expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
      expect(`${String(error.error)} ${String(error.sugerencia)}`).toMatch(missing);
      expect(existsSync(clientsFile())).toBe(false);
    },
  );

  it.each([
    ['--cuit y --dni juntos', ['--cuit', CLIENT_CUIT, '--dni', CLIENT_DNI, '--nombre', 'X'], /cuit|dni|documento/i],
    ['un alias solo de dígitos', ['--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', '--alias', '12345'], /alias/i],
    ['un email inválido', ['--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', '--email', 'no-es-un-email'], /email/i],
    ['un CUIT con el dígito verificador mal', ['--cuit', '30711111112', '--nombre', 'X', '--sin-padron'], /cuit/i],
  ])('%s: INPUT_VALIDATION_ERROR que nombra el campo, y no guarda nada', async (_name, flags, field) => {
    const result = await run('clientes', 'agregar', ...flags, '--json');
    const error = JSON.parse(result.stderr) as Record<string, unknown>;

    expect(result.code).toBe(1);
    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(JSON.stringify(error)).toMatch(field);
    expect(existsSync(clientsFile())).toBe(false);
  });

  it.each([
    ['--iva-receptor y --ir juntos', ['--iva-receptor', 'consumidor-final', '--ir', 'responsable-inscripto']],
    ['--ir y un --ir-*', ['--ir', 'consumidor-final', '--ir-ri']],
    ['dos --ir-*', ['--ir-cf', '--ir-ri']],
  ])('%s: INPUT_VALIDATION_ERROR con detalles.campo condicionIva', async (_name, flags) => {
    const result = await run('clientes', 'agregar', '--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', ...flags, '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'condicionIva' },
    });
    expect(existsSync(clientsFile())).toBe(false);
  });

  it.each([
    ['el documento (escrito con guiones)', ['--cuit', CLIENT_CUIT_DASHED, '--nombre', 'Otra SA'], 'documento'],
    ['el alias (con otras mayúsculas)', ['--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', '--alias', 'LORO'], 'alias'],
  ])('otro cliente ya tiene %s: CLIENT_ALREADY_EXISTS con el campo, y no guarda', async (_name, flags, campo) => {
    await seedClients([companyClient()]);

    const result = await run('clientes', 'agregar', ...flags, '--sin-padron', '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo } });
    expect(await savedCount()).toBe(1);
  });

  it('en texto: sale la ficha guardada', async () => {
    const { code, stderr, stdout } = await run(
      'clientes',
      'agregar',
      '--cuit',
      CLIENT_CUIT,
      '--nombre',
      'Distribuidora Ñandú SRL',
      '--alias',
      'loro',
      '--sin-padron',
    );
    const shown = plain(stdout + stderr);

    expect(code, stderr).toBe(0);
    expect(shown).toContain('DISTRIBUIDORA ÑANDÚ SRL');
    expect(shown).toMatch(/CUIT 30-71111111-1/);
    expect(shown).toMatch(/Alias loro/);
  });

  it('en producción sin certificado: el padrón no se puede consultar, guarda igual y lo avisa', async () => {
    expect((await runCli('config', 'establecer', 'entorno', 'produccion')).code).toBe(0);

    const saved = json<Cliente>(
      await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Distribuidora Ñandú SRL', '--json'),
    );

    expect(saved.nombre).toBe('Distribuidora Ñandú SRL');
    expect(saved.padronConsultadoEl).toBeNull();
    expect(saved.avisos?.join('\n')).toMatch(/padrón/i);
    expect(await savedCount()).toBe(1);
  });

  it('no pide certificado ni red con --sin-padron, aun en producción', async () => {
    expect((await runCli('config', 'establecer', 'entorno', 'produccion')).code).toBe(0);

    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT,
        '--nombre',
        'Distribuidora Ñandú SRL',
        '--sin-padron',
        '--json',
      ),
    );

    expect(saved.avisos).toEqual([]);
  });
});
