import { existsSync, truncateSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { companyClient, foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import {
  expectNothingSentToArca,
  failure,
  failureText,
  type Json,
  json,
  savedVoucherRows,
  useSavedClientFixture,
  warningsOf,
  wsfexSent,
} from './saved-client.fixture';

/**
 * Tests primero de CLIENTES-1 PR 3 en la E (docs/backlog/diseno-clientes-1-3.md, "La transición en la E" y "Decidido el
 * 3/12", P1 b y P4 a): `fe --cliente <guardado>` completa nombre, domicilio, país, CUIT del país e ID impositivo; hasta
 * la 3.0, `--cliente` con algo que no es un guardado sigue siendo el nombre, con aviso de deprecado. El nombre y el
 * domicilio pasan a `--receptor-nombre` y `--receptor-domicilio` (y `receptorNombre`/`receptorDomicilio` en
 * `--cargar`); los viejos siguen andando con aviso.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

/** `acme-us`: Acme Inc., Estados Unidos (212), CUIT del país 55000002126 e ID impositivo US-000-TEST. */
const FOREIGN = foreignClient();

const AMOUNT = ['-m', '1500', '--item', '001|Servicios|1|1500|unidad'];
const EMIT = ['--emitir', '--json'];

/** Lo que recibe ARCA del cliente `acme-us`. */
const TO_FOREIGN = {
  Cliente: 'Acme Inc.',
  Cuit_pais_cliente: 55000002126,
  Domicilio_cliente: '1 Main St, Springfield',
  Dst_cmp: 212,
  Id_impositivo: 'US-000-TEST',
};

const DEPRECATED = /deprecad/i;

describe('guarda: el arnés emite la E y siembra clientes del exterior (vale hoy)', () => {
  it('fe con --cliente como nombre y --domicilio-cliente emite como siempre', async () => {
    json(
      await run(
        'fe',
        ...AMOUNT,
        '--cliente',
        'ACME LLC',
        '--domicilio-cliente',
        '123 Main St',
        '--pais-destino',
        '212',
        ...EMIT,
      ),
    );

    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'ACME LLC', Domicilio_cliente: '123 Main St' })]);
  });

  it('el cliente del exterior sembrado se ve con arcli clientes', async () => {
    await seed(FOREIGN);

    expect(json(await run('clientes', 'ver', 'acme-us', '--json'))).toMatchObject({
      exterior: { cuitPais: '55000002126', idImpositivo: 'US-000-TEST', pais: 212 },
    });
  });
});

describe('fe --cliente con un cliente guardado (CLIENTES-1 PR 3)', () => {
  it.each([
    ['fe', ['fe']],
    ['factura e', ['factura', 'e']],
  ])('%s: ARCA recibe nombre, domicilio, país, CUIT del país e ID impositivo, sin aviso', async (_name, command) => {
    await seed(FOREIGN);

    const result = await run(...command, ...AMOUNT, '--cliente', 'acme-us', ...EMIT);

    json(result);
    expect(wsfexSent()).toEqual([expect.objectContaining(TO_FOREIGN)]);
    expect(warningsOf(result)).not.toMatch(DEPRECATED);
  });

  it('el JSON trae clienteGuardado', async () => {
    const [saved] = await seed(FOREIGN);
    const result = json(await run('fe', ...AMOUNT, '--cliente', 'acme-us', ...EMIT));

    expect(result.clienteGuardado).toEqual({ alias: 'acme-us', id: saved!.id });
  });

  it('lo escrito gana: --receptor-nombre y --receptor-domicilio pisan lo guardado', async () => {
    await seed(FOREIGN);
    json(
      await run(
        ...['fe', ...AMOUNT, '--cliente', 'acme-us'],
        ...['--receptor-nombre', 'Acme Europe BV', '--receptor-domicilio', 'Otra 123', ...EMIT],
      ),
    );

    expect(wsfexSent()).toEqual([
      expect.objectContaining({ ...TO_FOREIGN, Cliente: 'Acme Europe BV', Domicilio_cliente: 'Otra 123' }),
    ]);
  });

  it('un cliente con documento argentino: error antes de ARCA', async () => {
    await seed(companyClient());

    // Con país y domicilio escritos: lo único que falta para emitir es que el receptor sirva para la E.
    const result = await run(
      ...['fe', ...AMOUNT, '--cliente', 'loro', '--receptor-domicilio', 'Calle Falsa 123'],
      ...['--pais-destino', '212', '--id-impositivo', 'AR-TEST', ...EMIT],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).not.toMatch(/Falta/);
    expectNothingSentToArca();
  });

  it('lo emitido queda con cliente_id y clientes ver lo muestra por el vínculo', async () => {
    const [saved] = await seed(FOREIGN);

    json(await run('fe', ...AMOUNT, '--cliente', 'acme-us', ...EMIT));

    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([
      expect.objectContaining({ cliente_id: saved!.id, numero: 8, tipo_arca: 19 }),
    ]);
    expect(json(await run('clientes', 'ver', 'acme-us', '--json')).ultimosComprobantes).toEqual([
      expect.objectContaining({ numero: 8, tipoArca: 19 }),
    ]);
  });

  it('anota el último uso del cliente', async () => {
    const [saved] = await seed(FOREIGN);

    json(await run('fe', ...AMOUNT, '--cliente', 'acme-us', ...EMIT));

    expect((await fixture.store().findById(saved!.id))?.lastUsedAt).toEqual(expect.any(String));
  });

  it('guarda en el cliente el nombre del país que trajo la tabla de ARCA (cargado por código)', async () => {
    await seed(FOREIGN);

    expect(json(await run('clientes', 'ver', 'acme-us', '--json')).exterior).toMatchObject({ paisNombre: null });

    json(await run('fe', ...AMOUNT, '--cliente', 'acme-us', ...EMIT));

    expect(json(await run('clientes', 'ver', 'acme-us', '--json')).exterior).toMatchObject({
      pais: 212,
      paisNombre: 'ESTADOS UNIDOS',
    });
  });
});

describe('la transición del nombre y el domicilio en la E (CLIENTES-1 PR 3)', () => {
  it('--cliente con un nombre que no es un guardado: emite como hoy y avisa con --receptor-nombre', async () => {
    const result = await run(
      ...['fe', ...AMOUNT, '--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212'],
      ...EMIT,
    );

    expect(json(result)).not.toHaveProperty('clienteGuardado');
    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'ACME LLC' })]);
    expect(warningsOf(result)).toMatch(DEPRECATED);
    expect(warningsOf(result)).toContain('--receptor-nombre "ACME LLC"');
    // Leer para saber si es un guardado no crea la base.
    expect(existsSync(fixture.clientsFile())).toBe(false);
  });

  it('--domicilio-cliente sigue andando, con aviso que nombra --receptor-domicilio', async () => {
    const result = await run(
      ...['fe', ...AMOUNT, '--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212'],
      ...EMIT,
    );

    json(result);
    expect(wsfexSent()).toEqual([expect.objectContaining({ Domicilio_cliente: '123 Main St' })]);
    expect(warningsOf(result)).toContain('--receptor-domicilio');
  });

  it('--receptor-nombre y --receptor-domicilio: emite sin avisos de deprecado', async () => {
    const result = await run(
      ...['fe', ...AMOUNT, '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St'],
      ...['--pais-destino', '212', ...EMIT],
    );

    json(result);
    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'ACME LLC', Domicilio_cliente: '123 Main St' })]);
    expect(warningsOf(result)).not.toMatch(DEPRECATED);
  });

  it('--cliente que no es un guardado con --receptor-nombre: dos nombres, error antes de ARCA', async () => {
    const result = await run(
      ...['fe', ...AMOUNT, '--cliente', 'ACME LLC', '--receptor-nombre', 'Otra LLC', '--pais-destino', '212'],
      ...EMIT,
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('--receptor-nombre');
    expectNothingSentToArca();
  });

  it('clientes.db ilegible: toma --cliente como nombre, con el aviso de la base', async () => {
    await seed(FOREIGN);
    truncateSync(fixture.clientsFile(), 100);

    // El domicilio, escrito: la E lo pide, y sin la base no sale del cliente guardado.
    const result = await run(
      ...['fe', ...AMOUNT, '--cliente', 'acme-us', '--receptor-domicilio', '1 Main St, Springfield'],
      ...['--pais-destino', '212', ...EMIT],
    );

    expect(json(result)).not.toHaveProperty('clienteGuardado');
    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'acme-us' })]);
    expect(warningsOf(result)).toMatch(/--clientes|clientes\.db|base de clientes/i);
  });
});

describe('--cargar de la E: cliente, receptorNombre y receptorDomicilio (CLIENTES-1 PR 3)', () => {
  const ITEM = {
    items: [{ cantidad: 1, codigo: '001', descripcion: 'Servicios', precioUnitario: 1500 }],
    montoTotal: 1500,
  };
  const load = (content: Json) => run('fe', '--cargar', fixture.writeInput('comprobante.json', content), ...EMIT);

  it('la clave cliente con un guardado completa el receptor', async () => {
    const [saved] = await seed(FOREIGN);
    const result = json(await load({ ...ITEM, cliente: 'acme-us' }));

    expect(wsfexSent()).toEqual([expect.objectContaining(TO_FOREIGN)]);
    expect(result.clienteGuardado).toEqual({ alias: 'acme-us', id: saved!.id });
  });

  it('las claves viejas cliente (como nombre) y domicilioCliente: emite con aviso que nombra las nuevas', async () => {
    const result = await load({ ...ITEM, cliente: 'ACME LLC', domicilioCliente: '123 Main St', paisDestino: 212 });

    json(result);
    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'ACME LLC', Domicilio_cliente: '123 Main St' })]);
    expect(warningsOf(result)).toMatch(DEPRECATED);
    expect(warningsOf(result)).toContain('receptorNombre');
    expect(warningsOf(result)).toContain('receptorDomicilio');
  });

  it('las claves nuevas receptorNombre y receptorDomicilio: emite sin aviso de deprecado', async () => {
    const result = await load({
      ...ITEM,
      paisDestino: 212,
      receptorDomicilio: '123 Main St',
      receptorNombre: 'ACME LLC',
    });

    json(result);
    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'ACME LLC', Domicilio_cliente: '123 Main St' })]);
    expect(warningsOf(result)).not.toMatch(DEPRECATED);
  });

  it('cliente que no es un guardado con receptorNombre: dos nombres, error antes de ARCA', async () => {
    const result = await load({ ...ITEM, cliente: 'ACME LLC', paisDestino: 212, receptorNombre: 'Otra LLC' });

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('receptorNombre');
    // Hoy la clave no existe: el error tiene que ser el de los dos nombres.
    expect(failureText(result)).not.toContain('no existe');
    expectNothingSentToArca();
  });
});
