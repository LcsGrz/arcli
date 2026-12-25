import { describe, expect, it, vi } from 'vitest';

import {
  CLIENT_DNI,
  companyClient,
  foreignClient,
  personClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';

import { capturePdfData, CBU, json, useSavedClientFixture, wsfeSent, wsfexSent } from './saved-client.fixture';

/**
 * Los valores habituales del cliente guardado al facturar con `--cliente`: lo que recibe ARCA y lo que ve quien usa el
 * CLI (avisos del `--json`), con los flags y el archivo de `--cargar` por encima y la config por debajo.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

const EMIT = ['--emitir', '--json'];
/** IVA 10,5% es el Id 4 de ARCA; 21%, el 5. Concepto 1 productos, 2 servicios. */
const LORO = companyClient({ valoresPorDefecto: { abc: { alicuotaIva: '10.5', concepto: 'productos' } } });

describe('A, B y C con --cliente y valores habituales', () => {
  it('sin flags, ARCA recibe el concepto y la alícuota habituales, no los de la config', async () => {
    fixture.configure({ alicuotaPorDefecto: '21', conceptoPorDefecto: 'servicios' });
    await seed(LORO);
    json(await run('fa', '-m', '1105', '--cliente', 'loro', ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ Concepto: 1, Iva: [expect.objectContaining({ Id: 4 })] })]);
  });

  it('un flag y el archivo de --cargar le ganan al habitual', async () => {
    await seed(LORO);

    const file = fixture.writeInput('comprobante.json', { alicuotaIva: '21' });

    json(await run('fa', '-m', '1210', '--cs', '--cliente', 'loro', '--cargar', file, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ Concepto: 2, Iva: [expect.objectContaining({ Id: 5 })] })]);
  });

  it('en una C la alícuota habitual no va a ARCA y el --json lo avisa', async () => {
    await seed(LORO);

    const result = json<{ avisos: string[] }>(await run('fc', '-m', '1000', '--cliente', 'loro', ...EMIT));

    expect(wsfeSent()).toEqual([expect.not.objectContaining({ Iva: expect.anything() })]);
    expect(wsfeSent()[0]).toMatchObject({ Concepto: 1, ImpIVA: 0 });
    expect(result.avisos).toContain(
      'La alícuota habitual del cliente "loro" no se usa: la factura C no discrimina IVA.',
    );
  });

  it('la descripción y la condición de venta habituales no se avisan como flags si no hay PDF', async () => {
    // Sin nombre ni domicilio: los del cliente guardado ya disparan hoy el aviso de lo que solo va en el PDF.
    const withoutName = (({ domicilio: _address, nombre: _name, nombreFantasia: _fantasy, ...rest }) => rest)(
      companyClient({
        valoresPorDefecto: { abc: { concepto: 'servicios', condicionVenta: 'Contado', descripcion: 'Abono' } },
      }),
    );

    await seed(withoutName);

    const result = json<{ avisos: string[] }>(await run('fc', '-m', '1000', '--cliente', 'loro', '--sin-pdf', ...EMIT));

    expect(result.avisos.join('\n')).not.toMatch(/solo se usan? en el PDF/);
  });
});

it('con `--item`, la descripción habitual no va ni se avisa: el detalle sale de los ítems', async () => {
  const pdfs = capturePdfData(fixture);

  await seed(companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios', descripcion: 'Abono' } } }));

  const result = json<{ avisos: string[] }>(
    await run('fc', '--item', 'Remera|2|500', '--cliente', 'loro', '--pdf', ...EMIT),
  );

  expect(pdfs().map(({ items }) => items.map(({ descripcion }) => descripcion))).toEqual([['Remera']]);
  expect(result.avisos.join('\n')).not.toMatch(/descripci/);
});

describe('los habituales en las demás familias de A, B y C', () => {
  const MONTH = ['--periodo-desde', '01/10/2026', '--periodo-hasta', '31/10/2026'];

  it.each([
    ['fcea', ['fcea', '-m', '5000000', '--cbu', CBU]],
    ['ra (recibo)', ['ra', '-m', '1105']],
    ['nca por período', ['nca', '-m', '1105', ...MONTH]],
  ])('%s: ARCA recibe el concepto y la alícuota habituales', async (_name, args) => {
    await seed(LORO);
    json(await run(...args, '--cliente', 'loro', ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ Concepto: 1, Iva: [expect.objectContaining({ Id: 4 })] })]);
  });

  it('fb a una persona: concepto y alícuota habituales', async () => {
    await seed(personClient({ valoresPorDefecto: { abc: { alicuotaIva: '10.5', concepto: 'productos' } } }));
    json(await run('fb', '-m', '1105', '--cliente', CLIENT_DNI, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ Concepto: 1, Iva: [expect.objectContaining({ Id: 4 })] })]);
  });
});

describe('la condición de venta habitual en el PDF', () => {
  const WITH_SALE = companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios', condicionVenta: 'Contado' } } });

  it('va al PDF por encima de la de la config', async () => {
    const pdfs = capturePdfData(fixture, { condicionVenta: 'Cuenta corriente' });

    await seed(WITH_SALE);
    json(await run('fc', '-m', '1000', '--cliente', 'loro', ...EMIT));

    expect(pdfs().map(({ condicionVenta }) => condicionVenta)).toEqual(['Contado']);
  });

  it('--sin-condicion-venta la saca (y tampoco va la de la config)', async () => {
    const pdfs = capturePdfData(fixture, { condicionVenta: 'Cuenta corriente' });

    await seed(WITH_SALE);
    json(await run('fc', '-m', '1000', '--cliente', 'loro', '--sin-condicion-venta', ...EMIT));

    expect(pdfs().map(({ condicionVenta }) => condicionVenta)).toEqual([undefined]);
  });
});

describe('E con --cliente y valores habituales', () => {
  it('ARCA recibe el tipo, el incoterm y la forma de pago habituales; un flag los pisa', async () => {
    await seed(
      foreignClient({ valoresPorDefecto: { e: { formaPago: 'Carta de crédito', incoterm: 'FOB', tipoExpo: 4 } } }),
    );
    json(await run('fe', '-m', '500', '--cliente', 'acme-us', ...EMIT));
    json(await run('fe', '-m', '500', '--cliente', 'acme-us', '--tipo-expo', '2', '--forma-pago', 'Contado', ...EMIT));

    expect(wsfexSent()).toEqual([
      expect.objectContaining({ Forma_pago: 'Carta de crédito', Incoterms: 'FOB', Tipo_expo: 4 }),
      expect.objectContaining({ Forma_pago: 'Contado', Incoterms: 'FOB', Tipo_expo: 2 }),
    ]);
  });
});
