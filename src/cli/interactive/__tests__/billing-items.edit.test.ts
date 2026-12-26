import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NoteState } from '../../../modules/interactive/note-input';
import {
  BACK,
  runWizard,
  type WizardConfirmContext,
  type WizardConfirmResult,
} from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { billingRecordItems } from '../../../modules/vouchers/voucher-record-items';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { invoiceAmountRetry, invoiceSteps, invoiceTotalFinalize } from '../invoice.flow';
import { noteSteps } from '../note.flow';
import { type RepeatState, repeatSteps } from '../repeat.flow';
import { amountCurrencyRetry } from '../steps/amount';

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
 * Ítems y "No, editar datos": lo que queda al pasar de ítems a monto y al revés desde la vista previa, sin restos del
 * otro camino. Con el `finalize` del flujo; la vista previa se reemplaza por lo que pide editar.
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

const terminal = useTerminalCapture();

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const TODAY = new Date('2026-11-18T15:00:00Z');
const PESOS = { advanced: { currencyCode: 'ARS', sameCurrency: false } } as const;
const ITEM = { description: 'Remera', quantity: 2, unitPrice: 150 };

/** Una B a consumidor final de $ 300 al 21%, con sus ítems guardados. */
const B_INVOICE = issuedInvoice(14, {
  ivaAliquots: [{ amount: 52.07, base: 247.93, id: 5 }],
  ivaAmount: 52.07,
  netAmount: 247.93,
  total: 300,
});

function session(invoices: IssuedVoucher[] = []) {
  return createLocalFirstSession('testing', arcaHistory(invoices));
}

function withSavedItems(voucher: IssuedVoucher, tipo: number) {
  const stored = storedInvoice(voucher, { puntoVenta: 3, tipo });

  localData.store = () => memoryVoucherRecordStore([{ ...stored, items: billingRecordItems([ITEM]) }]);
}

/** Lo que mostró cada "¿Qué datos cambiamos?" como valor del monto. */
let amountRows: Array<string | undefined> = [];

/** La vista previa que pide editar cada uno de `edits`, en orden, y después deja seguir. */
function previews(...edits: string[]) {
  return async (_state: unknown, context: WizardConfirmContext): Promise<WizardConfirmResult> => {
    const edit = edits.shift();

    amountRows.push(context.editable?.find(({ id }) => id === 'monto')?.value);

    return edit === undefined ? undefined : { edit: [edit] };
  };
}

async function invoice(steps: Steps, ...edits: string[]) {
  script = createScript(steps);

  const current = session();
  const retry = invoiceAmountRetry();

  return runWizard(invoiceSteps(current, retry), { ...PESOS, receipt: false }, undefined, {
    confirm: previews(...edits),
    finalize: invoiceTotalFinalize(current, retry),
  });
}

async function repeat(steps: Steps, original: IssuedVoucher, ...edits: string[]) {
  script = createScript(steps);

  const current = session([original]);
  const retry = invoiceAmountRetry<RepeatState>();

  return runWizard<RepeatState>(repeatSteps(current, 3, TODAY, retry), PESOS, undefined, {
    confirm: previews(...edits),
    finalize: invoiceTotalFinalize(current, retry),
  });
}

/** La salida con Tab que ofreció cada pregunta del monto. */
const amountTabs = () =>
  script.askTextStep.mock.calls
    .filter(([message]) => /^Monto (total|de la nota)/.test(message))
    .map(([, options]) => options?.tab !== undefined);

const SEVERAL: Steps = [
  [/Agregamos/, ['Alícuota de IVA']],
  [/Alícuota de IVA/, 'Varias alícuotas'],
  [/Alícuota 1/, '21%'],
  [/Monto con IVA al 21%/, '200'],
  [/Alícuota 2/, '10,5%'],
  [/Monto con IVA al 10,5%/, '100'],
  [/Van/, 'No, seguir'],
];
const EXEMPT: Steps = [
  [/Agregamos/, ['Importe exento']],
  [/exenta/, '100'],
  [/no gravada/, ''],
];
const NONE: Steps = [[/Agregamos/, []]];

const INVOICE_B: Steps = [
  [/comprobante/, 'Factura B'],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Productos'],
];
const REPEAT_B: Steps = [
  [/comprobante querés repetir/, 'Factura B'],
  [/Cuál repetimos/, '00003-00000014'],
];
const DAY: readonly [RegExp, ScriptedAnswer] = [/Período del servicio/, 'Un solo día'];
const LOAD_ITEM: Steps = [
  [/Descripción del ítem 1:/, 'Remera'],
  [/Cantidad/, '2'],
  [/^Unidad:/, ''],
  [/Precio unitario/, '150'],
  [/Descripción del ítem 2/, ''],
  [/Importe total de/, 'Confirmar'],
];
const TO_AMOUNT: Steps = [
  [/Ítems de la/, editing({})],
  [/Importe total de/, 'Escribir el monto, sin ítems'],
];

beforeEach(() => {
  amountRows = [];
  localData.store = () => memoryVoucherRecordStore();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('factura: editar desde la vista previa', () => {
  it('de ítems a monto, sin ítems', async () => {
    const state = await invoice(
      [...INVOICE_B, [/Monto total/, TAB], ...LOAD_ITEM, ...NONE, ...TO_AMOUNT, [/Monto total/, '500']],
      'monto',
    );

    expect(state).toMatchObject({ totalAmount: 500 });
    expect(state?.items).toBeUndefined();
  });

  it('de monto a ítems', async () => {
    const state = await invoice(
      [...INVOICE_B, [/Monto total/, '500'], ...NONE, [/Monto total/, TAB], ...LOAD_ITEM],
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
  });

  it('Esc descarta lo que se estaba editando', async () => {
    const state = await invoice(
      [...INVOICE_B, [/Monto total/, TAB], ...LOAD_ITEM, ...NONE, [/Ítems de la/, BACK]],
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
  });

  it('con varias alícuotas elegidas, editar el monto no ofrece cargar ítems', async () => {
    const state = await invoice([...INVOICE_B, [/Monto total/, '300'], ...SEVERAL, [/Monto total/, '300']], 'monto');

    expect(state?.items).toBeUndefined();
    expect(amountTabs()).toEqual([true, false]);
  });
});

describe('cambiar la moneda en los opcionales con ítems cargados', () => {
  it('vuelve a los ítems para revisar los precios en la moneda nueva, sin perderlos', async () => {
    const state = await invoice([
      ...INVOICE_B,
      [/Monto total/, TAB],
      ...LOAD_ITEM,
      [/Agregamos/, ['Moneda extranjera']],
      [/^Moneda del comprobante/, '(USD)'],
      [/^¿Cómo te pagan/, 'En dólares'],
      [/Ítems de la factura B \(1\)/, editing({})],
      [/Importe total de la factura B: 300 USD/, 'Confirmar'],
    ]);

    expect(state).toMatchObject({ advanced: { currencyCode: 'USD' }, items: [ITEM], totalAmount: 300 });
    expect(terminal.text()).toContain('Cambiaste la moneda a USD: revisá los precios de los ítems en USD.');
  });
});

describe('Repetir: editar desde la vista previa', () => {
  it('de ítems a monto, sin ítems', async () => {
    withSavedItems(B_INVOICE, 6);

    const state = await repeat(
      [
        ...REPEAT_B,
        [/Mismo monto/, 'Sí'],
        DAY,
        ...NONE,
        [/Mismo monto/, 'No, cambiar los ítems'],
        ...TO_AMOUNT,
        [/Monto total/, '500'],
      ],
      B_INVOICE,
      'monto',
    );

    expect(state).toMatchObject({ totalAmount: 500 });
    expect(state?.items).toBeUndefined();
  });

  it('"Mismo monto" después de varias alícuotas: vuelven los ítems, con la alícuota del original', async () => {
    withSavedItems(B_INVOICE, 6);

    const state = await repeat(
      [
        ...REPEAT_B,
        [/Mismo monto/, 'No, cambiar los ítems'],
        ...TO_AMOUNT,
        [/Monto total/, '300'],
        DAY,
        ...SEVERAL,
        [/Mismo monto/, 'Sí'],
      ],
      B_INVOICE,
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
    expect(state?.advanced.ivaRateAmounts).toBeUndefined();
    expect(state?.advanced.ivaRate).toBe('21');
  });

  it('la fila del monto junta lo del original y los ítems en un solo dato', async () => {
    withSavedItems(B_INVOICE, 6);

    await repeat([...REPEAT_B, [/Mismo monto/, 'Sí'], DAY, ...NONE], B_INVOICE);

    expect(amountRows).toEqual(['$ 300 (el del original), 1 ítem']);
  });

  it('con un exento cargado en los opcionales, editar el monto no ofrece cargar ítems', async () => {
    const state = await repeat(
      [
        ...REPEAT_B,
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, '1000'],
        DAY,
        ...EXEMPT,
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, '1000'],
      ],
      B_INVOICE,
      'monto',
    );

    expect(state?.advanced.exemptAmount).toBe(100);
    expect(amountTabs()).toEqual([true, false]);
  });

  it('el exento del original no cuenta: con otro monto se ofrece Tab, también al editar', async () => {
    const original = issuedInvoice(14, {
      exemptAmount: 50,
      ivaAliquots: [{ amount: 43.39, base: 206.61, id: 5 }],
      ivaAmount: 43.39,
      netAmount: 206.61,
      total: 300,
    });

    await repeat(
      [
        ...REPEAT_B,
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, '1000'],
        DAY,
        [/Agregamos/, []],
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, '1000'],
      ],
      original,
      'monto',
    );

    expect(amountTabs()).toEqual([true, true]);
  });

  it('de monto a ítems, y Esc descarta lo editado', async () => {
    const state = await repeat(
      [
        ...REPEAT_B,
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, '500'],
        DAY,
        ...NONE,
        [/Mismo monto/, 'No, ingresar otro monto'],
        [/Monto total/, TAB],
        ...LOAD_ITEM,
        [/Mismo monto/, BACK],
      ],
      B_INVOICE,
      'monto',
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
  });
});

describe('nota por un período: editar desde la vista previa', () => {
  const PERIOD: Steps = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura B'],
    [/A qué la asociamos/, 'A un período'],
    [/Período desde/, '1/11'],
    [/Período hasta/, '15/11'],
    [/A quién va la nota/, 'Consumidor final'],
    [/concepto ajusta/, 'Productos'],
  ];
  const RATE: readonly [RegExp, ScriptedAnswer] = [/Alícuota de IVA/, '21%'];

  async function note(kind: 'credito' | 'debito', steps: Steps, ...edits: string[]) {
    script = createScript([...PERIOD, ...steps]);

    const retry = amountCurrencyRetry<NoteState>((current) => current.advanced?.currencyCode);

    return runWizard(noteSteps(session(), 3, kind, retry), { kind }, undefined, {
      confirm: previews(...edits),
      // Como el flujo: lo respondido al final decide si se ofrece Tab al editar.
      finalize: retry.finalize(() => undefined),
    });
  }

  it.each(['credito', 'debito'] as const)('nota de %s: de monto a ítems y de vuelta', async (kind) => {
    const state = await note(
      kind,
      [[/Monto de la nota/, '500'], RATE, ...NONE, [/Monto de la nota/, TAB], ...LOAD_ITEM],
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
  });

  it('de ítems a monto, sin ítems', async () => {
    const state = await note(
      'debito',
      [[/Monto de la nota/, TAB], ...LOAD_ITEM, RATE, ...NONE, ...TO_AMOUNT, [/Monto de la nota/, '500']],
      'monto',
    );

    expect(state).toMatchObject({ totalAmount: 500 });
    expect(state?.items).toBeUndefined();
  });

  it('Esc descarta lo que se estaba editando', async () => {
    const state = await note(
      'debito',
      [[/Monto de la nota/, TAB], ...LOAD_ITEM, RATE, ...NONE, [/Ítems de la/, BACK]],
      'monto',
    );

    expect(state).toMatchObject({ items: [ITEM], totalAmount: 300 });
  });

  it('con varias alícuotas, editar el monto no ofrece cargar ítems', async () => {
    // Sin la pregunta de los opcionales, que abre la lista de la factura: en la nota la alícuota tiene su paso.
    const state = await note(
      'debito',
      [[/Monto de la nota/, '300'], ...SEVERAL.slice(1), ...NONE, [/Monto de la nota/, '300']],
      'monto',
    );

    expect(state?.items).toBeUndefined();
    expect(amountTabs()).toEqual([true, false]);
  });
});
