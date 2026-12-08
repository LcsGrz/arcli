import { existsSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '../../../lib/errors/error-codes';
import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  CLIENT_DNI,
  companyClient,
  foreignClient,
  OTHER_CLIENT_CUIT,
  personClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import * as clients from '../../__tests__/clients-seed.fixture';
import { runCli, testFolder } from '../../__tests__/config-keys.fixture';

import {
  CLIENT_KEYS,
  type Cliente,
  clientsFile,
  CUIT,
  EAST_CUIT,
  failure,
  json,
  NORTH_CUIT,
  plain,
  run,
  seedClients,
  SOUTH_CUIT,
  storeOfTest,
  touchAt,
  useClientsCommandFixture,
  WEST_CUIT,
} from './clientes.fixture';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, con lo decidido el 3/12): `arcli clientes
 * [texto]` y `clientes ver`, y los errores comunes a los cinco comandos, por el programa entero con clientes.db de
 * verdad. `agregar` está en clientes.agregar.test.ts, `editar` y `eliminar` en clientes.editar.test.ts y el padrón en
 * clientes.padron.test.ts. Lo que eligieron estos tests y el diseño no fija está en clientes.fixture.ts.
 */

useClientsCommandFixture();

describe('los clientes del fixture (guarda de los tests de CLIENTES-1 PR 2)', () => {
  // Vale hoy: el store ya ordena y busca como esperan los tests de la lista; si cambia, cambian ellos.
  it('el store los ordena por último uso y después por razón social, y busca sin tildes', async () => {
    const [, person, , zapallo] = await seedClients([
      companyClient(),
      personClient(),
      foreignClient(),
      { alias: 'zapallo', nombre: 'Zapallo SA', numeroDocumento: NORTH_CUIT, tipoDocumento: 80 },
    ]);

    await touchAt(zapallo!.id, '2026-11-25T15:00:00.000Z');
    await touchAt(person!.id, '2026-11-28T15:00:00.000Z');

    expect((await storeOfTest().list()).map(({ nombre }) => nombre)).toEqual([
      'Juan Pérez',
      'Zapallo SA',
      'Acme Inc.',
      'Distribuidora Ñandú SRL',
    ]);
    expect((await storeOfTest().list('nandu')).map(({ nombre }) => nombre)).toEqual(['Distribuidora Ñandú SRL']);
  });
});

describe('el código de la confirmación de eliminar (CLIENTES-1 PR 2, P2)', () => {
  it('CLIENT_DELETE_CONFIRMATION es un código de ARCLI', () => {
    expect(ERROR_CODES).toContain('CLIENT_DELETE_CONFIRMATION');
  });
});

describe('arcli clientes: la lista (CLIENTES-1 PR 2)', () => {
  it('sin clientes: lo dice con cómo agregar uno, el JSON vacío, y no crea la base', async () => {
    const text = await run('clientes');

    expect(text.code, text.stderr).toBe(0);
    expect(plain(text.stdout)).toContain('Todavía no guardaste clientes');
    expect(plain(text.stdout)).toContain('arcli clientes agregar');
    expect(json(await run('clientes', '--json'))).toEqual({ clientes: [] });
    expect(existsSync(join(testFolder(), 'datos'))).toBe(false);
  });

  it('--json: primero los usados, del último uso al más viejo; después el resto por razón social', async () => {
    const [company, person, foreign, zapallo] = await seedClients([
      companyClient(),
      personClient(),
      foreignClient(),
      { alias: 'zapallo', nombre: 'Zapallo SA', numeroDocumento: NORTH_CUIT, tipoDocumento: 80 },
    ]);

    await touchAt(zapallo!.id, '2026-11-25T15:00:00.000Z');
    await touchAt(person!.id, '2026-11-28T15:00:00.000Z');

    const { clientes } = json<{ clientes: Cliente[] }>(await run('clientes', '--json'));

    expect(clientes.map(({ nombre }) => nombre)).toEqual([
      'Juan Pérez',
      'Zapallo SA',
      'Acme Inc.',
      'Distribuidora Ñandú SRL',
    ]);
    expect(clientes.map(({ id }) => id)).toEqual([person!.id, zapallo!.id, foreign!.id, company!.id]);
    expect(clientes[0]!.ultimoUsoEl).toBe('2026-11-28T15:00:00.000Z');
    // Cada uno es un `Cliente` entero, con la forma fija; los comprobantes van solo en `ver`.
    expect(clientes.map((client) => Object.keys(client).sort())).toEqual(clientes.map(() => CLIENT_KEYS));
  });

  it.each([
    // Sin tildes, "Ñandú Norte SA" también tiene "nandu".
    ['la razón social sin tildes ni mayúsculas', 'nandu', ['Distribuidora Ñandú SRL', 'Ñandú Norte SA']],
    // Cada palabra tiene que estar: "norte" deja solo uno.
    ['cada palabra del texto', 'nandu norte', ['Ñandú Norte SA']],
    ['el nombre de fantasía', 'PAJARO', ['Distribuidora Ñandú SRL']],
    ['el alias', 'acme-us', ['Acme Inc.']],
    ['el documento con guiones', CLIENT_CUIT_DASHED, ['Distribuidora Ñandú SRL']],
    ['el DNI con puntos', '12.345.678', ['Juan Pérez']],
    ['un email', 'example.org', ['Juan Pérez']],
    // Un nombre contenido en otro: "Ñandú" está en los dos.
    ['un texto que está en dos', 'ñandu', ['Distribuidora Ñandú SRL', 'Ñandú Norte SA']],
  ])('el filtro busca en %s', async (_name, filter, expected) => {
    await seedClients([
      companyClient(),
      personClient(),
      foreignClient(),
      { nombre: 'Ñandú Norte SA', numeroDocumento: NORTH_CUIT, tipoDocumento: 80 },
    ]);

    const { clientes } = json<{ clientes: Cliente[] }>(await run('clientes', filter, '--json'));

    expect(clientes.map(({ nombre }) => nombre)).toEqual(expected);
  });

  it('un filtro sin resultados lo dice, distinto de no tener clientes', async () => {
    await seedClients([companyClient()]);

    const text = await run('clientes', 'globex');

    expect(text.code, text.stderr).toBe(0);
    expect(plain(text.stdout)).toContain('globex');
    expect(plain(text.stdout)).not.toContain('Todavía no guardaste clientes');
    expect(json(await run('clientes', 'globex', '--json'))).toEqual({ clientes: [] });
  });

  it('en texto: alias, razón social, fantasía, documento, condición, último uso y cuántos', async () => {
    const [, person] = await seedClients([companyClient(), personClient(), foreignClient()]);

    await touchAt(person!.id, '2026-11-28T15:00:00.000Z');

    const { code, stderr, stdout } = await run('clientes');
    const shown = plain(stdout);

    expect(code, stderr).toBe(0);
    expect(shown).toContain('CLIENTES');
    expect(shown).toMatch(/loro Distribuidora Ñandú SRL \(Pájaro Azul\) CUIT 30-71111111-1/);
    expect(shown).toContain('Responsable inscripto');
    expect(shown).toMatch(/Juan Pérez DNI 12\.345\.678/);
    expect(shown).toContain('usado el 28/11/2026');
    expect(shown).toMatch(/acme-us Acme Inc\. Exterior/);
    expect(shown).toMatch(/\b3 clientes\b/);
    // El usado primero.
    expect(shown.indexOf('Juan Pérez')).toBeLessThan(shown.indexOf('Acme Inc.'));
    expect(shown.indexOf('Acme Inc.')).toBeLessThan(shown.indexOf('Distribuidora Ñandú SRL'));
  });
});

describe('arcli clientes ver (CLIENTES-1 PR 2)', () => {
  it('--json: el Cliente entero, con la forma del diseño, y sus últimos comprobantes', async () => {
    const [company] = await seedClients([
      companyClient({
        contacto: 'María (compras)',
        emails: ['compras@example.com', 'pagos@example.com'],
        notas: 'Factura a 30 días',
        padronConsultadoEl: '2026-11-19T15:00:00.000Z',
        telefono: '11 4444-5555',
      }),
    ]);

    await touchAt(company!.id, '2026-11-28T15:00:00.000Z');

    expect(json(await run('clientes', 'ver', 'loro', '--json'))).toEqual({
      actualizadoEl: '2026-11-20T15:00:00.000Z',
      avisos: [],
      alias: 'loro',
      condicionIva: 'responsable-inscripto',
      contacto: 'María (compras)',
      creadoEl: '2026-11-20T15:00:00.000Z',
      documento: { numero: CLIENT_CUIT, tipo: 'cuit' },
      domicilio: 'Calle Falsa 123, CABA',
      emails: ['compras@example.com', 'pagos@example.com'],
      exterior: null,
      id: company!.id,
      nombre: 'Distribuidora Ñandú SRL',
      nombreFantasia: 'Pájaro Azul',
      notas: 'Factura a 30 días',
      padronConsultadoEl: '2026-11-19T15:00:00.000Z',
      telefono: '11 4444-5555',
      ultimoUsoEl: '2026-11-28T15:00:00.000Z',
      ultimosComprobantes: [],
      valoresHabituales: { abc: null, e: null },
    });
  });

  it('lo que no tiene sale en null (no se omite) y los emails, como lista vacía', async () => {
    await seedClients([{ nombre: 'Juan Pérez', numeroDocumento: CLIENT_DNI, tipoDocumento: 96 }]);

    const shown = json<Cliente>(await run('clientes', 'ver', CLIENT_DNI, '--json'));

    expect(shown).toMatchObject({
      alias: null,
      condicionIva: null,
      contacto: null,
      documento: { numero: CLIENT_DNI, tipo: 'dni' },
      domicilio: null,
      emails: [],
      exterior: null,
      nombreFantasia: null,
      notas: null,
      padronConsultadoEl: null,
      telefono: null,
      ultimoUsoEl: null,
      valoresHabituales: { abc: null, e: null },
    });
    expect(Object.keys(shown).sort()).toEqual([...CLIENT_KEYS, 'avisos', 'ultimosComprobantes'].sort());
  });

  it('uno del exterior: sin documento y con país, CUIT del país e ID impositivo', async () => {
    await seedClients([foreignClient()]);

    expect(json(await run('clientes', 'ver', 'acme-us', '--json'))).toMatchObject({
      documento: null,
      exterior: { cuitPais: '55000002126', idImpositivo: 'US-000-TEST', pais: 212 },
      nombre: 'Acme Inc.',
    });
  });

  it('un CUIL sale con tipo cuil', async () => {
    await seedClients([{ nombre: 'Ana Cuil', numeroDocumento: '27333333339', tipoDocumento: 86 }]);

    expect(json(await run('clientes', 'ver', '27333333339', '--json'))).toMatchObject({
      documento: { numero: '27333333339', tipo: 'cuil' },
    });
  });

  it('<cliente> es el id, el alias o el documento, con o sin guiones', async () => {
    const [company] = await seedClients([companyClient(), personClient({ alias: 'loros' })]);
    const idOf = async (ref: string) => json<Cliente>(await run('clientes', 'ver', ref, '--json')).id;

    expect(await idOf(company!.id)).toBe(company!.id);
    // El alias exacto, aunque haya otro que lo contiene.
    expect(await idOf('loro')).toBe(company!.id);
    expect(await idOf(CLIENT_CUIT)).toBe(company!.id);
    expect(await idOf(CLIENT_CUIT_DASHED)).toBe(company!.id);
  });

  it('uno que no está: CLIENT_NOT_FOUND con hasta 3 parecidos por nombre en la sugerencia', async () => {
    const names = ['Ñandú Norte SA', 'Ñandú Sur SA', 'Ñandú Este SA', 'Ñandú Oeste SA'];

    await seedClients(
      [NORTH_CUIT, SOUTH_CUIT, EAST_CUIT, WEST_CUIT].map((numeroDocumento, index) => ({
        nombre: names[index],
        numeroDocumento,
        tipoDocumento: 80,
      })),
    );

    const result = await run('clientes', 'ver', 'nandu', '--json');
    const error = failure(result);
    const suggested = names.filter((name) => String(error.sugerencia).includes(name));

    expect(result.code).toBe(1);
    expect(error).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect(suggested.length).toBeGreaterThanOrEqual(1);
    expect(suggested.length).toBeLessThanOrEqual(3);
    expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
  });

  it('uno eliminado no se encuentra', async () => {
    const [company] = await seedClients([companyClient()]);

    await storeOfTest().remove(company!.id);

    expect(failure(await run('clientes', 'ver', company!.id, '--json'))).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
  });

  it('en texto: la ficha con cada dato', async () => {
    const [company] = await seedClients([
      companyClient({ contacto: 'María (compras)', notas: 'Factura a 30 días', telefono: '11 4444-5555' }),
    ]);

    await touchAt(company!.id, '2026-11-28T15:00:00.000Z');

    const { code, stderr, stdout } = await run('clientes', 'ver', 'loro');
    const shown = plain(stdout);

    expect(code, stderr).toBe(0);
    expect(shown).toContain('DISTRIBUIDORA ÑANDÚ SRL');
    expect(shown).toMatch(/Alias loro/);
    expect(shown).toMatch(/Nombre de fantasía Pájaro Azul/);
    expect(shown).toMatch(/CUIT 30-71111111-1/);
    expect(shown).toMatch(/Condición de IVA Responsable inscripto/);
    expect(shown).toMatch(/Domicilio Calle Falsa 123, CABA/);
    expect(shown).toMatch(/Emails? compras@example\.com/);
    expect(shown).toMatch(/Teléfono 11 4444-5555/);
    // La ficha va por partes (Identificación y Contacto) y la persona de contacto es "Persona" (galería de la 2.7).
    expect(shown).toMatch(/Identificación Alias loro/);
    expect(shown).toMatch(/Contacto Emails? compras@example\.com/);
    expect(shown).toMatch(/Persona María \(compras\)/);
    expect(shown).toMatch(/Notas Factura a 30 días/);
    expect(shown).toMatch(/Último uso 28\/11\/2026/);
  });
});

describe('arcli clientes ver: los últimos comprobantes (CLIENTES-1 PR 2, P3)', () => {
  /** 7 Facturas C de testing al cliente (del 21 al 27/11), una a otro y una de producción al mismo. */
  async function seedVouchers(): Promise<void> {
    const days = [1, 2, 3, 4, 5, 6, 7];

    await clients.seedVoucherList(
      testFolder(),
      CUIT,
      'testing',
      [
        ...days.map((numero) => clients.voucherTo(CLIENT_CUIT, numero, `2026-11-2${numero}`)),
        clients.voucherTo(OTHER_CLIENT_CUIT, 8, '2026-11-28'),
      ].reverse(),
    );
    await clients.seedVoucherList(testFolder(), CUIT, 'produccion', [clients.voucherTo(CLIENT_CUIT, 50, '2026-11-29')]);
  }

  it('--json: los 5 más nuevos del entorno con su documento, del más nuevo al más viejo', async () => {
    await seedClients([companyClient()]);
    await seedVouchers();

    const { ultimosComprobantes } = json<Cliente>(await run('clientes', 'ver', 'loro', '--json'));

    expect(ultimosComprobantes?.map(({ numero }) => numero)).toEqual([7, 6, 5, 4, 3]);
    expect(ultimosComprobantes?.[0]).toEqual({
      cae: '76100000000007',
      comprobante: 'Factura C',
      fecha: '2026-11-27',
      numero: 7,
      puntoVenta: 2,
      tipoArca: 11,
      total: 7000,
    });
  });

  it('--produccion (o el entorno de la config) mira los de ese entorno', async () => {
    await seedClients([companyClient()]);
    await seedVouchers();

    const numbers = async (...flags: string[]) =>
      json<Cliente>(await run('clientes', 'ver', 'loro', ...flags, '--json')).ultimosComprobantes?.map(
        ({ numero }) => numero,
      );

    expect(await numbers('--produccion')).toEqual([50]);
    expect((await runCli('config', 'establecer', 'entorno', 'produccion')).code).toBe(0);
    expect(await numbers()).toEqual([50]);
  });

  it('sin base de comprobantes: la lista vacía, y no la crea', async () => {
    await seedClients([companyClient()]);

    expect(json<Cliente>(await run('clientes', 'ver', 'loro', '--json')).ultimosComprobantes).toEqual([]);
    expect(existsSync(clients.vouchersFileOf(testFolder(), CUIT, 'testing'))).toBe(false);
  });

  it('con comprobantes.db dañada: la ficha sale igual, sin comprobantes y con un aviso', async () => {
    await seedClients([companyClient()]);
    await seedVouchers();
    truncateSync(clients.vouchersFileOf(testFolder(), CUIT, 'testing'), 100);

    const shown = json<Cliente>(await run('clientes', 'ver', 'loro', '--json'));

    expect(shown).toMatchObject({ alias: 'loro', ultimosComprobantes: [] });
    expect(shown.avisos?.join('\n')).toMatch(/comprobantes/);

    const text = await run('clientes', 'ver', 'loro');

    expect(text.code, text.stderr).toBe(0);
    expect(plain(text.stdout)).toContain('DISTRIBUIDORA ÑANDÚ SRL');
    // Dice qué base y qué hacer, en un aviso de atención (galería de la 2.7).
    expect(plain(text.stderr)).toMatch(
      /DATOS LOCALES.*La base de comprobantes de testing está dañada\. La ficha sale sin sus últimos comprobantes\. Volvé a la última copia con `arcli datos restaurar ultima --testing`\./,
    );
  });

  it('en texto: los comprobantes con su número, aclarando que son los de esta computadora', async () => {
    await seedClients([companyClient()]);
    await seedVouchers();

    const { code, stderr, stdout } = await run('clientes', 'ver', 'loro');
    const shown = plain(stdout);

    expect(code, stderr).toBe(0);
    expect(shown).toContain('00002-00000007');
    expect(shown).toContain('00002-00000003');
    expect(shown).not.toContain('00002-00000002');
    expect(shown).toContain('de esta computadora');
  });
});

/** Cada comando, con lo que necesita para llegar a la base. */
const EVERY_COMMAND: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['clientes', ['clientes']],
  ['clientes ver', ['clientes', 'ver', 'loro']],
  ['clientes agregar', ['clientes', 'agregar', '--dni', CLIENT_DNI, '--nombre', 'Juan Pérez']],
  ['clientes editar', ['clientes', 'editar', 'loro', '--notas', 'Factura a 30 días']],
  ['clientes eliminar', ['clientes', 'eliminar', 'loro', '--confirmar']],
];

describe('los errores de todos los comandos clientes (CLIENTES-1 PR 2)', () => {
  it.each(EVERY_COMMAND)('%s sin CUIT configurado: CONFIGURATION_ERROR, y no crea nada', async (_name, args) => {
    expect((await runCli('config', 'eliminar', 'cuit')).code).toBe(0);

    const result = await run(...args, '--json');

    expect(failure(result)).toMatchObject({ codigo: 'CONFIGURATION_ERROR', error: expect.stringContaining('CUIT') });
    expect(existsSync(join(testFolder(), 'datos'))).toBe(false);
  });

  it.each(EVERY_COMMAND)(
    '%s con clientes.db dañada: LOCAL_DATA_ERROR con cómo volver a una copia de clientes',
    async (_name, args) => {
      await seedClients([companyClient()]);
      truncateSync(clientsFile(), 100);

      const result = await run(...args, '--json');

      expect(result.code).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        codigo: 'LOCAL_DATA_ERROR',
        detalles: { motivo: 'danada' },
        sugerencia: expect.stringContaining('arcli datos restaurar ultima --clientes'),
      });
    },
  );
});
