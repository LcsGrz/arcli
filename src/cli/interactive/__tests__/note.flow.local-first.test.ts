import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runNoteFlow } from '../note.flow';

import {
  ANY_LEGEND,
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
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
  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('la vista previa lo verifica en ARCA con una consulta y, si coincide, sigue sin aviso', async () => {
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

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('si ARCA tiene otra fecha, la vista previa sale con la de ARCA, la guarda y avisa', async () => {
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

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('si ARCA no responde al verificar, sigue con lo guardado y lo avisa', async () => {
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

  it('sin leyenda de orígenes en la lista de Notas', async () => {
    localData.store = () => memoryVoucherRecordStore([storedInvoice(ARCA_INVOICE, SCOPE)]);
    script = createScript(DEBIT_NOTE);

    await runNoteFlow(createLocalFirstSession('produccion', notesArca(ARCA_INVOICE).gateway), 'debito');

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
