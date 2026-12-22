import { describe, expect, it, vi } from 'vitest';

import { foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import {
  capturePdfReceivers,
  json,
  savedVoucherRows,
  sdk,
  useSavedClientFixture,
  wsfexSent,
} from './saved-client.fixture';

/** El camino entero de los textos de la E: lo que recibe ARCA, `solicitud`, el PDF y lo guardado dicen lo mismo. */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

const ITEM = ['--item', '001|Servicios|1|1500|unidad'];
const FLAGS = ['--receptor-domicilio', '1 Main St', '--pais-destino', '212'];
const EMIT = ['--emitir', '--json'];

const lostIn = (result: { readonly avisos: readonly string[] }) =>
  result.avisos.filter((warning) => warning.startsWith('ARCA no guarda algunas letras'));

describe('los textos de la E (testing, 22/12/2026)', () => {
  it.each([
    ['flags', async () => run('fe', ...ITEM, '--receptor-nombre', 'O’Neill', ...FLAGS, ...EMIT)],
    [
      '--cargar',
      async () =>
        run(
          'fe',
          '--cargar',
          fixture.writeInput('e.json', {
            items: [{ cantidad: 1, descripcion: 'Servicios', precioUnitario: 1500 }],
            paisDestino: 212,
            receptorDomicilio: '1 Main St',
            receptorNombre: 'O’Neill',
          }),
          ...EMIT,
        ),
    ],
    [
      'un cliente guardado',
      async () => {
        await seed(foreignClient({ nombre: 'O’Neill' }));

        return run('fe', ...ITEM, '--cliente', 'acme-us', ...EMIT);
      },
    ],
  ])("O’Neill va como O'Neill, por %s", async (_name, emit) => {
    const receivers = capturePdfReceivers(fixture);
    const result = json<{ readonly avisos: string[]; readonly solicitud: object }>(await emit());

    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: "O'Neill" })]);
    expect(result.solicitud).toMatchObject({ Cliente: "O'Neill" });
    // El mapeo del PDF escapa el HTML.
    expect(receivers()).toEqual([expect.objectContaining({ razonSocial: 'O&#39;Neill' })]);
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ receptor_nombre: "O'Neill" })]);
    expect(lostIn(result)).toEqual([]);
  });

  it('con letras que ARCA no guarda emite y avisa una vez; el PDF y la base conservan el original', async () => {
    const receivers = capturePdfReceivers(fixture);
    const result = json<{ readonly avisos: string[] }>(
      await run('fe', ...ITEM, '--receptor-nombre', 'Łódź', ...FLAGS, ...EMIT),
    );

    expect(lostIn(result)).toEqual([expect.stringContaining('"Ł" y "ź" en el nombre del receptor')]);
    expect(receivers()).toEqual([expect.objectContaining({ razonSocial: 'Łódź' })]);
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ receptor_nombre: 'Łódź' })]);
  });

  it('la vista previa y --revisar avisan lo mismo', async () => {
    const args = ['fe', ...ITEM, '--receptor-nombre', 'Łódź', ...FLAGS, '--json'];
    const preview = json<{ readonly avisos: string[] }>(await run(...args, '--previsualizar'));
    const review = json<{ readonly comprobantes: ReadonlyArray<{ readonly avisos: string[] }> }>(
      await run(...args, '--revisar'),
    );

    expect(lostIn(preview)).toHaveLength(1);
    expect(lostIn(review.comprobantes[0]!)).toEqual(lostIn(preview));
  });

  it('--guardar-cliente reconoce al guardado con el apóstrofo tipográfico: no lo duplica', async () => {
    await seed(
      foreignClient({ cuitPais: undefined, domicilio: '1 Main St', idImpositivo: undefined, nombre: 'O’Neill' }),
    );
    json(await run('fe', ...ITEM, '--receptor-nombre', 'O’Neill', ...FLAGS, '--guardar-cliente', ...EMIT));

    expect(await fixture.store().list()).toHaveLength(1);
  });

  it('--guardar-cliente reconoce al guardado con un guion tipográfico en el ID impositivo: no lo duplica', async () => {
    await seed(foreignClient({ idImpositivo: 'US–000–TEST' }));
    json(
      await run(
        'fe',
        ...ITEM,
        '--receptor-nombre',
        'ACME Incorporated',
        '--id-impositivo',
        'US–000–TEST',
        ...FLAGS,
        '--guardar-cliente',
        ...EMIT,
      ),
    );

    expect(wsfexSent()).toEqual([expect.objectContaining({ Id_impositivo: 'US-000-TEST' })]);
    expect(await fixture.store().list()).toHaveLength(1);
  });

  it.each(['nce', 'nde'])('%s toma el nombre guardado al emitir la factura y no el que devuelve ARCA', async (kind) => {
    const invoice = json<{ readonly cae: string; readonly numero: number }>(
      await run('fe', ...ITEM, '--receptor-nombre', 'Łódź', ...FLAGS, ...EMIT),
    );
    const answer = (await sdk.wsfex.getCmp()) as { readonly FEXGetCMPResult: { readonly FEXResultGet: object } };
    const { FEXGetCMPResult } = answer;

    sdk.wsfex.getCmp.mockResolvedValue({
      FEXGetCMPResult: {
        ...FEXGetCMPResult,
        FEXResultGet: {
          ...FEXGetCMPResult.FEXResultGet,
          Cae: invoice.cae,
          Cbte_nro: invoice.numero,
          Cliente: '¿ód¿',
        },
      },
    });

    const note = [kind, '--item', 'Ajuste|1|500', '--ar', String(invoice.numero), '--json'];
    const preview = json<{ readonly solicitud: object }>(await run(...note, '--previsualizar'));
    const review = json(await run(...note, '--revisar'));

    expect(preview.solicitud).toMatchObject({ Cliente: 'Łódź' });
    expect(JSON.stringify(review)).not.toContain('¿ód¿');
  });
});
