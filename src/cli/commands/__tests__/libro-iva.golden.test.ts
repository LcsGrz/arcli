import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCli } from '../../__tests__/config-keys.fixture';

import {
  ALICUOTAS_FILE,
  bookFolder,
  CBTE_FILE,
  facturasA,
  neighbors,
  outFolder,
  type Run,
  run,
  seed,
  seedCompleteNovember,
  useVatBookCommand,
  voucher,
} from './libro-iva.fixture';

/**
 * Salida dorada de `arcli libro-iva` (contrato del `--json` y de cada error, y la salida en texto a 40 columnas, sin
 * color y en ASCII), como `json-golden.test.ts`: exit code, stdout y stderr, byte a byte con su archivo en
 * `src/cli/__tests__/__golden__/`. La carpeta de salida del test se ve como `<carpeta>`. Para regenerarlos a propósito:
 * `bun run test src/cli/commands/__tests__/libro-iva.golden.test.ts -u`, y revisar el diff.
 */

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): never {
      throw new Error('El Libro IVA no va a ARCA.');
    }
  },
}));

useVatBookCommand();

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * La carpeta temporal del test, también escapada dentro de un JSON en Windows. En el comando sugerido, PowerShell la
 * lleva entre comillas simples (tiene `\\`): en el archivo dorado se ve igual en todas las plataformas.
 */
function normalize(text: string): string {
  const folder = outFolder();

  return [folder.replaceAll('\\', '\\\\'), folder]
    .reduce((result, path) => result.split(path).join('<carpeta>'), text)
    .replace(/<carpeta>(?:\\{1,2}[\w.-]+)+/g, (match) => match.replace(/\\{1,2}/g, '/'))
    .replaceAll("'<carpeta>'", '<carpeta>');
}

async function golden(name: string, args: readonly string[], { text = false } = {}): Promise<void> {
  if (text) {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
  }

  // En texto, desde la carpeta de salida y sin `--carpeta`: la carpeta del libro se ve relativa, igual en cualquier
  // equipo.
  const full = ['libro-iva', ...(text ? [] : ['--carpeta', outFolder()]), '--periodo', '11/2026', ...args];
  const previous = process.cwd();

  process.chdir(outFolder());

  let result: Run;

  try {
    result = await run(full, { columns: text ? 40 : 0 });
  } finally {
    process.chdir(previous);
  }

  await expect(
    [
      `$ arcli ${full.map(normalize).join(' ')}`,
      `exit: ${result.code}`,
      '--- stdout ---',
      normalize(result.stdout),
      '--- stderr ---',
      normalize(result.stderr),
    ].join('\n'),
  ).toMatchFileSnapshot(`../../__tests__/__golden__/${name}.txt`);
}

describe('arcli libro-iva: salida dorada', () => {
  it('libro-iva: el --json del mes entero', async () => {
    await seedCompleteNovember();

    await golden('libro-iva', ['--json']);
  });

  it('libro-iva-texto: a 40 columnas, sin color y en ASCII', async () => {
    await seedCompleteNovember();

    await golden('libro-iva-texto', [], { text: true });
  });

  it('libro-iva-sin-movimiento: el --json sin comprobantes', async () => {
    await golden('libro-iva-sin-movimiento', ['--json']);
  });

  it('libro-iva-sin-movimiento-texto', async () => {
    await golden('libro-iva-sin-movimiento-texto', [], { text: true });
  });

  it('error-libro-iva-incompleto: VAT_BOOK_INCOMPLETE con un hueco, un borde y uno sin detalle', async () => {
    await seed([
      ...facturasA(101, 103),
      ...neighbors({ desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 }, 'siguiente'),
      voucher({ detalleCompleto: false, fecha: '2026-11-05', numero: 201, tipo: 6 }),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 }),
      voucher({ fecha: '2026-11-06', numero: 15, receptorTipoDocumento: 87, tipo: 3 }),
      ...neighbors({ desde: 15, hasta: 15, puntoVenta: 3, tipo: 3 }),
    ]);

    await golden('error-libro-iva-incompleto', ['--json']);
  });

  it('error-libro-iva-incompleto-texto', async () => {
    await seed([...facturasA(101, 103), ...neighbors({ desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 }, 'siguiente')]);

    await golden('error-libro-iva-incompleto-texto', [], { text: true });
  });

  it('error-libro-iva-monotributo: VAT_BOOK_NOT_APPLICABLE', async () => {
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'responsable-monotributo')).code).toBe(0);

    await golden('error-libro-iva-monotributo', ['--json']);
  });

  it('error-libro-iva-reemplazar: VAT_BOOK_REPLACE_CONFIRMATION', async () => {
    await seedCompleteNovember();
    mkdirSync(bookFolder());
    writeFileSync(join(bookFolder(), CBTE_FILE), 'el de antes');
    writeFileSync(join(bookFolder(), ALICUOTAS_FILE), 'el de antes');

    await golden('error-libro-iva-reemplazar', ['--json']);
  });

  it('error-libro-iva-periodo: INPUT_VALIDATION_ERROR de un mes que no terminó', async () => {
    const result = await run(['libro-iva', '--carpeta', outFolder(), '--periodo', '12/2026', '--json']);

    await expect(
      [`exit: ${result.code}`, '--- stdout ---', result.stdout, '--- stderr ---', normalize(result.stderr)].join('\n'),
    ).toMatchFileSnapshot('../../__tests__/__golden__/error-libro-iva-periodo.txt');
  });
});
