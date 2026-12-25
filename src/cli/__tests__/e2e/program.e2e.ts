import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { drawnQr, readPdf } from '../../../../packages/pdf/src/__tests__/read-pdf';
import { IS_PROGRAM } from '../../../testing/arcli-program';

import { arca, arcli, FC, FE, file, useArcliProcesses } from './arcli-process.fixture';

/**
 * Lo propio del programa armado, que anda sin Node (`bun run programa:probar`). El resto lo cubren los demás e2e, que
 * con ARCLI_PROGRAMA corren sobre él.
 */
describe.runIf(IS_PROGRAM)('el programa armado', () => {
  useArcliProcesses();

  const PDF_TEXTS = ['--descripcion', 'Diseño y señalética, N.º 1', '--receptor-nombre', 'Ñandú Ákos SRL'];

  function completeConfig(condicionIva: string): void {
    const config = JSON.parse(readFileSync(file('config.json'), 'utf8')) as object;
    const emisor = {
      condicionIva,
      domicilio: 'Calle 123',
      iibb: '901-123456-7',
      inicioActividades: '20200301',
      razonSocial: 'Empresa de Prueba SA',
    };

    writeFileSync(file('config.json'), JSON.stringify({ ...config, emisor }));
  }

  /** El PDF que dejó un comando, leído: lo que ve quien lo abre. */
  async function pdfOf(...args: readonly string[]) {
    const { code, stderr, stdout } = await arcli(...args, '--json');

    expect(code, stderr).toBe(0);

    const { numero, pdf } = JSON.parse(stdout) as { numero: number; pdf: { ruta: string } };

    expect(pdf).toEqual({ ruta: expect.any(String) as string });

    const read = readPdf(readFileSync(pdf.ruta));

    return { numero, read: { pages: read.pages, qr: drawnQr(read, 1), texts: read.texts } };
  }

  it.each([
    {
      args: ['fa', '-m', '12100', '--cs', '--cuit', '20409509763', '--ir-ri', ...PDF_TEXTS],
      iva: 'responsable-inscripto',
    },
    { args: [...FC, ...PDF_TEXTS], iva: 'responsable-monotributo' },
    { args: FE, iva: 'responsable-monotributo' },
  ])('el PDF es el mismo que con Node: $args.0', async ({ args, iva }) => {
    arca().useLedger();
    completeConfig(iva);

    const [shortcut = ''] = args;
    const { numero, read } = await pdfOf(...args, '--emitir', '--exportar-pdf');
    const generate = ['pdf', 'generar', shortcut, String(numero)];
    const generated = await pdfOf(...generate);

    vi.stubEnv('ARCLI_PROGRAMA', '');

    try {
      const withNode = await pdfOf(...generate);

      expect(read.texts.length).toBeGreaterThan(20);
      expect(generated).toEqual(withNode);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('el acceso directo abre el programa, con su ícono', async () => {
    const { code, stderr } = await arcli('acceso-directo', file(''), '--json');

    expect(code, stderr).toBe(0);

    const support = file('acceso-directo');
    const [folder, launcher, icon] =
      process.platform === 'darwin'
        ? [file('ARCLI.app/Contents/Resources'), 'arcli.command', 'arcli.icns']
        : [
            support,
            process.platform === 'win32' ? 'arcli.cmd' : 'arcli.sh',
            `arcli.${process.platform === 'win32' ? 'ico' : 'png'}`,
          ];
    const script = readFileSync(join(folder, launcher), 'utf8');

    expect(script).toContain(resolve(process.env.ARCLI_PROGRAMA ?? ''));
    expect(script).not.toMatch(/npm|ARCLI_NODE/);
    expect(readFileSync(join(folder, icon))).toEqual(readFileSync(join('assets/acceso-directo', icon)));
  });

  it('la ayuda no manda a usar npm', async () => {
    const { stdout } = await arcli('--ayuda');

    expect(stdout).toContain('Repositorio: https://github.com/LcsGrz/arcli');
    expect(stdout).not.toContain('npm');
  });
});
