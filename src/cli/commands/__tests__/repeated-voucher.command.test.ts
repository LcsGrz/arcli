import { existsSync, writeFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

import { emitted, invoiceC, store, vouchersFile } from './comprobantes.importar.fixture';
import { ask, connect, shownMessages, useMcpClient, YES } from './mcp.fixture';
import { arca, plain, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';
import { batchArgs, CLIENT_CUIT, LEAVE, unsent } from './pending-unsent.fixture';

/** El aviso de que ya hay un comprobante igual, en los comandos y en `arcli mcp`, el 18/11/2026, contra el ARCA falso. */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands({ emits: true });
useMcpClient();

const WARNING =
  'Ya le hiciste una factura C a ACME por $ 1.000 el 16/11/2026 (00003-00000007). Si es otra venta, seguí.';
const FC = ['fc', '--cp', '--cuit', CLIENT_CUIT, '--iva-receptor', 'responsable-inscripto', '-m', '1000'];
/** La misma, en JSON. */
const SALE = {
  concepto: 'productos',
  ivaReceptor: 'responsable-inscripto',
  montoTotal: 1000,
  numeroDocumento: Number(CLIENT_CUIT),
  tipoDocumento: 'cuit',
};
const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--item', 'Consultoría|1|1500', '--moneda', 'PES'],
];

const repeatedIn = (stdout: string): string[][] =>
  [JSON.parse(stdout) as { avisos?: string[] } | Array<{ avisos?: string[] }>]
    .flat()
    .map(({ avisos = [] }) => avisos.map(plain).filter((aviso) => aviso.includes('Si es otra venta, seguí.')));

const saveInvoice = () =>
  store('testing').save(
    emitted(invoiceC(7, { fecha: '2026-11-16', receptorNumero: CLIENT_CUIT, receptorTipo: 80, total: 100_000 }), {
      receptorNombre: 'ACME',
    }),
  );

beforeEach(() => writeConfig({ exportacion: { actividad: 620100 }, pdf: 'nunca', verificarFce: false }));

it('en texto y en `avisos`, también con `--emitir`: sale igual, con exit 0', async () => {
  await saveInvoice();

  expect(seen(await run(...FC, '--testing'))).toContain('Ya le hiciste una factura C a ACME');

  const { code, stderr, stdout } = await run(...FC, '--testing', '--emitir', '--json');

  expect(code, stderr).toBe(0);
  expect(repeatedIn(stdout)).toEqual([[WARNING]]);
  expect(arca().count('FECAESolicitar')).toBe(1);
});

it('lo guardado en un entorno no avisa en el otro', async () => {
  await saveInvoice();

  expect(repeatedIn((await run(...FC, '--produccion', '--json')).stdout)).toEqual([[]]);
});

it('en un lote, en el segundo', async () => {
  const args = batchArgs(SALE, SALE).filter((arg) => arg !== '--cfinal');
  const { code, stderr, stdout } = await run(...args, '--testing', '--json');

  expect(code, stderr).toBe(0);
  expect(repeatedIn(stdout)).toEqual([[], [expect.stringContaining('El comprobante #1 de este lote es igual')]]);
});

it('en la E, con la que se acaba de emitir', async () => {
  const first = await run(...FE, '--testing', '--emitir', '--json');

  expect(first.code, first.stderr).toBe(0);
  expect(repeatedIn(first.stdout)).toEqual([[]]);
  expect(repeatedIn((await run(...FE, '--testing', '--json')).stdout)).toEqual([
    [expect.stringContaining('Ya le hiciste una factura de exportación E a ACME LLC por $ 1.500 el 18/11/2026')],
  ]);
});

it('sin base no la crea, y una que no se puede leer no frena', async () => {
  expect(repeatedIn((await run(...FC, '--testing', '--json')).stdout)).toEqual([[]]);
  expect(existsSync(vouchersFile('testing'))).toBe(false);

  await saveInvoice();
  writeFileSync(vouchersFile('testing'), 'esto no es una base');

  const { code, stderr, stdout } = await run(...FC, '--testing', '--json');

  expect(code, stderr).toBe(0);
  expect(repeatedIn(stdout)).toEqual([[]]);
});

it('en el cuadro de `arcli mcp`', async () => {
  await saveInvoice();
  await connect(YES);

  const { data } = await ask('emitir_comprobante', {
    comprobante: SALE,
    entorno: 'testing',
    tipo: 'fc',
  });

  expect(plain(shownMessages()[0] ?? '')).toContain(`Aviso: ${WARNING}`);
  expect(data).toMatchObject({ emitido: 'si' });
});

it('al reintentar un pendiente, no', async () => {
  await saveInvoice();
  arca().respond((operation) => (operation === 'FECompUltimoAutorizado' ? { estado: 503 } : undefined));
  expect((await run(...FC, '--testing', '--emitir', '--json', LEAVE)).code).toBe(1);
  expect(unsent()).toHaveLength(1);
  arca().respond(() => undefined);

  const { code, stderr, stdout } = await run('pendientes', 'reintentar', '--testing', '--emitir', '--json');

  expect(code, stderr).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({ emitidos: 1 });
  expect(stdout).not.toContain('Ya le hiciste');
});
