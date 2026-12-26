import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { listSelect } from '../../interactive/list-select';

import { arca, location, run, seen } from './pendientes.fixture';
import { FC, FE, inTerminal } from './pending-unsent.fixture';
import { cutSale, FAMILIES, useRepeatedSales } from './repeated-sale.fixture';

/** Con varios CUIT: con cuál se emite, y el `--emisor` de los comandos que se muestran. ARCA es un servidor falso. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

const ANA = '20111111112';
const ESTUDIO = '30709965812';

useRepeatedSales();

const addOther = () => run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');
const emissions = () =>
  arca().requests.filter(({ operation }) => ['FECAESolicitar', 'FEXAuthorize'].includes(operation));

it.each([
  ['fc', FC],
  ['fe', FE],
])('%s --emisor: emite con ese y no cambia el que está en uso', async (_name, args) => {
  await addOther();

  const folder = location().dataDirectory;
  const configOf = (cuit: string) => join(folder, 'datos', cuit, 'config.json');
  // El mismo certificado ficticio: ARCA es falso y acá importa con qué CUIT se pide.
  const saved = JSON.parse(readFileSync(configOf(ANA), 'utf8')) as object;

  writeFileSync(configOf(ESTUDIO), JSON.stringify({ ...saved, cuit: ESTUDIO }));

  const result = await run(...args, '--emisor', 'estudio', '--emitir', '--json');

  expect(result.code, result.stderr).toBe(0);
  expect(emissions()).toHaveLength(1);
  expect(JSON.stringify(emissions())).toContain(ESTUDIO);
  expect(JSON.stringify(emissions())).not.toContain(ANA);
  expect(JSON.parse(readFileSync(join(folder, 'config.json'), 'utf8'))).toMatchObject({ emisorEnUso: ANA });
});

describe('si otra terminal cambia el que está en uso', () => {
  it.each([
    ['fc', FC],
    ['fe', FE],
  ])('%s: entre la vista previa y el "sí", emite con el de la vista previa', async (_name, args) => {
    await addOther();
    inTerminal('Sí, emitir ahora');

    const answer = vi.mocked(listSelect).getMockImplementation()!;

    vi.mocked(listSelect).mockImplementation(async (...question) => {
      // Es otro proceso: solo comparte los archivos.
      const { openConfigFiles } = await import('../../../services/files/config-files');
      const { useIssuer } = await import('../../../modules/config/use-issuer');
      const { dataDirectory } = await import('../../data-directory');

      useIssuer(openConfigFiles(dataDirectory()), 'estudio');

      return answer(...question);
    });

    const result = await run(...args);

    expect(result.code, result.stderr).toBe(0);
    expect(emissions()).toHaveLength(1);
    expect(JSON.stringify(emissions())).toContain(ANA);
    expect(JSON.stringify(emissions())).not.toContain(ESTUDIO);
  });
});

it.each(FAMILIES)(
  '$name: los comandos de un pendiente llevan --emisor, solo con varios CUIT',
  async ({ args, keepAssociated }) => {
    keepAssociated();
    await cutSale(args, { arrives: false });

    expect(seen(await run('pendientes'))).not.toContain('--emisor');
    await addOther();

    const text = seen(await run('pendientes'));
    const again = seen(await run(...args, '--emitir'));

    expect(text).toMatch(new RegExp(`arcli pendientes --emisor ${ANA}`));

    for (const shown of [text, again]) {
      expect(shown.match(/arcli [a-z][a-z-]*(?= )(?! --emisor)/g) ?? []).toEqual([]);
    }
  },
);
