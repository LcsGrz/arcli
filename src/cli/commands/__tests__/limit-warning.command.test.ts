import { writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emitted, invoiceC, vouchersFile } from './comprobantes.importar.fixture';
import { arca, plain, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';
import { batchArgs } from './pending-unsent.fixture';
import { save } from './resumen.fixture';

/** El aviso del tope del monotributo en las vistas previas de los comandos, el 18/11/2026, contra el ARCA falso. */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands({ emits: true });

const LIMIT = 'Pasa el tope de `monotributo.tope`, de $ 1.000.000.';
const FC = ['fc', '--cp', '--cfinal', '-m', '200.000', '--produccion'] as const;
const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St'],
  ...['--pais-destino', '212', '--moneda', 'USD', '--cotizacion-moneda', '1450', '-m', '200', '--produccion'],
];

const avisosOf = (stdout: string): string[][] =>
  [JSON.parse(stdout) as unknown]
    .flat()
    .map((one) => (one as { avisos?: string[] }).avisos ?? [])
    .map((avisos) => avisos.map(plain));
const limitsIn = (avisos: readonly string[]) => avisos.filter((aviso) => aviso.includes('Pasa el tope'));

beforeEach(async () => {
  writeConfig({ monotributo: { tope: 1_000_000 }, verificarFce: false });
  await save(emitted(invoiceC(1, { fecha: '2026-03-10', total: 90_000_000 })));
});

describe('el aviso del tope', () => {
  it('en texto y en `avisos` del --json, sin cambiar el código de salida ni preguntarle nada más a ARCA', async () => {
    const json = await run(...FC, '--json');

    expect(json.code, json.stderr).toBe(0);
    expect(limitsIn(avisosOf(json.stdout).flat())).toEqual([expect.stringContaining(LIMIT)]);

    const operations = () =>
      arca()
        .requests.map(({ operation }) => operation)
        .filter((operation) => operation !== 'loginCms');
    const asked = operations();

    writeConfig({ monotributo: { tope: 100_000_000 } });

    const under = await run(...FC, '--json');

    expect(limitsIn(avisosOf(under.stdout).flat())).toEqual([]);
    expect(operations()).toEqual([...asked, ...asked]);

    writeConfig({ monotributo: { tope: 1_000_000 } });
    expect(seen(await run(...FC))).toContain('Pasa el tope de');
  });

  it('en un lote, una sola vez y con la suma de todos', async () => {
    const args = batchArgs({ montoTotal: 60_000 }, { montoTotal: 60_000 });
    const { code, stderr, stdout } = await run(...args, '--produccion', '--json');

    expect(code, stderr).toBe(0);
    expect(avisosOf(stdout).map((avisos) => limitsIn(avisos).length)).toEqual([1, 0]);
    expect(plain(stdout)).toContain('con los 2 de este lote, $ 1.020.000.');
  });

  it('en la E, en pesos', async () => {
    const { code, stderr, stdout } = await run(...FE, '--json');

    expect(code, stderr).toBe(0);
    expect(limitsIn(avisosOf(stdout).flat())).toEqual([expect.stringContaining('$ 1.190.000.')]);
  });

  it('una base que no se puede leer no impide la vista previa ni emitir', async () => {
    writeFileSync(vouchersFile(), 'esto no es una base');

    const { code, stderr, stdout } = await run(...FC, '--emitir', '--json');

    expect(code, stderr).toBe(0);
    expect(arca().count('FECAESolicitar')).toBe(1);
    expect(limitsIn(avisosOf(stdout).flat())).toEqual([]);
  });

  it('en testing, nada', async () => {
    const { stdout } = await run(...FC.slice(0, -1), '--testing', '--json');

    expect(limitsIn(avisosOf(stdout).flat())).toEqual([]);
  });
});
