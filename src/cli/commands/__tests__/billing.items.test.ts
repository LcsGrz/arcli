import { describe, expect, it, vi } from 'vitest';

import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { isReceipt, VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { pdfRenderer } from '../../../services/pdf/pdf-renderer';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import {
  CLIENT_CUIT,
  configDirectory,
  type Run,
  runBilling,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/**
 * `--item` y `items` en A, B, C, FCE y recibos: los renglones del PDF. ARCA no los recibe: con ellos el total es su
 * suma, y lo demás sale igual que con `--monto`.
 */
vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));

useEmissionSequence();

const ITEMS = ['--item', 'Remera|2|15000', '--item', 'ENV-1|Envío a domicilio|1|970000|servicio'];
const ITEMS_JSON = [
  { cantidad: 2, descripcion: 'Remera', precioUnitario: 15_000 },
  { cantidad: 1, codigo: 'ENV-1', descripcion: 'Envío a domicilio', precioUnitario: 970_000, unidad: 'servicio' },
];
const TO_COMPANY = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const CONSUMER = ['--cs', '--cfinal'];

/** Los datos del último PDF que se dibujó. */
function drawn(): InvoicePdfData {
  const [data] = vi.mocked(pdfRenderer.render).mock.calls.at(-1) ?? [];

  expect(data, 'se tiene que dibujar un PDF').toBeDefined();

  return data!;
}

const savedVoucher = () =>
  findSavedByCae(
    openSqliteVoucherRecordStore({
      backups: { enabled: false },
      clock: { now: () => new Date() },
      cuit: '20111111112',
      dataDirectory: configDirectory(),
      environment: 'testing',
      version: '0.0.0-test',
    }),
    '75123456789012',
  );

/** El JSON del error, sin las comillas escapadas. */
const errorOf = ({ stderr }: Run) => stderr.replaceAll('\\"', '"');
const askedArca = ({ events }: Run) => events.filter((event) => event.startsWith('ARCA'));
const withoutAmount = (args: readonly string[]) => args.filter((arg) => arg !== '-m' && arg !== '1000000');

describe.each(Object.values(VOUCHER_KIND_MAP).map((kind) => [kind.shortcut, kind] as const))('%s', (_name, kind) => {
  const [shortcut, ...args] = argsForKind(kind, CLIENT_CUIT) as [VoucherShortcut, ...string[]];
  const issued =
    kind.isElectronicCredit || kind.letter === 'a' ? { documentNumber: CLIENT_CUIT, documentTypeCode: 80 } : {};
  const emit = async (extra: readonly string[]) => {
    const run = await runBilling([...extra, '--emitir', '--exportar-pdf'], { issued, json: true, shortcut });

    expect(run.events.at(-1), run.stderr).toBe('fin: exit 0');

    return run;
  };

  it('ARCA recibe lo mismo que con `--monto`, y el PDF lleva un renglón por ítem que suma lo del comprobante', async () => {
    const withAmount = await emit(args);
    const withItems = await emit([...withoutAmount(args), ...ITEMS]);
    const { importeNetoGravado, importeTotal, items } = drawn();
    const netOfIva = kind.letter === 'a' && !isReceipt(kind);
    const fromFile = await emit([...withoutAmount(args), '--cargar', writeInput({ items: ITEMS_JSON })]);

    expect(withItems.sent).toEqual(withAmount.sent);
    // El `--json` no dice nada de los ítems: trae lo que recibió ARCA.
    expect(Object.keys(JSON.parse(withItems.stdout) as object)).toEqual(
      Object.keys(JSON.parse(withAmount.stdout) as object),
    );
    expect(fromFile.sent).toEqual(withAmount.sent);
    expect(drawn().items).toEqual(items);

    expect(items).toMatchObject([
      { cantidad: 2, descripcion: 'Remera', unidadMedida: 'unidades' },
      { cantidad: 1, descripcion: 'ENV-1 - Envío a domicilio', unidadMedida: 'servicio' },
    ]);
    // En la A, el neto, con los decimales para que 2 por el precio dé el renglón; en las demás y en los recibos, el
    // precio escrito.
    expect(items.map(({ precioUnitario, subtotal }) => [precioUnitario, subtotal])).toEqual(
      netOfIva
        ? [
            [12_396.695, 24_793.39],
            [801_652.89, 801_652.89],
          ]
        : [
            [15_000, 30_000],
            [970_000, 970_000],
          ],
    );
    expect(Math.round(items.reduce((sum, { subtotal }) => sum + subtotal * 100, 0))).toBe(
      Math.round((netOfIva ? importeNetoGravado : importeTotal) * 100),
    );
    expect(isReceipt(kind) ? drawn().cbteDescripcion : 'RECIBO').toBe('RECIBO');
    expect(drawn().conceptoDetallado).toBe(isReceipt(kind) || undefined);
  });
});

describe('se rechaza sin llamar a ARCA', () => {
  const RATE = ['--alicuota', '21:100', '--alicuota', '10.5:100'];
  const rates = [
    { monto: 100, tasa: '21' },
    { monto: 100, tasa: '10.5' },
  ];
  const items = [{ cantidad: 1, descripcion: 'Remera', precioUnitario: 200 }];
  const item = ['--item', 'Remera|1|200'];
  const priced = (changes: object) => ({ items: [{ ...items[0], ...changes }] });

  it.each<[string, VoucherShortcut, readonly string[], object | undefined, RegExp]>([
    ['--monto con --item', 'fc', ['-m', '200', ...item], undefined, /`--monto` o `--item`/],
    ['"montoTotal" con "items"', 'fc', [], { items, montoTotal: 200 }, /"montoTotal" o "items"/],
    ['--item con dos alícuotas', 'fa', [...item, ...RATE], undefined, /una sola alícuota/],
    ['"items" con "alicuotas"', 'fb', [], { alicuotas: rates, items }, /una sola alícuota/],
    ['--item con una TASA:MONTO', 'fa', [...item, '--alicuota', '21:200'], undefined, /una sola alícuota/],
    ['"items" con --alicuota TASA:MONTO', 'fa', RATE, { items }, /una sola alícuota/],
    ['--item con --exento', 'fb', [...item, '--exento', '10'], undefined, /exento/],
    ['"items" con "importeNoGravado"', 'fa', [], { importeNoGravado: 10, items }, /no gravado/],
    ['un precio negativo', 'fc', ['--item', 'Descuento|1|-10', ...item], undefined, /negativo/],
    ['un precio con más de dos decimales', 'fc', [], priced({ precioUnitario: 10.123 }), /2 decimales/],
    ['una cantidad en cero', 'fc', [], priced({ cantidad: 0 }), /cantidad del ítem "Remera"/],
    ['una cantidad con siete decimales', 'fc', [], priced({ cantidad: 0.1234567 }), /6 decimales/],
    ['sin descripción', 'fc', [], priced({ descripcion: '  ' }), /descripción/],
    ['una descripción de 201', 'fc', [], priced({ descripcion: 'x'.repeat(201) }), /200 caracteres/],
    ['un código de unidad de la E', 'fc', ['--item', 'Azúcar|1|200|1'], undefined, /unidad/],
    ['ítems que suman 0', 'fc', ['--item', 'Muestra|1|0'], undefined, /suman 0/],
    ['más de 13 enteros', 'fc', ['--item', 'Obra|1000000|10000000'], undefined, /13 enteros/],
    ['una clave que no existe', 'fc', [], priced({ precio: 1 }), /precio/],
  ])('%s', async (_name, shortcut, args, json, message) => {
    const run = await runBilling(
      [
        ...(shortcut === 'fa' ? TO_COMPANY : CONSUMER),
        ...args,
        ...(json ? ['--cargar', writeInput(json)] : []),
        '--emitir',
        '--json',
      ],
      { json: true, shortcut },
    );

    expect(errorOf(run)).toMatch(message);
    expect(errorOf(run)).toContain('"codigo": "INPUT_VALIDATION_ERROR"');
    expect(run.events.at(-1)).toBe('fin: exit 1');
    expect(askedArca(run)).toEqual([]);
  });

  it('en un lote, si uno está mal no se emite ninguno', async () => {
    const good = { concepto: 'servicios', ivaReceptor: 'consumidor-final', tipoDocumento: 'consumidor-final' };
    const run = await runBilling(
      [
        '--cargar',
        writeInput([
          { ...good, items },
          { ...good, items, montoTotal: 200 },
        ]),
        '--emitir',
      ],
      { json: true },
    );

    expect(errorOf(run)).toMatch(/"montoTotal" o "items"/);
    expect(askedArca(run)).toEqual([]);
  });
});

describe('flags sobre el archivo', () => {
  const load = (json: object) => ['--cargar', writeInput(json), ...CONSUMER, '--emitir', '--exportar-pdf'];

  it('`--item` reemplaza al "montoTotal" y a los "items" del archivo', async () => {
    const run = await runBilling(['--item', 'Clase|1|500', ...load({ montoTotal: 9000 })], { json: true });
    const again = await runBilling(['--item', 'Clase|1|500', ...load({ items: ITEMS_JSON })], { json: true });

    expect([run.sent[0]?.ImpTotal, again.sent[0]?.ImpTotal]).toEqual([500, 500]);
    expect(drawn().items).toHaveLength(1);
  });

  it('`--monto` descarta los "items" del archivo: el PDF vuelve a un solo renglón', async () => {
    const run = await runBilling(['-m', '700', ...load({ items: ITEMS_JSON })], { json: true });

    expect(run.sent[0]?.ImpTotal).toBe(700);
    expect(drawn().items).toMatchObject([{ descripcion: 'Según detalle', subtotal: 700 }]);
  });

  it('"items" vacío es no tener ítems', async () => {
    const run = await runBilling(load({ items: [], montoTotal: 700 }), { json: true });

    expect(run.sent[0]?.ImpTotal).toBe(700);
    expect(drawn().items).toHaveLength(1);
  });
});

it('en dólares, el precio va en la moneda del comprobante, sin convertir', async () => {
  const run = await runBilling(
    [...CONSUMER, '--item', 'Soporte|3|33,33', '--moneda', 'USD', '--cm', '1450', '--emitir', '--exportar-pdf'],
    { json: true },
  );

  expect(run.sent[0]).toMatchObject({ ImpTotal: 99.99, MonCotiz: 1450, MonId: 'DOL' });
  expect(drawn().items).toMatchObject([{ cantidad: 3, precioUnitario: 33.33, subtotal: 99.99 }]);
});

it('en un lote, cada comprobante lleva los suyos', async () => {
  const sale = { concepto: 'servicios', ivaReceptor: 'consumidor-final', tipoDocumento: 'consumidor-final' };
  const run = await runBilling(
    [
      '--cargar',
      writeInput([
        { ...sale, items: ITEMS_JSON },
        { ...sale, montoTotal: 200 },
      ]),
      '--emitir',
      '--pdf',
    ],
    { json: true },
  );

  expect(run.sent.map(({ ImpTotal }) => ImpTotal)).toEqual([1_000_000, 200]);
  expect(vi.mocked(pdfRenderer.render).mock.calls.map(([{ items }]) => items.length)).toEqual([2, 1]);
});

it('la vista previa muestra los ítems con su importe', async () => {
  const screen = stripAnsi((await runBilling([...CONSUMER, ...ITEMS])).stdout);

  expect(screen).toMatch(/2 x Remera +\$ 30\.000/);
  expect(screen).toMatch(/1 x ENV-1 - Envío/);
  expect(screen).toMatch(/Importe total +\$ 1\.000\.000/);
});

it('con ítems, `--descripcion` no se usa y lo avisa, como en la E', async () => {
  const run = await runBilling([...CONSUMER, ...ITEMS, '--descripcion', 'Ropa', '--emitir', '--pdf'], { json: true });

  expect(JSON.parse(run.stdout)).toMatchObject({
    avisos: [expect.stringMatching(/`--descripcion` se usa solo cuando no hay `--item`/)],
  });
  expect(drawn().items.map(({ descripcion }) => descripcion)).toEqual(['Remera', 'ENV-1 - Envío a domicilio']);
  expect((await savedVoucher())?.descripcion).toBeUndefined();
});

it('sin PDF, el aviso de esa descripción sale una sola vez', async () => {
  const avisos = async (...args: readonly string[]) => {
    const run = await runBilling([...CONSUMER, ...ITEMS, ...args, '--emitir', '--sin-pdf'], { json: true });

    return (JSON.parse(run.stdout) as { readonly avisos: readonly string[] }).avisos;
  };

  expect(await avisos('--descripcion', 'Ropa')).toEqual([expect.stringContaining('`--item`')]);
  expect(await avisos('--cargar', writeInput({ descripcion: 'Ropa' }))).toEqual([expect.stringContaining('`--item`')]);
  // Otro dato del PDF sí avisa que no se generó ninguno.
  expect(await avisos('--condicion-venta', 'contado')).toEqual([expect.stringContaining('PDF')]);
});

it('la unidad "unidad" dice lo mismo que sin unidad; una común concuerda y otra va como se escribió', async () => {
  const items = ['Remera|2|100|unidad', 'Gorra|1|100|Unidad', 'Cable|2|100|metro', 'Clase|2|100|sesión'];

  await runBilling([...CONSUMER, ...items.flatMap((item) => ['--item', item]), '--emitir', '--pdf'], { json: true });

  expect(drawn().items.map(({ unidadMedida }) => unidadMedida)).toEqual(['unidades', 'unidad', 'metros', 'sesión']);
});

it('confirmado por consulta después de un corte: el PDF y lo guardado llevan los ítems', async () => {
  const run = await runBilling([...CONSUMER, ...ITEMS, '--emitir', '--pdf'], {
    arca: ['incierta'],
    json: true,
    looks: ['propio'],
  });

  expect(run.events.at(-1), run.stderr).toBe('fin: exit 0');
  expect(run.sent).toHaveLength(1);
  expect(drawn().items.map(({ descripcion }) => descripcion)).toEqual(['Remera', 'ENV-1 - Envío a domicilio']);
  expect((await savedVoucher())?.items).toMatchObject([{ descripcion: 'Remera' }, { codigo: 'ENV-1' }]);
});
