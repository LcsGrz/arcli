import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LOCAL_RECORDS_BUSY_TEXT } from '../../local-records';
import { noteSteps, runNoteFlow } from '../note.flow';

import { resetSpinners, spinnerTexts } from './fake-ora';
import {
  ANY_LEGEND,
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedEmittedInvoice,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript } from './script';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas; decisión 11; criterio 4 del brief): en producción, el
 * asociado de una nota A, B, C o FCE sale de lo guardado y la vista previa lo verifica en ARCA con una consulta. Si
 * coincide, sigue sin aviso. Si difiere en algo que la nota usa, vale ARCA: la vista previa sale con lo de ARCA, lo
 * guarda y avisa. Si ARCA no responde, sigue con lo guardado y avisa. Sin leyenda de orígenes en la lista.
 */

let script = createScript([]);

vi.mock('../export.flow', () => ({ runExportFlow: vi.fn(async () => undefined) }));
vi.mock('../export-repeat.flow', () => ({ runExportRepeatFlow: vi.fn(async () => undefined) }));
vi.mock('../export-note.flow', () => ({ runExportNoteFlow: vi.fn(async () => undefined) }));
vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public setValue() {}
  },
}));
// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});
vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

const terminal = useTerminalCapture();

/** La factura B 14 del punto de venta 3, a consumidor final, con IVA 21 %, como la tiene ARCA. */
const ARCA_INVOICE: IssuedVoucher = issuedInvoice(14, {
  date: '20261110',
  ivaAliquots: [{ amount: 21, base: 100, id: 5 }],
  ivaAmount: 21,
  netAmount: 100,
  receiverIvaConditionCode: 5,
  total: 121,
});
const SCOPE = { puntoVenta: 3, tipo: 6 };

/** Una ND B en pesos sobre la factura B 14, hasta la vista previa, sin emitir. */
const DEBIT_NOTE = [
  [/Sobre qué comprobante/, 'Facturas'],
  [/Qué factura\?/, 'Factura B'],
  [/A qué la asociamos/, 'A una factura'],
  [/Sobre qué factura B/, '00003-00000014'],
  [/Monto de la nota de débito/, '25.000'],
  [/Agregamos/, []],
  [/Emitimos/, 'No, dejar sin emitir'],
] as const;

/** Una consulta del asociado a ARCA: el número y si fue después de escribir el monto (en la vista previa). */
interface Asked {
  readonly inPreview: boolean;
  readonly number: number;
}

/**
 * ARCA de A/B/C con la factura B 14 (`arca`) y la 13. `previewAnswer`, si está, contesta en lugar de ARCA lo que se
 * pide después del monto: así se ve qué consulta es la de la vista previa.
 */
function notesArca(arca: IssuedVoucher, previewAnswer?: () => Promise<IssuedVoucher | undefined>) {
  const gateway = arcaHistory([issuedInvoice(13), arca]);
  const asked: Asked[] = [];
  const answer = gateway.getVoucher.getMockImplementation();

  gateway.getVoucher.mockImplementation(async (number) => {
    const inPreview = script.asked.some((message) => /Monto de la nota/.test(message));

    asked.push({ inPreview, number });

    return inPreview && previewAnswer ? previewAnswer() : answer?.(number);
  });

  return { asked, gateway };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('nota A, B o C sobre un asociado guardado (LIBRO-1 PR 3b, decisión 11)', () => {
  it('la vista previa lo verifica en ARCA con una consulta y, si coincide, sigue sin aviso', async () => {
    const { asked, gateway } = notesArca(ARCA_INVOICE);
    const store = memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(asked.filter(({ number }) => number === 14)).toEqual([{ inPreview: true, number: 14 }]);
    expect(terminal.text()).toContain('arcli ndb -m 25000');
    expect(terminal.text()).not.toContain('no coincide con ARCA');
    expect(terminal.text()).not.toContain('No se pudo verificar');
  });

  it('si ARCA tiene otra fecha, la vista previa sale con la de ARCA, la guarda y avisa', async () => {
    const { gateway } = notesArca(ARCA_INVOICE);
    const store = memoryVoucherRecordStore([storedInvoice({ ...ARCA_INVOICE, date: '20261109' }, SCOPE)]);

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(terminal.text()).toMatch(
      /00003-00000014 guardad[oa] en esta computadora no coincide con ARCA; se usa lo de ARCA/,
    );
    expect(terminal.text()).toContain('--afecha 10/11/2026');
    expect(terminal.text()).not.toContain('09/11/2026');
    expect(store.saved).toContainEqual(expect.objectContaining({ fecha: '2026-11-10', fuente: 'arca', numero: 14 }));
  });

  it('si ARCA no responde al verificar, sigue con lo guardado y lo avisa', async () => {
    const { gateway } = notesArca(ARCA_INVOICE, async () => {
      throw new Error('socket hang up');
    });

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(terminal.text()).toMatch(
      /No se pudo verificar en ARCA .*00003-00000014.*; se usa lo guardado en esta computadora/,
    );
    expect(terminal.text()).toContain('arcli ndb -m 25000');
    expect(terminal.text()).toContain('--afecha 10/11/2026');
  });

  // Revisión de LIBRO-1 PR 3b: lo común en producción es lo guardado al emitir la factura.
  it('guardada al emitir, coincide con ARCA: sin aviso y el mismo comando que desde ARCA', async () => {
    const commandOf = () => /arcli ndb [^\n]*?--testing|arcli ndb [^\n]*?--produccion/.exec(terminal.text())?.[0];

    localData.store = () => memoryVoucherRecordStore();
    script = createScript(DEBIT_NOTE);
    await runNoteFlow(createLocalFirstSession('testing', notesArca(ARCA_INVOICE).gateway), 'debito');

    const fromArca = commandOf()?.replace(' --testing', '');

    terminal.clear();
    localData.store = () => memoryVoucherRecordStore([storedEmittedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript(DEBIT_NOTE);
    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

    expect(terminal.text()).not.toContain('no coincide con ARCA');
    expect(commandOf()?.replace(' --produccion', '')).toBe(fromArca);
    expect(fromArca).toContain('arcli ndb -m 25000');
  });

  it('sin leyenda de orígenes en la lista de Notas, aunque traiga de ARCA y guarde', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

    expect(store.saved).not.toHaveLength(0);
    expect(textsOf(script.chooseStep.mock.calls).join('\n')).not.toMatch(ANY_LEGEND);
    expect(terminal.text()).not.toMatch(ANY_LEGEND);
  });

  it('en testing el asociado sigue saliendo de ARCA, una sola vez, como hoy', async () => {
    const { asked, gateway } = notesArca(ARCA_INVOICE);

    localData.store = () => memoryVoucherRecordStore([storedInvoice({ ...ARCA_INVOICE, date: '20261109' }, SCOPE)]);
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('testing', gateway), 'debito');

    expect(asked.filter(({ number }) => number === 14)).toEqual([{ inPreview: false, number: 14 }]);
    expect(terminal.text()).toContain('--afecha 10/11/2026');
    expect(terminal.text()).not.toContain('no coincide con ARCA');
  });
});

/*
 * Revisión de LIBRO-1 PR 3b (hallazgo 1): si lo guardado no coincide con ARCA, la nota no sigue armada con lo copiado
 * de lo guardado. Se rehace desde el asociado de ARCA: el total que se anula, el receptor y la alícuota deducida.
 */
describe('nota sobre un asociado guardado que no coincide con ARCA: se rehace con lo de ARCA', () => {
  it('NC "Anular el total": guardada por $ 121 y en ARCA por $ 242, sale con -m 242', async () => {
    const arca: IssuedVoucher = {
      ...ARCA_INVOICE,
      ivaAliquots: [{ amount: 42, base: 200, id: 5 }],
      ivaAmount: 42,
      netAmount: 200,
      total: 242,
    };
    const stored = ARCA_INVOICE;

    localData.store = () => memoryVoucherRecordStore([storedInvoice(stored, SCOPE)]);
    script = createScript([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A una factura'],
      [/Sobre qué factura B/, '00003-00000014'],
      [/Total o parcial/, 'Anular el total ($ 121)'],
      [/Agregamos/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(arca).gateway), 'credito');

    expect(terminal.text()).toContain('no coincide con ARCA');
    expect(terminal.text()).toMatch(/arcli ncb -m 242 /);
    expect(terminal.text()).not.toMatch(/-m 121 /);
  });

  it('receptor distinto: sale con el documento de ARCA, pregunta su condición frente al IVA y no da 10183', async () => {
    const arca: IssuedVoucher = { ...ARCA_INVOICE, documentNumber: 20222222223, documentTypeCode: 80 };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A una factura'],
      [/Sobre qué factura B/, '00003-00000014'],
      [/Monto de la nota de débito/, '25.000'],
      [/Agregamos/, []],
      // Lo respondido era de consumidor final: con el receptor de ARCA se vuelve a preguntar.
      [/Condición frente al IVA/, 'Sujeto exento'],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(arca).gateway), 'debito');

    expect(terminal.text()).toContain('no coincide con ARCA');
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*--cuit 20222222223/);
    expect(terminal.text()).not.toContain('--consumidor-final');
    expect(terminal.text()).not.toContain('10183');
  });

  it('alícuota deducida distinta: sale con la de ARCA', async () => {
    const arca: IssuedVoucher = {
      ...ARCA_INVOICE,
      ivaAliquots: [{ amount: 10.5, base: 100, id: 4 }],
      ivaAmount: 10.5,
      total: 110.5,
    };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(arca).gateway), 'debito');

    expect(terminal.text()).toContain('no coincide con ARCA');
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*10[.,]5/);
  });
});

/*
 * Segunda revisión de LIBRO-1 PR 3b: los caminos de la nota rehecha con lo de ARCA. Esc en la pregunta que se rehace,
 * "No, editar datos" después, NC FCE y nota sobre un recibo, un documento que ARCLI no maneja y que sin asociado
 * guardado no cambie nada.
 */
describe('la nota rehecha con lo de ARCA: sus caminos', () => {
  const ARCA_WITH_OTHER_RECEIVER: IssuedVoucher = {
    ...ARCA_INVOICE,
    documentNumber: 20222222223,
    documentTypeCode: 80,
  };
  const OVER_B = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura B'],
    [/A qué la asociamos/, 'A una factura'],
    [/Sobre qué factura B/, '00003-00000014'],
    [/Monto de la nota de débito/, '25.000'],
    [/Agregamos/, []],
  ] as const;

  it('Esc en la pregunta que se rehace: avisa, vuelve a la última pregunta y al seguir la vuelve a preguntar', async () => {
    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      ...OVER_B,
      [/Condición frente al IVA/, BACK],
      // De vuelta en la última pregunta, con lo guardado: al seguir se rehace de nuevo.
      [/Agregamos/, []],
      [/Condición frente al IVA/, 'Sujeto exento'],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_WITH_OTHER_RECEIVER).gateway), 'debito');

    expect(terminal.text()).toContain(
      'Para seguir con la factura B 00003-00000014 como la tiene ARCA, respondé lo que cambió.',
    );
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*--cuit 20222222223/);
    expect(terminal.text()).not.toContain('--consumidor-final');
  });

  it('"No, editar datos" después de rehacer: lo editado y lo de ARCA siguen', async () => {
    const arca: IssuedVoucher = {
      ...ARCA_INVOICE,
      ivaAliquots: [{ amount: 10.5, base: 100, id: 4 }],
      ivaAmount: 10.5,
      total: 110.5,
    };
    const { asked, gateway } = notesArca(arca);

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      ...OVER_B,
      [/Emitimos/, 'No, editar datos'],
      [/Qué datos cambiamos/, ['Monto de la nota de débito']],
      [/Monto de la nota de débito/, '30.000'],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(terminal.text()).toMatch(/arcli ndb -m 30000 .*10[.,]5/);
    // Se verificó una sola vez.
    expect(asked.filter(({ inPreview, number }) => inPreview && number === 14)).toHaveLength(1);
  });

  it('NC FCE: con otra fecha en ARCA, sale con la de ARCA', async () => {
    const fce = issuedInvoice(2, {
      date: '20261110',
      documentNumber: 30709965812,
      documentTypeCode: 80,
      ivaAliquots: [{ amount: 210, base: 1000, id: 5 }],
      ivaAmount: 210,
      netAmount: 1000,
      total: 1210,
    });
    const gateway = arcaHistory([fce]);

    localData.store = () =>
      memoryVoucherRecordStore([storedInvoice({ ...fce, date: '20261109' }, { puntoVenta: 3, tipo: 201 })]);
    script = createScript([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura de crédito electrónica A'],
      [/Sobre qué factura de crédito electrónica A/, '00003-00000002'],
      [/Total o parcial/, 'Parcial'],
      [/Monto de la nota de crédito/, '100'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/comprador rechazó/, 'No'],
      [/Agregamos/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'credito');

    expect(terminal.text()).toMatch(/00003-00000002 guardada en esta computadora no coincide con ARCA/);
    expect(terminal.text()).toContain('--afecha 10/11/2026');
  });

  it('nota sobre un recibo: con otro total en ARCA, "Anular el total" sale con el de ARCA', async () => {
    const receipt = issuedInvoice(4, { netAmount: 3000, total: 3000 });

    localData.store = () =>
      memoryVoucherRecordStore([
        storedInvoice({ ...receipt, netAmount: 2500, total: 2500 }, { puntoVenta: 3, tipo: 15 }),
      ]);
    script = createScript([
      [/Sobre qué comprobante/, 'Recibos'],
      [/Qué recibo\?/, 'Recibo C'],
      [/A qué la asociamos/, 'A un recibo'],
      [/Sobre qué recibo C/, '00003-00000004'],
      [/Total o parcial/, 'Anular el total ($ 2.500)'],
      [/Agregamos/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', arcaHistory([receipt])), 'credito');

    expect(terminal.text()).toMatch(/recibo C 00003-00000004 guardado en esta computadora no coincide con ARCA/);
    expect(terminal.text()).toMatch(/arcli ncc -m 3000 /);
  });

  it('ARCA trae un documento que ARCLI no maneja: lo avisa y vuelve, sin emitir lo guardado', async () => {
    const arca: IssuedVoucher = { ...ARCA_INVOICE, documentNumber: 123, documentTypeCode: 1 };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      ...OVER_B,
      [/Agregamos/, BACK],
      [/Monto de la nota de débito/, BACK],
      [/Sobre qué factura B/, BACK],
      [/A qué la asociamos/, BACK],
      [/Sobre qué comprobante/, BACK],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(arca).gateway), 'debito');

    expect(terminal.text()).toContain('El comprobante tiene un tipo de documento que el asistente no soporta.');
    expect(terminal.text()).not.toContain('arcli ndb');
  });

  it('con "reopen" después de que ARCA no respondió, no vuelve a consultar ARCA (TUI-29)', async () => {
    const { asked, gateway } = notesArca(ARCA_INVOICE, async () => {
      throw new Error('socket hang up');
    });

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      ...OVER_B,
      [/Emitimos/, 'No, editar datos'],
      [/Qué datos cambiamos/, ['Monto de la nota de débito']],
      // Esc en la primera pregunta editada: reabre la lista con la vista previa de antes.
      [/Monto de la nota de débito/, BACK],
      [/Qué datos cambiamos/, BACK],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(asked.filter(({ inPreview, number }) => inPreview && number === 14)).toHaveLength(1);
  });

  it('sin asociado guardado, los reapply de "factura" y "alcance" no cambian nada', () => {
    script = createScript([]);
    const steps = noteSteps(createLocalFirstSession('produccion', arcaHistory([])), 3, 'credito');
    const step = (name: string) => steps.find((candidate) => candidate.name === name)!;
    const state = { invoice: ARCA_INVOICE, invoiceKind: undefined, kind: 'credito' as const };
    const memo = { get: () => undefined, set: () => undefined };
    const invoiceAnswer = { invoice: ARCA_INVOICE, invoicePointOfSale: 3 };
    const partial = { annulsTotal: false, totalAmount: 50 };
    const total = { annulsTotal: true, totalAmount: 121 };

    expect(step('factura').reapply?.(state, invoiceAnswer, memo)).toBe(invoiceAnswer);
    expect(step('alcance').reapply?.(state, partial, memo)).toBe(partial);
    expect(step('alcance').reapply?.(state, total, memo)).toEqual(total);
  });
});

/*
 * Revisión de mutantes de LIBRO-1 PR 3b: lo que la verificación del asociado guardado hace y ningún test fijaba. Cuándo
 * se vuelve a consultar ARCA al editar, el asociado que ARCA ya no tiene, el punto de venta del aviso de Esc, la
 * condición frente al IVA que no se vuelve a preguntar, los avisos de la base y el spinner.
 */
describe('la verificación del asociado guardado: cuándo consulta y qué avisa', () => {
  const OVER_B = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura B'],
    [/A qué la asociamos/, 'A una factura'],
    [/Sobre qué factura B/, '00003-00000014'],
    [/Monto de la nota de débito/, '25.000'],
    [/Agregamos/, []],
  ] as const;
  const EDIT_AMOUNT = [
    [/Emitimos/, 'No, editar datos'],
    [/Qué datos cambiamos/, ['Monto de la nota de débito']],
    [/Monto de la nota de débito/, '30.000'],
    [/Emitimos/, 'No, dejar sin emitir'],
  ] as const;
  const inPreview = (asked: readonly Asked[]) => asked.filter((call) => call.inPreview && call.number === 14);

  it('si coincidió, al editar otro dato la vista previa no vuelve a consultar ARCA', async () => {
    const { asked, gateway } = notesArca(ARCA_INVOICE);

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([...OVER_B, ...EDIT_AMOUNT]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(inPreview(asked)).toHaveLength(1);
    expect(terminal.text()).toContain('arcli ndb -m 30000');
  });

  it('si ARCA no respondió, al editar la próxima vista previa lo intenta de nuevo', async () => {
    let answers = 0;
    const { asked, gateway } = notesArca(ARCA_INVOICE, async () => {
      answers += 1;

      if (answers === 1) {
        throw new Error('socket hang up');
      }

      return ARCA_INVOICE;
    });

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([...OVER_B, ...EDIT_AMOUNT]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(inPreview(asked)).toHaveLength(2);
    expect(terminal.text()).toContain('arcli ndb -m 30000');
  });

  it('si ARCA ya no lo tiene, la vista previa lo dice y no sale nada con lo guardado', async () => {
    const { gateway } = notesArca(ARCA_INVOICE, async () => undefined);

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript([
      ...OVER_B,
      [/Agregamos/, BACK],
      [/Monto de la nota de débito/, BACK],
      [/Sobre qué factura B/, BACK],
      [/A qué la asociamos/, BACK],
      [/Sobre qué comprobante/, BACK],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', gateway), 'debito');

    expect(terminal.text()).toContain('ARCA no tiene la factura B 00003-00000014.');
    expect(terminal.text()).not.toContain('no coincide con ARCA');
    expect(terminal.text()).not.toContain('arcli ndb');
  });

  it('de otro punto de venta: el aviso de Esc en la pregunta que se rehace nombra el suyo', async () => {
    const arca: IssuedVoucher = { ...ARCA_INVOICE, documentNumber: 20222222223, documentTypeCode: 80 };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, { puntoVenta: 5, tipo: 6 })]);
    script = createScript([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A una factura'],
      [/Sobre qué factura B/, 'Ingresar el número a mano'],
      [/Punto de venta/, '5'],
      [/^Número/, '14'],
      [/Monto de la nota de débito/, '25.000'],
      [/Agregamos/, []],
      [/Condición frente al IVA/, BACK],
      [/Agregamos/, []],
      [/Condición frente al IVA/, 'Sujeto exento'],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(arca).gateway), 'debito');

    expect(terminal.text()).toContain('Para seguir con la factura B 00005-00000014 como la tiene ARCA');
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*--apv 5 --ar 14/);
  });

  it('con el mismo receptor (con CUIT) y otra fecha en ARCA, no vuelve a preguntar la condición frente al IVA', async () => {
    const stored: IssuedVoucher = {
      ...ARCA_INVOICE,
      date: '20261109',
      documentNumber: 20222222223,
      documentTypeCode: 80,
      receiverIvaConditionCode: 4,
    };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(stored, SCOPE)]);
    script = createScript([
      ...OVER_B.slice(0, 5),
      // La primera vez se pregunta: ARCA no devuelve la condición del receptor de la factura.
      [/Condición frente al IVA/, 'Sujeto exento'],
      [/Agregamos/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(
      createLocalFirstSession('produccion', notesArca({ ...stored, date: '20261110' }).gateway),
      'debito',
    );

    expect(terminal.text()).toContain('no coincide con ARCA');
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*--ir sujeto-exento .*--afecha 10\/11\/2026/);
  });

  it('guardada a un CUIT y en ARCA a consumidor final: sale a consumidor final, sin preguntar la condición', async () => {
    const stored: IssuedVoucher = {
      ...ARCA_INVOICE,
      documentNumber: 20222222223,
      documentTypeCode: 80,
      receiverIvaConditionCode: 4,
    };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(stored, SCOPE)]);
    script = createScript([
      ...OVER_B.slice(0, 5),
      [/Condición frente al IVA/, 'Sujeto exento'],
      [/Agregamos/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

    expect(terminal.text()).toContain('no coincide con ARCA');
    expect(terminal.text()).toMatch(/arcli ndb -m 25000 .*--consumidor-final/);
  });

  it('lo de ARCA que se guarda con un CAE distinto del guardado: avisa cuál vale', async () => {
    const records = memoryVoucherRecordStore([storedInvoice({ ...ARCA_INVOICE, cae: '76000000009999' }, SCOPE)]);

    localData.store = () => ({
      ...records,
      save: async (record: VoucherRecord) => {
        await records.save(record);

        return { kind: 'replaced', previousCae: '76000000009999' };
      },
    });
    script = createScript([...OVER_B, [/Emitimos/, 'No, dejar sin emitir']]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

    expect(terminal.text()).toContain(
      `ese número ya estaba guardado con otro CAE (76000000009999). Vale el que dio ARCA (${ARCA_INVOICE.cae})`,
    );
  });

  it('una factura con tributos: avisa que la nota solo puede ser parcial', async () => {
    const taxed = { ...ARCA_INVOICE, taxesAmount: 5, total: 126 };

    localData.store = () => memoryVoucherRecordStore([storedInvoice(taxed, SCOPE)]);
    script = createScript([...OVER_B, [/Emitimos/, 'No, dejar sin emitir']]);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(taxed).gateway), 'debito');

    expect(terminal.text()).toContain(
      'El comprobante tiene tributos o percepciones, que ARCLI no maneja. La nota solo puede ser parcial; revisá la alícuota.',
    );
  });

  describe('con spinner', () => {
    const tty = { columns: process.stderr.columns, isTTY: process.stderr.isTTY };

    beforeEach(() => {
      resetSpinners();
      // El spinner sale solo si stderr, donde escribe, es una terminal con ancho conocido.
      Object.assign(process.stderr, { columns: 100, isTTY: true });
    });

    afterEach(() => {
      Object.assign(process.stderr, tty);
    });

    it('si ARCA contesta enseguida, la verificación no muestra spinner', async () => {
      localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
      script = createScript([...OVER_B, [/Emitimos/, 'No, dejar sin emitir']]);

      await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

      expect(spinnerTexts()).not.toContain('Consultando ARCA...');
    });

    it('con la base tomada al guardar lo de ARCA, el texto de espera de la base', async () => {
      const records = memoryVoucherRecordStore([storedInvoice({ ...ARCA_INVOICE, date: '20261109' }, SCOPE)]);

      localData.store = (options) => ({
        ...records,
        save: async (record: VoucherRecord) => {
          options.onWaiting?.();
          await new Promise((resolve) => setTimeout(resolve, 20));

          return records.save(record);
        },
      });
      script = createScript([...OVER_B, [/Emitimos/, 'No, dejar sin emitir']]);

      await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

      expect(spinnerTexts()).toContain(LOCAL_RECORDS_BUSY_TEXT);
    });
  });
});
