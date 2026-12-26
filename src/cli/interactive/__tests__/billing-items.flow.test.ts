import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildInvoiceInput } from '../../../modules/interactive/invoice-input';
import { buildNoteInput } from '../../../modules/interactive/note-input';
import { BACK, runWizard } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { billingRecordItems } from '../../../modules/vouchers/voucher-record-items';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { invoiceSteps } from '../invoice.flow';
import { noteInputEnv, noteSteps } from '../note.flow';
import { type RepeatState, repeatSteps } from '../repeat.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedInvoice,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, editing, type ScriptedAnswer, TAB } from './script';

/*
 * Ítems con cantidad y precio en A, B, C, FCE, recibos y notas desde el asistente: Tab en la pregunta del monto, el
 * editor de la E y el total que sale de la suma. Sin Tab, los mismos pasos de siempre.
 */

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

useTerminalCapture();

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const TODAY = new Date('2026-11-18T15:00:00Z');
const PESOS = { advanced: { currencyCode: 'ARS', sameCurrency: false } } as const;
const ITEMS = [
  { description: 'Remera', quantity: 2, unitPrice: 150 },
  { code: 'ENV-1', description: 'Envío', quantity: 1, unit: 'servicio', unitPrice: 100 },
];
const ITEM_STEPS: Steps = [
  [/Descripción del ítem 1:/, 'Remera'],
  [/Cantidad/, '2'],
  [/^Unidad:/, ''],
  [/Precio unitario/, '150'],
  [/Descripción del ítem 2/, ''],
];
const CONFIRM: readonly [RegExp, ScriptedAnswer] = [/Importe total de/, 'Confirmar'];

const session = (invoices: IssuedVoucher[] = []) =>
  createLocalFirstSession('testing', arcaHistory(invoices), {
    config: { cbu: '0110599520000012345678', consultarPadron: false },
  });

/** La factura C número 14, guardada en esta computadora con sus ítems. */
function withSavedItems(voucher: IssuedVoucher, scope = { puntoVenta: 3, tipo: 11 }) {
  const stored = storedInvoice(voucher, scope);

  localData.store = () => memoryVoucherRecordStore([{ ...stored, items: billingRecordItems(ITEMS.slice(0, 1)) }]);
}

const SAVED = issuedInvoice(14, { total: 300 });

async function invoiceState(steps: Steps, receipt = false) {
  script = createScript(steps);

  const current = session();
  const state = await runWizard(invoiceSteps(current), { ...PESOS, receipt });

  return { input: state && buildInvoiceInput(state, current.runtime), state };
}

async function repeatState(steps: Steps, invoice = SAVED) {
  script = createScript(steps);

  const current = session([invoice]);
  const state = await runWizard<RepeatState>(repeatSteps(current, 3, TODAY), PESOS);

  return state && buildInvoiceInput(state, current.runtime);
}

const START: Steps = [
  [/comprobante/, 'Factura C'],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Productos'],
];

beforeEach(() => {
  localData.store = () => memoryVoucherRecordStore();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('cargar ítems desde la pregunta del monto', () => {
  it('el total es la suma y la entrada lleva los ítems', async () => {
    const { input } = await invoiceState([...START, [/Monto total/, TAB], ...ITEM_STEPS, CONFIRM, [/Agregamos/, []]]);

    expect(input).toMatchObject({ items: [ITEMS[0]], totalAmount: 300 });
  });

  it.each([
    ['Factura de crédito electrónica C', false],
    ['Recibo C', true],
  ])('%s también', async (kind, receipt) => {
    const { input } = await invoiceState(
      [
        [/comprobante|recibo/, kind],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás/, 'Productos'],
        [/Monto total/, TAB],
        [/Descripción del ítem 1:/, 'Máquina'],
        [/Cantidad/, '2'],
        [/^Unidad:/, ''],
        [/Precio unitario/, '5000000'],
        [/Descripción del ítem 2/, ''],
        CONFIRM,
        [/Agregamos/, []],
      ],
      receipt,
    );

    expect(input?.totalAmount).toBe(10_000_000);
    expect(input?.items).toHaveLength(1);
  });

  it('Esc en el primer ítem vuelve a escribir el monto, sin restos', async () => {
    const { input } = await invoiceState([
      ...START,
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, BACK],
      [/Monto total/, '500'],
      [/Agregamos/, []],
    ]);

    expect(input?.totalAmount).toBe(500);
    expect(input?.items).toBeUndefined();
  });

  it('"Escribir el monto, sin ítems" descarta los ítems', async () => {
    const { input } = await invoiceState([
      ...START,
      [/Monto total/, TAB],
      ...ITEM_STEPS,
      [/Importe total de/, 'Escribir el monto, sin ítems'],
      [/Monto total/, '500'],
      [/Agregamos/, []],
    ]);

    expect(input?.totalAmount).toBe(500);
    expect(input?.items).toBeUndefined();
  });

  it('al borrar el último ítem, el aviso manda a escribir el monto', async () => {
    await invoiceState([
      ...START,
      [/Monto total/, TAB],
      ...ITEM_STEPS,
      [/Importe total de/, 'Modificar los ítems'],
      [/Ítems de la factura C \(1\)/, editing({})],
      CONFIRM,
      [/Agregamos/, []],
    ]);

    const [, , options] = script.editRowsStep.mock.calls.at(-1)!;

    expect(options.minRowsNotice).toContain('"Escribir el monto, sin ítems"');
    expect(options.minRowsNotice).not.toContain('ARCA');
  });

  it('las reglas de los ítems se avisan al escribir', async () => {
    const { input } = await invoiceState([
      ...START,
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, { answer: 'Remera', rejected: [['a|b', /no puede llevar "\|"/]] }],
      [/Cantidad/, { answer: '2', rejected: [['0', /cantidad/i]] }],
      [/^Unidad:/, ''],
      [/Precio unitario/, { answer: '150', rejected: [['-1', /no puede ser negativo/]] }],
      [/Descripción del ítem 2/, ''],
      CONFIRM,
      [/Agregamos/, []],
    ]);

    expect(input?.totalAmount).toBe(300);
  });

  it('en la A el precio se pide con IVA', async () => {
    const { input } = await invoiceState([
      [/comprobante/, 'Factura A'],
      [/A quién/, 'Con CUIT'],
      [/CUIT del receptor/, '30-70996581-2'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, 'Remera'],
      [/Cantidad/, '2'],
      [/^Unidad:/, ''],
      [/Precio unitario con IVA/, '150'],
      [/Descripción del ítem 2/, ''],
      CONFIRM,
      // Con ítems: una sola alícuota y sin exento ni no gravado.
      [/Agregamos/, ['Alícuota de IVA']],
      [/Alícuota de IVA/, '10,5%'],
    ]);
    const [, choices] = script.chooseManyStep.mock.calls.at(-1)!;
    const [, rates] = script.chooseStep.mock.calls.at(-1)!;

    expect(choices.map(({ name }) => name).join()).not.toContain('exento');
    expect(JSON.stringify(rates)).not.toContain('Varias alícuotas');
    expect(input).toMatchObject({ ivaRate: '10.5', totalAmount: 300 });
  });
});

describe('la unidad de un ítem', () => {
  /** Las preguntas de un ítem de 2 a $ 150, con lo que se responde en la unidad y el precio que se espera. */
  const oneItem = (unit: string, price: RegExp): Steps => [
    [/Monto total/, TAB],
    [/Descripción del ítem 1:/, 'Remera'],
    [/Cantidad/, '2'],
    [/^Unidad:/, unit],
    [price, '150'],
    [/Descripción del ítem 2/, ''],
  ];
  const DONE: Steps = [CONFIRM, [/Agregamos/, []]];

  it.each([
    ['', /^Precio unitario:$/, undefined],
    ['kg', /^Precio por kg:$/, 'kg'],
    ['kilos', /^Precio por kg:$/, 'kg'],
    ['horas', /^Precio por hora:$/, 'hora'],
    ['sesión', /^Precio por sesión:$/, 'sesión'],
  ])('con «%s» el precio se pide %s', async (typed, price, unit) => {
    const { input } = await invoiceState([...START, ...oneItem(typed, price), ...DONE]);

    expect(input?.items?.[0]?.unit).toBe(unit);
    expect(input?.totalAmount).toBe(300);
  });

  it('Esc en la unidad vuelve a la cantidad y Esc en el precio, a la unidad con lo elegido', async () => {
    const { input } = await invoiceState([
      ...START,
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, 'Remera'],
      [/Cantidad/, '2'],
      [/^Unidad:/, BACK],
      [/Cantidad/, '3'],
      [/^Unidad:/, 'kg'],
      [/^Precio por kg:$/, BACK],
      [/^Unidad:/, ''],
      [/^Precio por kg:$/, '150'],
      [/Descripción del ítem 2/, ''],
      ...DONE,
    ]);

    expect(input?.items).toMatchObject([{ quantity: 3, unit: 'kg' }]);
  });

  it('al modificar un ítem, Enter deja la unidad que tenía', async () => {
    const { input } = await invoiceState([
      ...START,
      ...oneItem('litro', /^Precio por litro:$/),
      [/Importe total de/, 'Modificar los ítems'],
      [/Ítems de la factura C \(1\)/, editing({ edit: ['Remera'] })],
      [/Descripción del ítem 1:/, 'Remera'],
      [/Cantidad/, '1'],
      [/^Unidad:/, ''],
      [/^Precio por litro:$/, '150'],
      ...DONE,
    ]);

    expect(input?.items).toMatchObject([{ quantity: 1, unit: 'litro' }]);
  });
});

describe('Repetir un comprobante con ítems guardados', () => {
  const REPEAT: Steps = [
    [/comprobante querés repetir/, 'Factura C'],
    [/Cuál repetimos/, '00003-00000014'],
  ];
  const REST: Steps = [
    [/Período del servicio/, 'Un solo día'],
    [/Agregamos/, []],
  ];

  it('con el mismo monto, copia los ítems', async () => {
    withSavedItems(SAVED);

    const input = await repeatState([...REPEAT, [/Mismo monto/, 'Sí'], ...REST]);

    expect(input).toMatchObject({ items: [ITEMS[0]], totalAmount: 300 });
  });

  it('para cambiarlos arranca en el editor con los copiados', async () => {
    withSavedItems(SAVED);

    const input = await repeatState([
      ...REPEAT,
      [/Mismo monto/, 'No, cambiar los ítems'],
      [/Ítems de la factura C \(1\)/, editing({})],
      CONFIRM,
      ...REST,
    ]);

    expect(input).toMatchObject({ items: [ITEMS[0]], totalAmount: 300 });
  });

  it('sin ítems guardados, sigue con el monto', async () => {
    const input = await repeatState([
      ...REPEAT,
      [/Mismo monto/, 'No, ingresar otro monto'],
      [/Monto total/, '50'],
      ...REST,
    ]);

    expect(input?.items).toBeUndefined();
    expect(input?.totalAmount).toBe(50);
  });

  it('si los guardados no suman el total, no se copian', async () => {
    const invoice = issuedInvoice(14, { total: 999 });

    withSavedItems(invoice);

    const input = await repeatState([...REPEAT, [/Mismo monto/, 'Sí'], ...REST], invoice);

    expect(input?.items).toBeUndefined();
    expect(input?.totalAmount).toBe(999);
  });
});

describe('nota sobre un comprobante con ítems guardados', () => {
  const NOTE: Steps = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura C'],
    [/A qué la asociamos/, 'A una factura'],
    [/Sobre qué factura C/, '00003-00000014'],
  ];
  const REST: Steps = [[/Agregamos/, []]];

  async function note(steps: Steps, kind: 'credito' | 'debito') {
    withSavedItems(SAVED);
    script = createScript(steps);

    const current = session([SAVED]);
    const state = await runWizard(noteSteps(current, 3, kind), { kind });

    return state && buildNoteInput(state, noteInputEnv(current, 3));
  }

  it('la de crédito por el total los copia', async () => {
    const input = await note([...NOTE, [/Total o parcial/, 'Anular el total'], ...REST], 'credito');

    expect(input).toMatchObject({ items: [ITEMS[0]], totalAmount: 300 });
  });

  it('una parcial arranca en el editor y no puede pasar el total', async () => {
    const input = await note(
      [
        ...NOTE,
        [/Total o parcial/, 'Parcial'],
        [/Ítems de la nota de crédito C \(1\)/, editing({ edit: ['Remera'] })],
        [/Descripción del ítem 1/, 'Remera'],
        [/Cantidad/, '1'],
        [/^Unidad:/, ''],
        [/Importe/, '150'],
        CONFIRM,
        ...REST,
      ],
      'credito',
    );

    expect(input).toMatchObject({ items: [{ ...ITEMS[0], quantity: 1 }], totalAmount: 150 });

    const [, scopes] = script.chooseStep.mock.calls.find(([message]) => message === '¿Total o parcial?')!;

    expect(JSON.stringify(scopes)).toContain('Parcial (cambiar los ítems)');
  });
});
