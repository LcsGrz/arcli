import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EDIT,
  editLists,
  EMIT,
  emitted,
  historyOf,
  INVOICE_HINT,
  NO_EMIT,
  NOTE_HINT,
  padronSession,
  recordRequests,
  REPEAT_HINT,
  typedAt,
  WHAT_TO_EDIT,
} from './emission-edit.harness';
import { createScreens, withoutTerminal } from './screens';
import { createExportGateway, NOW } from './screens.fixtures';
import { rejecting, type ScriptedAnswer } from './script';

/*
 * TUI-29 PR 2b, tests primero: "No, editar datos" en las notas A, B y C y en "Repetir" A, B y C (los de la E, sus
 * notas y "Repetir" E estan en `emission-edit.export.test.ts`). Como `emission-edit.invoice.test.ts`: el flujo real con
 * un guion estricto, lo que se pregunta, las filas de "¿Qué datos cambiamos?" y lo que se arma para ARCA.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', () => ({
  askText: async () => '',
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  editRowsStep: (...args: Parameters<typeof screens.prompts.editRowsStep>) => screens.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

const exportGateway = createExportGateway();

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** Corre el flujo con el guion y devuelve las solicitudes armadas para ARCA (vista previa y emision). */
async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const creditNote = (session: InteractiveSession) => () => runNoteFlow(session, 'credito');
const repeat = (session: InteractiveSession) => () => runRepeatFlow(session);

/** Las preguntas desde el primer "¿Emitimos?" (sin incluirlo). */
function askedAfterEdit(): string[] {
  const start = screens.asked.findIndex((message) => /^¿Emitimos/.test(message));

  return screens.asked.slice(start + 1);
}

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();

  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ncSobreFacturaC = [
  [/Sobre qué comprobante/, 'Facturas'],
  [/Qué factura\?/, 'Factura C'],
  [/A qué la asociamos/, 'A una factura'],
  [/Sobre qué factura C/, '00003-00000014'],
] as const;

describe('"No, editar datos" en las notas (TUI-29 PR 2b)', () => {
  it('criterio 6: de anular el total a parcial en una sola fila "Monto…": pregunta "Total o parcial" y el monto', async () => {
    const requests = await walk(
      [
        ...ncSobreFacturaC,
        [/Total o parcial/, 'Anular el total'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto de la nota de crédito']],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '50.000'],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    const [list] = editLists(screens);

    expect(list?.rows).toContain('Monto de la nota de crédito — el total de la factura ($ 150.000)');
    expect(list?.labels.filter((label) => /^Monto/.test(label))).toHaveLength(1);
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/Total o parcial/),
      expect.stringMatching(/^Monto de la nota de crédito/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 50000 });
  });

  it('criterio 6: en la NC FCE, "Condición frente al IVA" está en la lista y la moneda, la alícuota y la anulación no', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura de crédito electrónica A'],
        [/Sobre qué factura de crédito electrónica A/, '00003-00000002'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '1.210.000'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/comprador rechazó/, 'No'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(editLists(screens)[0]?.labels).toEqual([
      'Monto de la nota de crédito',
      'Condición frente al IVA',
      'Opcionales',
    ]);
  });

  it('criterio 7: "Período asociado" pregunta desde y hasta, ya escritos, y la solicitud lleva el período nuevo', async () => {
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Consumidor final'],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período asociado']],
        [/Período desde/, '01/09/2026'],
        [/Período hasta/, '30/09/2026'],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Período asociado — 01/10/2026 al 31/10/2026');
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Período desde/),
      expect.stringMatching(/^Período hasta/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(typedAt(screens, /^Período desde/)[1]).toBe('01/10/2026');
    expect(requests.at(-1)).toMatchObject({ PeriodoAsoc: { FchDesde: '20260901', FchHasta: '20260930' } });
  });

  it('criterio 12: la línea de ayuda de la lista es la de las notas', async () => {
    await walk(
      [
        ...ncSobreFacturaC,
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '50.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    const [list] = editLists(screens);

    expect(list?.texts).toContain(NOTE_HINT);
    expect(list?.texts).not.toContain(INVOICE_HINT);
  });

  it('D3: de parcial con exento a anular el total, el exento escrito no queda', async () => {
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura B'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura B/, '00003-00000021'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '60,50'],
        [/Agregamos/, ['Importe exento o no gravado']],
        [/Parte exenta/, '10'],
        [/Parte no gravada/, ''],
        EDIT,
        [WHAT_TO_EDIT, ['Monto de la nota de crédito']],
        [/Total o parcial/, 'Anular el total'],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(requests[0]).toMatchObject({ ImpOpEx: 10 });
    expect(requests.at(-1)).toMatchObject({ ImpOpEx: 0, ImpTotal: 121 });
  });
});

const repetirC = [
  [/Qué comprobante querés repetir/, 'Factura C'],
  [/Cuál repetimos/, '00003-00000014'],
] as const;

describe('"No, editar datos" en Repetir (TUI-29 PR 2b)', () => {
  it('criterio 8: en pesos, "Período del servicio" cambia el período y la emisión lleva el nuevo', async () => {
    const session = approvingSession();

    await walk(
      [
        ...repetirC,
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'El mes pasado'],
        EMIT,
      ],
      repeat(session),
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Período del servicio/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(emitted(session)).toEqual([
      expect.objectContaining({ FchServDesde: '20261001', FchServHasta: '20261031', ImpTotal: 150000 }),
    ]);
  });

  it('criterio 8: Repetir a un CUIT no ofrece el receptor ni la condición frente al IVA, y la ayuda es la de Repetir', async () => {
    await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura A'],
        [/Cuál repetimos/, '00003-00000008'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    const [list] = editLists(screens);

    expect(list?.labels).toEqual(['Monto total', 'Período del servicio', 'Opcionales']);
    expect(list?.texts).toContain(REPEAT_HINT);
    expect(list?.texts).not.toContain(INVOICE_HINT);
  });

  it('criterio 9: en moneda extranjera, "Cómo te pagan" pregunta el pago y la cotización', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000015'],
        [/Mismo monto/, 'Sí'],
        [/Cómo te pagan/, 'En dólares'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Cómo te pagan']],
        [/Cómo te pagan/, 'En pesos'],
        [/Cotización de USD/, '1.410'],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿?Cómo te pagan/),
      expect.stringMatching(/^Cotización de USD/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({ CanMisMonExt: 'N', MonCotiz: 1410, MonId: 'DOL' });
  });

  it('criterio 10: "¿Mismo monto?" de Sí a No: el exento copiado del original no vuelve', async () => {
    const original: IssuedVoucher = {
      cae: '86400940834693',
      concept: 2,
      date: '20261110',
      documentNumber: 0,
      documentTypeCode: 99,
      exemptAmount: 50,
      ivaAliquots: [{ amount: 21, base: 100, id: 5 }],
      ivaAmount: 21,
      netAmount: 100,
      number: 21,
      total: 171,
    };
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura B'],
        [/Cuál repetimos/, '00003-00000021'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Mismo monto/, 'No'],
        [/Monto total/, '1.210'],
        NO_EMIT,
      ],
      repeat(approvingSession({}, historyOf(6, [original]))),
    );

    // Con "Sí" va el exento del original; con otro monto, no.
    expect(requests[0]).toMatchObject({ ImpOpEx: 50, ImpTotal: 171 });
    expect(requests.at(-1)).toMatchObject({ ImpOpEx: 0, ImpTotal: 1210 });
  });
});

// Revisión de #439: con otro monto, las alícuotas copiadas ya no suman; el control final vuelve a ellas con el aviso
// del asistente, también si se desmarcó "Alícuota de IVA" o si el monto se cambió desde "No, editar datos".
describe('Repetir una factura con varias alícuotas y otro monto', () => {
  const original: IssuedVoucher = {
    cae: '86400940834693',
    concept: 2,
    date: '20261110',
    documentNumber: 0,
    documentTypeCode: 99,
    ivaAliquots: [
      { amount: 210, base: 1000, id: 5 },
      { amount: 52.5, base: 500, id: 4 },
    ],
    ivaAmount: 262.5,
    netAmount: 1500,
    number: 21,
    total: 1762.5,
  };
  const fixRates = [
    [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, BACK],
    [/^Monto con IVA al 10,5%/, '1.210'],
    [/Agregamos otra alícuota/, 'No, seguir'],
  ] as const;
  const assistantNotice =
    /La suma de las alícuotas \(\$ 1\.762,50\) no coincide con lo gravado del monto total \(\$ 2\.420\)\. Revisá el monto de cada alícuota/;
  // El aviso va en un panel, partido en varias líneas.
  const shown = () => screens.transcript().replace(/\s+/g, ' ');

  it('desde "No, editar datos": vuelve a las alícuotas con el aviso y emite con las corregidas', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura B'],
        [/Cuál repetimos/, '00003-00000021'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Mismo monto/, 'No'],
        [/Monto total/, '2.420'],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        ...fixRates,
        NO_EMIT,
      ],
      repeat(approvingSession({}, historyOf(6, [original]))),
    );

    expect(shown()).toMatch(assistantNotice);
    expect(shown()).not.toMatch(/Revisá `--monto`/);
    expect(requests[0]).toMatchObject({ ImpTotal: 1762.5 });
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 2420, Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }, { Id: 4 }] });
  });

  it('desmarcando "Alícuota de IVA": vuelve a las alícuotas con el aviso', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura B'],
        [/Cuál repetimos/, '00003-00000021'],
        [/Mismo monto/, 'No'],
        [/Monto total/, '2.420'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        ...fixRates,
        NO_EMIT,
      ],
      repeat(approvingSession({}, historyOf(6, [original]))),
    );

    expect(shown()).toMatch(assistantNotice);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 2420, Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }, { Id: 4 }] });
  });

  it('con las mismas alícuotas después del aviso, vuelve a ellas con el aviso, sin la vista previa ni los opcionales', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura B'],
        [/Cuál repetimos/, '00003-00000021'],
        [/Mismo monto/, 'No'],
        [/Monto total/, '2.420'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        // Las mismas: el control final vuelve otra vez a ellas, con el aviso.
        [/Agregamos otra alícuota/, 'No, seguir'],
        // De vuelta en el resumen de las alícuotas con el aviso, y no en "¿Agregamos algún opcional?".
        ...fixRates,
        NO_EMIT,
      ],
      repeat(approvingSession({}, historyOf(6, [original]))),
    );

    expect(screens.asked.filter((message) => /algún opcional/.test(message))).toHaveLength(1);
    // Las mismas no llegan a la vista previa: ni el error del CLI con los flags ni "No se emitió nada", solo el aviso.
    expect(shown()).not.toMatch(/ERROR DE ENTRADA|Revisá `--monto`|Volvemos a la última pregunta/);
    expect(shown().match(new RegExp(assistantNotice.source, 'g'))).toHaveLength(2);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 2420, Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }, { Id: 4 }] });
  });
});

describe('una nota con varias alícuotas que no suman su monto', () => {
  const twoRates: IssuedVoucher = {
    cae: '86400940834693',
    concept: 2,
    date: '20261110',
    documentNumber: 30709965812,
    documentTypeCode: 80,
    ivaAliquots: [
      { amount: 210, base: 1000, id: 5 },
      { amount: 52.5, base: 500, id: 4 },
    ],
    ivaAmount: 262.5,
    netAmount: 1500,
    number: 14,
    total: 1762.5,
  };

  it('con las mismas después del aviso, vuelve a ellas con el aviso, sin la vista previa ni los opcionales', async () => {
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura A/, '00003-00000014'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '605'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
        [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, 'No, seguir'],
        [/Agregamos/, []],
        // El control final vuelve al resumen con el aviso; con las mismas, otra vez.
        [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, 'No, seguir'],
        // De vuelta en el resumen, y no en "¿Agregamos algún opcional?", la última pregunta.
        [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, BACK],
        [/^Monto con IVA al 10,5%/, BACK],
        [/^Alícuota 2:/, BACK],
        [/^Monto con IVA al 21%/, '484'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '121'],
        [/Van \$ 484 al 21% y \$ 121 al 10,5%/, 'No, seguir'],
        NO_EMIT,
      ],
      creditNote(approvingSession({}, historyOf(1, [twoRates]))),
    );

    expect(screens.asked.filter((message) => /algún opcional/.test(message))).toHaveLength(1);
    // Las mismas no llegan a la vista previa: ni el error del CLI con los flags ni "No se emitió nada".
    expect(screens.transcript().replace(/\s+/g, ' ')).not.toMatch(
      /ERROR DE ENTRADA|Revisá `--monto`|Volvemos a la última pregunta/,
    );
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 605 });
  });
});

describe('los datos que pasan sin preguntar no pisan lo editado (H0, TUI-29 PR 2b)', () => {
  it('Repetir: "Período del servicio" a "Otro período" pregunta desde y hasta, y la vista previa lleva esas fechas', async () => {
    const requests = await walk(
      [
        ...repetirC,
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'Otro período'],
        [/Servicio desde/, '05/11/2026'],
        [/Servicio hasta/, '15/11/2026'],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(requests.at(-1)).toMatchObject({ FchServDesde: '20261105', FchServHasta: '20261115' });
  });
});

describe('lo que se recompone sin preguntar al editar Repetir (TUI-29 PR 2b, mutantes)', () => {
  const repetirEnDolares = [
    [/Qué comprobante querés repetir/, 'Factura C'],
    [/Cuál repetimos/, '00003-00000015'],
    [/Mismo monto/, 'Sí'],
  ] as const;

  it('en dólares cobrado en pesos: editar el período no pierde cómo te pagan ni la cotización escrita', async () => {
    const requests = await walk(
      [
        ...repetirEnDolares,
        [/Cómo te pagan/, 'En pesos'],
        [/Cotización de USD/, '1.410'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'El mes pasado'],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Período del servicio/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({
      CanMisMonExt: 'N',
      FchServDesde: '20261001',
      MonCotiz: 1410,
      MonId: 'DOL',
    });
  });

  it('con la cotización de la config: al editar el período sigue siendo la de la config, y el comando no lleva --cm', async () => {
    await walk(
      [
        ...repetirEnDolares,
        [/Cómo te pagan/, 'En pesos'],
        [/Cotización de USD/, '1300'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'El mes pasado'],
        NO_EMIT,
      ],
      repeat(approvingSession({ cotizacionPorDefecto: 1300, monedaPorDefecto: 'USD' })),
    );

    // El comando equivalente de cada vista previa (la de antes de editar y la de despues).
    const commands = screens
      .transcript()
      .split('\n')
      .filter((line) => /^\W*arcli fc /.test(line));

    expect(commands).toHaveLength(2);
    expect(commands.at(-1)).toContain('--moneda USD');
    expect(commands.filter((command) => command.includes('--cm'))).toEqual([]);
  });

  it('con otro monto en dólares, la fila del monto lo muestra en dólares', async () => {
    await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000015'],
        [/Mismo monto/, 'No'],
        [/Monto total en USD/, '100'],
        [/Cómo te pagan/, 'En dólares'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto total — 100 USD');
  });

  it('a consumidor final por encima del tope, la fila del consumidor muestra el documento', async () => {
    await walk(
      [
        ...repetirC,
        [/Mismo monto/, 'No'],
        [/Monto total/, '12.000.000'],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Datos del consumidor final — DNI 30.123.456');
  });

  it('con otro monto, editar el período no pierde la alícuota copiada del original', async () => {
    const original: IssuedVoucher = {
      cae: '86400940834693',
      concept: 2,
      date: '20261110',
      documentNumber: 0,
      documentTypeCode: 99,
      ivaAliquots: [{ amount: 105, base: 1000, id: 4 }],
      ivaAmount: 105,
      netAmount: 1000,
      number: 21,
      total: 1105,
    };
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura B'],
        [/Cuál repetimos/, '00003-00000021'],
        [/Mismo monto/, 'No'],
        [/Monto total/, '2.210'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'El mes pasado'],
        NO_EMIT,
      ],
      repeat(approvingSession({}, historyOf(6, [original]))),
    );

    expect(requests[0]).toMatchObject({ Iva: [{ BaseImp: 2000, Id: 4, Importe: 210 }] });
    expect(requests.at(-1)).toMatchObject({ FchServDesde: '20261001', Iva: [{ BaseImp: 2000, Id: 4, Importe: 210 }] });
  });

  it('volver y elegir otro comprobante olvida el monto escrito: la pregunta arranca vacía', async () => {
    await walk(
      [
        ...repetirC,
        [/Mismo monto/, 'No'],
        [/Monto total/, '1.210'],
        [/Período del servicio/, BACK],
        [/Monto total/, BACK],
        [/Mismo monto/, BACK],
        [/Cuál repetimos/, '00003-00000015'],
        [/Mismo monto/, 'No'],
        [/Monto total en USD/, '100'],
        [/Cómo te pagan/, 'En dólares'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      repeat(approvingSession()),
    );

    expect(typedAt(screens, /^Monto total/)).toEqual([undefined, '1210', undefined]);
  });
});

describe('la fila del monto de una nota (TUI-29 PR 2b, mutantes)', () => {
  it('anular el total de un recibo lo nombra como recibo', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Recibos'],
        [/Qué recibo\?/, 'Recibo C'],
        [/A qué la asociamos/, 'A un recibo'],
        [/Sobre qué recibo C/, '00003-00000004'],
        [/Total o parcial/, 'Anular el total'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto de la nota de crédito — el total del recibo ($ 2.500)');
  });

  it('una nota parcial muestra su monto, no el total de la factura', async () => {
    await walk(
      [
        ...ncSobreFacturaC,
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '50.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto de la nota de crédito — $ 50.000');
  });

  it('en una nota de débito, la etiqueta es la de débito', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura C/, '00003-00000014'],
        [/Monto de la nota de débito/, '1.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      () => runNoteFlow(approvingSession(), 'debito'),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto de la nota de débito — $ 1.000');
  });

  it('una nota en dólares muestra el monto en dólares', async () => {
    await walk(
      [
        ...ncSobreFacturaC.slice(0, -1),
        [/Sobre qué factura C/, '00003-00000015'],
        [/En qué moneda va la nota/, 'En USD'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '100'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto de la nota de crédito — 100 USD');
  });
});

describe('las fechas del período asociado se validan al escribirlas (mutantes de TUI-29 PR 2b)', () => {
  // `rejecting` tipea cada fecha rechazada, espera el error de la pregunta (no el de la vista previa) y sigue.
  it('"Período desde" y "Período hasta" rechazan una fecha que no existe, y "desde" una anterior a 2006 (10206)', async () => {
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [
          /Período desde/,
          rejecting('01/10/2026', ['32/10/2026', /^Fecha inválida/], ['01/01/2005', /posterior al 01\/01\/2006/]),
        ],
        [/Período hasta/, rejecting('31/10/2026', ['32/10/2026', /^Fecha inválida/])],
        [/A quién va la nota/, 'Consumidor final'],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(requests.at(-1)).toMatchObject({ PeriodoAsoc: { FchDesde: '20261001', FchHasta: '20261031' } });
  });
});

describe('lo que se olvida al cambiar el asociado o el receptor de una nota (TUI-29 PR 2b, mutantes)', () => {
  it('volver y elegir otra factura olvida el monto escrito: la pregunta arranca vacía', async () => {
    await walk(
      [
        ...ncSobreFacturaC,
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '50.000'],
        [/Agregamos/, BACK],
        [/Monto de la nota de crédito/, BACK],
        [/Total o parcial/, BACK],
        [/Sobre qué factura C/, '00003-00000015'],
        [/En qué moneda va la nota/, 'En USD'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '100'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      creditNote(approvingSession()),
    );

    expect(typedAt(screens, /^Monto de la nota de crédito/)).toEqual([undefined, '50000', undefined]);
  });

  it('en una nota de período, editar "Receptor" con otro CUIT vuelve a preguntar la condición frente al IVA', async () => {
    const { getTaxpayerDetails, session } = padronSession();

    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.210'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Alícuota de IVA/, '21%'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién va la nota/, 'Con CUIT'],
        [/CUIT del receptor/, '20-20179706-4'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        NO_EMIT,
      ],
      creditNote(session),
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿A quién va la nota/),
      expect.stringMatching(/^CUIT del receptor/),
      expect.stringMatching(/^Condición frente al IVA de PRUEBA 20201797064 SA/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(getTaxpayerDetails.mock.calls).toEqual([[30709965812], [20201797064]]);
  });
});
