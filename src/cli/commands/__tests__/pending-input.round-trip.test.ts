import { describe, expect, it, vi } from 'vitest';

import { EXPORT_VOUCHER_KINDS, type ExportVoucherKind, isExportNote } from '../../../modules/catalog/export-kinds';
import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { readPendingRows } from '../../../testing/pending-database';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import {
  CLIENT_CUIT,
  configDirectory,
  E_NOTE,
  FE,
  runBilling,
  runExport,
  type RunOptions,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/**
 * La `entrada` que se guarda de cada comprobante es un JSON de `--cargar`: cargarla de nuevo, con otra config, manda a
 * ARCA la misma solicitud. El ARCA falso da siempre el número 42.
 */
vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));

useEmissionSequence();

const CBU = '0110599520000012345678';
const CONFIG = {
  alicuotaPorDefecto: '21',
  cbu: CBU,
  conceptoPorDefecto: 'servicios',
  condicionVenta: 'contado',
  monedaPorDefecto: 'PES',
};
/** Otra config: si la entrada no lo dijera todo, la segunda solicitud saldría distinta. */
const OTHER_CONFIG = {
  alicuotaPorDefecto: '10.5',
  conceptoPorDefecto: 'productos',
  condicionVenta: 'cheque',
  exportacion: {},
  monedaPorDefecto: 'DOL',
  puntoVentaPorDefecto: 9,
};

const savedRow = (position: number) =>
  readPendingRows({ cuit: '20111111112', dataDirectory: configDirectory() })[position];
const savedInput = (position: number) => savedRow(position)?.entrada;

type Execute = (args: readonly string[], options: RunOptions) => ReturnType<typeof runBilling>;

/** Emite con `args`, vuelve a emitir con la entrada guardada y compara lo que recibió ARCA. */
async function expectRoundTrip(execute: Execute, args: readonly string[], config: RunOptions['config'] = CONFIG) {
  const first = await execute([...args, '--emitir'], { config, json: true });

  expect(first.events.at(-1), first.stderr).toBe('fin: exit 0');

  const entrada = savedInput(0);

  expect(entrada).toBeDefined();

  const second = await execute(['--cargar', writeInput(entrada), '--emitir'], { config: OTHER_CONFIG, json: true });

  expect(second.events.at(-1), second.stderr).toBe('fin: exit 0');
  expect(second.sent).toEqual(first.sent);
  // Lo que ARCA no recibe y va en el PDF: la condición de venta, la descripción y el receptor.
  expect(savedRow(1)?.contexto).toEqual(savedRow(0)?.contexto);
  // Y convertirla otra vez no la cambia.
  expect(savedInput(1)).toEqual(entrada);

  return entrada;
}

const billing =
  (shortcut: VoucherShortcut, issued = {}): Execute =>
  (args, options) =>
    runBilling(args, { ...options, issued, shortcut });
const exportation =
  (kind?: ExportVoucherKind): Execute =>
  (args, options) =>
    runExport(args, { ...options, kind });

describe('cada familia', () => {
  it.each(Object.values(VOUCHER_KIND_MAP).map((kind) => [kind.shortcut, kind] as const))('%s', async (_name, kind) => {
    const [shortcut, ...args] = argsForKind(kind, CLIENT_CUIT);
    const issued =
      kind.isElectronicCredit || kind.letter === 'a' ? { documentNumber: CLIENT_CUIT, documentTypeCode: 80 } : {};

    await expectRoundTrip(billing(shortcut as VoucherShortcut, issued), args);
  });

  it.each(EXPORT_VOUCHER_KINDS.map((kind) => [kind.shortcut, kind] as const))('%s', async (_name, kind) => {
    await expectRoundTrip(exportation(kind), isExportNote(kind) ? E_NOTE : FE);
  });
});

describe('sin alícuota escrita ni en la config', () => {
  const config = { ...CONFIG, alicuotaPorDefecto: undefined };

  it.each<[VoucherShortcut, string | undefined]>([
    ['fa', '21'],
    ['fb', '21'],
    ['ncb', '21'],
    ['rb', '21'],
    ['fc', undefined],
    ['ncc', undefined],
    ['rc', undefined],
  ])('%s: queda la que se usó, %s', async (shortcut, rate) => {
    const kind = VOUCHER_KIND_MAP[shortcut];
    const args = argsForKind(kind, CLIENT_CUIT).slice(1);
    const issued = kind.letter === 'a' ? { documentNumber: CLIENT_CUIT, documentTypeCode: 80 } : {};
    const entrada = await expectRoundTrip(billing(shortcut, issued), args, config);

    expect((entrada as { readonly alicuotaIva?: string }).alicuotaIva).toBe(rate);
  });
});

describe('con más datos', () => {
  const TO_COMPANY = ['--cuit', String(CLIENT_CUIT), '--ir-ri'];

  it.each<[string, VoucherShortcut, readonly string[]]>([
    [
      'varias alícuotas, exento y no gravado',
      'fa',
      [
        '--cp',
        ...TO_COMPANY,
        '--alicuota',
        '21:121',
        '--alicuota',
        '10.5:110,50',
        '--exento',
        '10',
        '--nogravado',
        '5',
      ],
    ],
    [
      'fechas, servicio y vencimiento',
      'fc',
      [
        ...['-m', '1000', '--cs', '--cfinal', '-f', '17/11/2026', '--sd', '01/11/2026', '--sh', '15/11/2026'],
        ...['--vto', '30/11/2026'],
      ],
    ],
    ['el día de vencimiento', 'fc', ['-m', '1000', '--cs', '--cfinal', '--dia', '25']],
    ['una moneda con cotización', 'fc', ['-m', '100', '--cs', '--cfinal', '--moneda', 'DOL', '--cm', '1450,5']],
    [
      'la misma moneda, con la cotización de ARCA',
      'fc',
      ['-m', '100', '--cs', '--cfinal', '--moneda', 'DOL', '--misma-moneda'],
    ],
    ['una nota por período', 'ncc', ['-m', '1000', '--cs', '--cfinal', '--pd', '01/10/2026', '--ph', '31/10/2026']],
    [
      'un DNI, sin condición de venta y sin PDF',
      'fb',
      ['-m', '1000', '--cp', '--dni', '12345678', '--ir-cf', '--sin-condicion-venta', '--sin-pdf'],
    ],
    [
      'la transferencia de la FCE',
      'fcea',
      ['-m', '10000000', '--cp', ...TO_COMPANY, '--cbu', CBU, '--transferencia', 'adc', '--vto', '30/11/2026'],
    ],
  ])('%s', async (_name, shortcut, args) => {
    await expectRoundTrip(billing(shortcut), args);
  });

  it.each<[VoucherShortcut, readonly string[]]>([
    ['fa', TO_COMPANY],
    ['fb', ['--cfinal']],
    ['fc', ['--cfinal']],
  ])('los ítems de una %s, sin el monto: es su suma', async (shortcut, args) => {
    const entrada = await expectRoundTrip(billing(shortcut), [
      ...['--cs', ...args, '--item', 'Remera|2|15000', '--item', 'ENV-1|Envío|0,5|3500,55|servicio'],
    ]);

    expect(entrada).toMatchObject({
      items: [
        { cantidad: 2, descripcion: 'Remera', precioUnitario: 15_000 },
        { cantidad: 0.5, codigo: 'ENV-1', descripcion: 'Envío', precioUnitario: 3500.55, unidad: 'servicio' },
      ],
    });
    expect(entrada).not.toHaveProperty('montoTotal');
  });

  it('una E de bienes en dólares, con incoterm, unidades y el número escrito', async () => {
    const entrada = await expectRoundTrip(exportation(), [
      ...['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
      ...['--id-impositivo', 'US-1', '--tipo-expo', '1', '--incoterm', 'FOB', '--idioma', '1', '--moneda', 'DOL'],
      ...['--cm', '1450,5', '--item', 'A1|Mesas|2|100|7', '--forma-pago', 'Contado', '--observaciones', 'Frágil'],
      ...['--obs-comerciales', 'Lote 3', '--numero', '42', '--id-solicitud', '77', '-f', '17/11/2026'],
    ]);

    expect(entrada).toMatchObject({ idSolicitud: 77, numero: 42 });
  });

  it('la condición de venta de la config queda en la entrada', async () => {
    const entrada = await expectRoundTrip(billing('fc'), ['-m', '1000', '--cs', '--cfinal']);

    expect(entrada).toMatchObject({ condicionVenta: 'contado' });
  });

  it('sin condición de venta en la config, tampoco la toma de otra', async () => {
    const entrada = await expectRoundTrip(billing('fc'), ['-m', '1000', '--cs', '--cfinal'], {
      ...CONFIG,
      condicionVenta: undefined,
    });

    expect(entrada).toMatchObject({ condicionVenta: null });
  });

  it('lo que solo va en el PDF también queda', async () => {
    const entrada = await expectRoundTrip(billing('fc'), [
      ...['-m', '1000', '--cs', '--cfinal', '--descripcion', 'Clases', '--receptor-nombre', 'Ana Ficticia'],
      ...['--receptor-domicilio', 'Calle 1', '--condicion-venta', 'cheque'],
    ]);

    expect(entrada).toMatchObject({
      condicionVenta: 'cheque',
      descripcion: 'Clases',
      receptorDomicilio: 'Calle 1',
      receptorNombre: 'Ana Ficticia',
    });
  });
});
