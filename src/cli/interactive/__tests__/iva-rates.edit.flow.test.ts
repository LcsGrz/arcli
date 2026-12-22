import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { stripAnsi } from '../../../ui';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EDIT,
  EMIT,
  emitted,
  historyOf,
  NO_EMIT,
  recordRequests,
  WHAT_TO_EDIT,
} from './emission-edit.harness';
import { createScreens, withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import { editing, KEEP, onlyChoices, type ScriptedAnswer } from './script';

/*
 * Varias alícuotas: actualizar el monto total con la suma y modificar o borrar una alícuota sin volver a cargarlas todas.
 * El flujo real con un guion estricto; lo que se mira es lo que llega a ARCA (la solicitud armada) y el comando
 * equivalente.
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

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** Corre "Emitir factura" (o "Emitir recibo") con el guion y devuelve las solicitudes armadas para ARCA. */
async function walk(steps: Steps, session: InteractiveSession, receipt = false) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, () => runInvoiceFlow(session, receipt));

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

/** El texto de lo que se mostró, en una línea: los avisos van en un panel, partidos en varias. */
const shown = () => screens.transcript().replace(/\s+/g, ' ');

/** Las opciones (nombre y descripción) de cada vez que se mostró el resumen de las alícuotas. */
function summaryChoices(): string[][] {
  return screens.script.chooseStep.mock.calls
    .filter(([message]) => /Agregamos otra alícuota/.test(message))
    .map(([, choices]) =>
      onlyChoices(choices).map((choice) =>
        stripAnsi(`${choice.name}${choice.description ? ` — ${choice.description}` : ''}`),
      ),
    );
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

const SUMMARY = /Agregamos otra alícuota/;

/** Una factura A con el monto total y las alícuotas 21% y 10,5% con sus montos, hasta el primer resumen. */
const facturaA = (total: string, first: string, second: string) =>
  [
    [/comprobante/, 'Factura A'],
    [/A quién/, 'Con CUIT'],
    [/CUIT del receptor/, '30-70996581-2'],
    [/Condición frente al IVA/, 'Responsable inscripto'],
    [/Qué estás facturando/, 'Servicios'],
    [/Monto total/, total],
    [/Agregamos/, ['Alícuota']],
    [/^Alícuota de IVA:/, 'Varias alícuotas'],
    [/^Alícuota 1:/, '21%'],
    [/^Monto con IVA al 21%/, first],
    [/^Alícuota 2:/, '10,5%'],
    [/^Monto con IVA al 10,5%/, second],
  ] as const;

describe('varias alícuotas: actualizar el monto total (factura A)', () => {
  it('con la suma distinta del total, "Usar como monto total" lo cambia por la suma y llega a ARCA', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        ...facturaA('2.000', '1.210', '552,50'),
        [SUMMARY, 'Usar $'],
        // Lo confirma en el monto, con la suma ya escrita.
        [/Monto total/, KEEP],
        EMIT,
        [/Guardamos a CUIT/, 'No'],
      ],
      session,
    );

    expect(summaryChoices()[0]).toEqual(
      expect.arrayContaining([expect.stringContaining('Usar $ 1.762,50 como monto total')]),
    );
    expect(shown()).toMatch(/Usá \$ 1\.762,50 como monto total/);
    // Sin el aviso de la suma: el total ya coincide y la vista previa llega sin volver a las alícuotas.
    expect(shown()).not.toMatch(/no coincide con lo gravado/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
    expect(emitted(session)).toEqual([expect.objectContaining({ ImpTotal: 1762.5 })]);
    expect(shown()).toMatch(/arcli fa -m 1762,50 /);
    expect(shown()).toMatch(/--alicuota 21:1210 --alicuota 10\.5:552,50/);
  });

  it('con la suma igual al total no ofrece actualizarlo', async () => {
    await walk([...facturaA('1.762,50', '1.210', '552,50'), [SUMMARY, 'No, seguir'], NO_EMIT], approvingSession());

    expect(summaryChoices()[0]?.join(' ')).not.toMatch(/Usar .* como monto total/);
  });

  it('sumando el exento y el no gravado: el total nuevo los incluye', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '5.000'],
        [/Agregamos/, ['Alícuota', 'Importe exento']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '552,50'],
        [SUMMARY, 'No, seguir'],
        [/Parte exenta/, '100'],
        [/Parte no gravada/, '50'],
        // El control final vuelve al resumen con el aviso: el total nuevo es la suma + exento + no gravado.
        [SUMMARY, 'Usar $'],
        // Después de corregir las alícuotas, el exento y el no gravado se vuelven a preguntar con lo escrito.
        [/Parte exenta/, KEEP],
        [/Parte no gravada/, KEEP],
        // El monto propuesto ya los cuenta: Enter lo confirma.
        [/Monto total/, KEEP],
        NO_EMIT,
      ],
      session,
    );

    // En el monto, la suma propuesta ya cuenta el exento y el no gravado: Enter la confirma.
    expect(shown()).toMatch(/Usá \$ 1\.912,50 como monto total/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1912.5 });
  });

  it('si se cambia la moneda después de usar la suma, el monto se pregunta una sola vez, en la moneda nueva y con la suma', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/^Monto total:/, '2.000'],
        [/Agregamos/, ['Moneda extranjera', 'Alícuota']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '552,50'],
        [SUMMARY, 'Usar $'],
        [/^Moneda del comprobante/, '(USD)'],
        [/^¿Cómo te pagan/, 'En pesos'],
        [/^Cotización de USD/, '1.000'],
        // La moneda cambió: el monto se pregunta en USD, una vez, y ya trae la suma.
        [/^Monto total en USD:/, KEEP],
        EMIT,
        [/Guardamos a CUIT/, 'No'],
      ],
      session,
    );

    expect(shown().match(/\[texto\] Monto total/g)).toHaveLength(2);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5, MonId: 'DOL' });
  });

  it('si después de usar la suma se escribe otro monto, el escrito gana y no se vuelve a proponer la suma', async () => {
    const requests = await walk(
      [
        ...facturaA('2.000', '1.210', '552,50'),
        [SUMMARY, 'Usar $'],
        [/Monto total/, '3.000'],
        // El total es el escrito ($ 3.000), no la suma: vuelve a las alícuotas con el aviso, sin proponer la suma otra vez.
        [SUMMARY, 'No, seguir'],
        [SUMMARY, 'Usar $'],
        [/Monto total/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 3\.000\)/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });
});

describe('varias alícuotas: modificar o borrar una (factura A)', () => {
  it('"Modificar o borrar alícuotas" abre la lista con cada alícuota y su monto', async () => {
    await walk(
      [
        ...facturaA('1.762,50', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, BACK],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    const [, rows, options] = [...screens.script.editRowsStep.mock.calls[0]!];

    expect(rows.map((row) => [row.title, row.total])).toEqual([
      ['21%', '$ 1.210'],
      ['10,5%', '$ 552,50'],
    ]);
    expect(options).toMatchObject({ addLabel: '+ Agregar alícuota', minRows: 1 });
  });

  it('modificar una: vuelve a preguntar su tasa y su monto, y las demás quedan como estaban', async () => {
    const requests = await walk(
      [
        ...facturaA('1.762,50', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['10,5%'] })],
        [/^Alícuota 2:/, '27%'],
        [/^Monto con IVA al 27%/, '552,50'],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({
      ImpTotal: 1762.5,
      Iva: [{ Id: 5, Importe: 210 }, { Id: 6 }],
    });
    expect(shown()).toMatch(/--alicuota 21:1210 --alicuota 27:552,50/);
  });

  it('modificar una con un monto que no cierra: queda el aviso y se puede actualizar el total', async () => {
    const requests = await walk(
      [
        ...facturaA('1.762,50', '1.000', '762,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['21%'] })],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1972.5 });
  });

  it('Esc en la pregunta de la alícuota a modificar deja todo como estaba', async () => {
    const requests = await walk(
      [
        ...facturaA('1.762,50', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['21%'] })],
        [/^Alícuota 1:/, BACK],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
    expect(shown()).toMatch(/--alicuota 21:1210 --alicuota 10\.5:552,50/);
  });

  it('borrar una de tres: las otras quedan y el total se puede actualizar', async () => {
    const requests = await walk(
      [
        ...facturaA('1.000', '500', '300'),
        [SUMMARY, 'Sí, agregar otra alícuota'],
        [/^Alícuota 3:/, '27%'],
        [/^Monto con IVA al 27%/, '200'],
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ remove: ['27%'] })],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 800 });
    expect(shown()).toMatch(/--alicuota 21:500 --alicuota 10\.5:300/);
    expect(shown()).not.toMatch(/--alicuota 27/);
  });

  it('borrar y agregar a la vez: la que se agrega arranca con lo que falta repartir', async () => {
    const requests = await walk(
      [
        ...facturaA('1.000', '500', '300'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ add: true, remove: ['10,5%'] })],
        [/^Alícuota 2:/, '27%'],
        // Enter: lo que falta del monto total.
        [/^Monto con IVA al 27%/, ''],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1000 });
    expect(shown()).toMatch(/--alicuota 21:500 --alicuota 27:500/);
  });

  it('Esc vuelve al resumen solo desde la alícuota recién pedida: ya respondida, retrocede a la pregunta anterior', async () => {
    const requests = await walk(
      [
        ...facturaA('1.210', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ remove: ['10,5%'] })],
        [SUMMARY, 'Sí, agregar otra alícuota'],
        [/^Alícuota 2:/, '27%'],
        [/^Monto con IVA al 27%/, BACK],
        [/^Alícuota 2:/, BACK],
        // Venía de responder "Alícuota 2:", no del resumen: vuelve al monto de la primera, no a un resumen de una sola.
        [/^Monto con IVA al 21%/, '1.000'],
        [/^Alícuota 2:/, '27%'],
        [/^Monto con IVA al 27%/, '210'],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1210 });
    expect(shown()).toMatch(/--alicuota 21:1000 --alicuota 27:210/);
  });

  it('borrar hasta una sola: el resumen sigue y Esc en "Alícuota 2:" vuelve a él', async () => {
    const requests = await walk(
      [
        ...facturaA('1.210', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ remove: ['10,5%'] })],
        [SUMMARY, 'Sí, agregar otra alícuota'],
        [/^Alícuota 2:/, BACK],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1210, Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }] });
  });

  it('si en la vuelta se desmarca el exento, "Usar" no suma el exento de antes', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '5.000'],
        [/Agregamos/, ['Alícuota', 'Importe exento']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '552,50'],
        [SUMMARY, 'No, seguir'],
        [/Parte exenta/, '100'],
        [/Parte no gravada/, ''],
        // Vuelve por el control final; Esc hasta la selección y desmarca el exento.
        [SUMMARY, BACK],
        [/^Monto con IVA al 10,5%/, BACK],
        [/^Alícuota 2:/, BACK],
        [/^Monto con IVA al 21%/, BACK],
        [/^Alícuota 1:/, BACK],
        [/^Alícuota de IVA:/, BACK],
        [/Agregamos/, ['Alícuota']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(summaryChoices().at(-1)).toEqual(
      expect.arrayContaining([expect.stringContaining('Usar $ 1.762,50 como monto total')]),
    );
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });
});

describe('varias alícuotas en la nota (nota de crédito B por período)', () => {
  const notaB = (total: string) =>
    [
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A un período'],
      [/Período desde/, '01/10/2026'],
      [/Período hasta/, '31/10/2026'],
      [/A quién va la nota/, 'Consumidor final'],
      [/Qué concepto ajusta la nota/, 'Servicios'],
      [/Monto de la nota de crédito/, total],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '1.210'],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '552,50'],
    ] as const;

  async function walkNote(steps: Steps, session: InteractiveSession) {
    screens = createScreens(steps);

    const requests = await recordRequests(screens, () => runNoteFlow(session, 'credito'));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

    return requests;
  }

  it('"Usar como monto total" cambia el monto de la nota por la suma y llega a ARCA', async () => {
    const session = approvingSession();
    const requests = await walkNote(
      [...notaB('2.000'), [SUMMARY, 'Usar $'], [/Agregamos/, []], [/^Monto de la nota/, KEEP], EMIT],
      session,
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
    expect(emitted(session)).toEqual([expect.objectContaining({ ImpTotal: 1762.5 })]);
    expect(shown()).toMatch(/arcli ncb -m 1762,50 /);
  });

  it('modificar una alícuota', async () => {
    const requests = await walkNote(
      [
        ...notaB('1.762,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['21%'] })],
        [/^Alícuota 1:/, '27%'],
        [/^Monto con IVA al 27%/, '1.210'],
        [SUMMARY, 'No, seguir'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5, Iva: [{ Id: 6 }, { Id: 4 }] });
  });

  it('si después de usar la suma se escribe otro monto, el escrito gana y no se vuelve a proponer la suma', async () => {
    const requests = await walkNote(
      [
        ...notaB('2.000'),
        [SUMMARY, 'Usar $'],
        [/Agregamos/, []],
        [/^Monto de la nota/, '3.000'],
        // El control final avisa con el total escrito y vuelve a las alícuotas, sin proponer la suma otra vez.
        [SUMMARY, 'Usar $'],
        [/^Monto de la nota/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 3\.000\)/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });

  it('usar la suma, volver al resumen y elegir "No, seguir" deja la marca sin efecto: el monto escrito no se toca', async () => {
    const requests = await walkNote(
      [
        ...notaB('2.000'),
        [SUMMARY, 'Usar $'],
        [/Agregamos/, BACK],
        [SUMMARY, 'No, seguir'],
        [/Agregamos/, []],
        // Sin la marca, no hay propuesta: el monto escrito ($ 2.000) no cierra y vuelve a las alícuotas con el aviso.
        [SUMMARY, 'No, seguir'],
        [SUMMARY, 'Usar $'],
        [/^Monto de la nota/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 2\.000\)/);
    // Al final se usó la suma, confirmada en el monto: nunca el escrito sin cerrar.
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });

  it('con exento: en la vuelta del control final "Usar" cuenta el exento y no deja sin salida', async () => {
    const requests = await walkNote(
      [
        ...notaB('2.000'),
        [SUMMARY, 'No, seguir'],
        [/Agregamos/, ['Importe exento']],
        [/Parte exenta/, '100'],
        [/Parte no gravada/, ''],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(summaryChoices().at(-1)).toEqual(
      expect.arrayContaining([expect.stringContaining('Usar $ 1.862,50 como monto total')]),
    );
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1862.5 });
  });
});

describe('varias alícuotas en "Repetir"', () => {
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

  async function walkRepeat(steps: Steps) {
    screens = createScreens(steps);

    const session = approvingSession({}, historyOf(6, [original]));
    const requests = await recordRequests(screens, () => runRepeatFlow(session));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

    return requests;
  }

  const repeatB = (total: string) =>
    [
      [/Qué comprobante querés repetir/, 'Factura B'],
      [/Cuál repetimos/, '00003-00000021'],
      [/Mismo monto/, 'No'],
      [/Monto total/, total],
      [/Período del servicio/, 'Este mes'],
      [/Agregamos/, []],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
    ] as const;

  it('con otro monto, "Usar como monto total" cambia el total por la suma de las alícuotas copiadas', async () => {
    const requests = await walkRepeat([...repeatB('2.420'), [SUMMARY, 'Usar $'], [/^Monto total/, KEEP], NO_EMIT]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });

  it('con otro monto, se borra una de las alícuotas copiadas y se actualiza el total', async () => {
    const requests = await walkRepeat([
      ...repeatB('1.800'),
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ remove: ['10,5%'] })],
      [SUMMARY, 'Usar $'],
      [/^Monto (total|de la nota)/, KEEP],
      NO_EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1210, Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }] });
  });
});

describe('varias alícuotas en "Repetir" con "Mismo monto"', () => {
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

  it('el total es el del original: no se ofrece actualizarlo y se emite por ese monto', async () => {
    screens = createScreens([
      [/Qué comprobante querés repetir/, 'Factura B'],
      [/Cuál repetimos/, '00003-00000021'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Este mes'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['10,5%'] })],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '500'],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['10,5%'] })],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '552,50'],
      [SUMMARY, 'No, seguir'],
      NO_EMIT,
    ]);

    const session = approvingSession({}, historyOf(6, [original]));
    const requests = await recordRequests(screens, () => runRepeatFlow(session));

    expect(screens.remaining()).toBe(0);
    expect(summaryChoices()[0]?.join(' ')).not.toMatch(/Usar .* como monto total/);
    expect(summaryChoices()[1]?.join(' ')).not.toMatch(/Usar .* como monto total/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });
});

describe('"Mismo monto" después de actualizar el total', () => {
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

  it('elegir "Mismo monto" después de actualizar emite por el total del original', async () => {
    screens = createScreens([
      [/Qué comprobante querés repetir/, 'Factura B'],
      [/Cuál repetimos/, '00003-00000021'],
      [/Mismo monto/, 'No'],
      // El mismo total que el original: la actualización guardada coincidiría con él si se reaplicara.
      [/Monto total/, '1.762,50'],
      [/Período del servicio/, 'Este mes'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['10,5%'] })],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '500'],
      [SUMMARY, 'Usar $'],
      [/^Monto (total|de la nota)/, KEEP],
      [/Emitimos/, BACK],
      [/Agregamos/, BACK],
      [/Período del servicio/, BACK],
      [/Monto total/, BACK],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Este mes'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [SUMMARY, 'No, seguir'],
      // El total es el del original y las alícuotas no suman eso: avisa y vuelve a ellas, sin ofrecer actualizar el total.
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['10,5%'] })],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '552,50'],
      [SUMMARY, 'No, seguir'],
      NO_EMIT,
    ]);

    const session = approvingSession({}, historyOf(6, [original]));
    const requests = await recordRequests(screens, () => runRepeatFlow(session));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);
    expect(summaryChoices().slice(-2).join(' ')).not.toMatch(/Usar .* como monto total/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });
});

describe('varias alícuotas: tope de la nota de crédito', () => {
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

  const CAP_REASON = 'No puede superar el total de la factura B 00003-00000021, de $ 1.762,50.';

  it('"Usar" sale deshabilitada si la suma pasa el total de la factura', async () => {
    screens = createScreens([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A una factura'],
      [/Sobre qué factura B/, '00003-00000021'],
      [/Total o parcial/, 'Parcial'],
      [/Monto de la nota de crédito/, '1.000'],
      [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['21%'] })],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '1.800'],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ remove: ['10,5%'] })],
      // El tope vale $ 1.762,50: con $ 1.800 en una sola alícuota no hay nada para usar. Se cierra con el monto escrito.
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['21%'] })],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '1.000'],
      [SUMMARY, 'No, seguir'],
      [/algún opcional/, []],
      NO_EMIT,
    ]);

    const session = approvingSession({}, historyOf(6, [original]));

    await recordRequests(screens, () => runNoteFlow(session, 'credito'));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

    const update = screens.script.chooseStep.mock.calls
      .filter(([message]) => SUMMARY.test(message))
      .flatMap(([, choices]) => onlyChoices(choices))
      .filter((choice) => /Usar .* como monto total/.test(stripAnsi(choice.name)));

    // Con $ 1.762,50 (el total de la factura) se puede; con $ 2.352,50 pasa el tope y sale deshabilitada, con el motivo.
    expect(update.map((choice) => choice.disabled)).toEqual([false, CAP_REASON, CAP_REASON]);
  });

  it('si la suma con el exento que se responde después pasa el tope, no se propone: corren las reglas con su aviso', async () => {
    screens = createScreens([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura B'],
      [/A qué la asociamos/, 'A una factura'],
      [/Sobre qué factura B/, '00003-00000021'],
      [/Total o parcial/, 'Parcial'],
      [/Monto de la nota de crédito/, '1.000'],
      [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
      // La suma ($ 1.762,50) entra en el tope y se puede elegir; con el exento que viene después ($ 1.862,50) ya no.
      [SUMMARY, 'Usar $'],
      [/algún opcional/, ['Importe exento']],
      [/Parte exenta/, '100'],
      [/Parte no gravada/, ''],
      // No hay propuesta: vuelve a las alícuotas con el aviso de siempre y la opción sale deshabilitada, con el motivo.
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ remove: ['10,5%'] })],
      [SUMMARY, 'Modificar o borrar'],
      [/^Alícuotas/, editing({ edit: ['21%'] })],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '900'],
      [SUMMARY, 'No, seguir'],
      NO_EMIT,
    ]);

    const session = approvingSession({}, historyOf(6, [original]));
    const requests = await recordRequests(screens, () => runNoteFlow(session, 'credito'));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);
    expect(shown()).not.toMatch(/Usá \$/);
    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 900\)/);

    const blocked = screens.script.chooseStep.mock.calls
      .filter(([message]) => SUMMARY.test(message))
      .flatMap(([, choices]) => onlyChoices(choices))
      .filter((choice) => /Usar .* como monto total/.test(stripAnsi(choice.name)))
      .map((choice) => choice.disabled);

    expect(blocked.at(1)).toBe(CAP_REASON);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1000 });
  });
});

describe('varias alícuotas: recibo y FCE', () => {
  it('recibo A: actualizar el monto total llega a ARCA', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        [/qué recibo/i, 'Recibo A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando|Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '2.000'],
        [/Agregamos/, ['Alícuota']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '552,50'],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      session,
      true,
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });

  it('FCE A: modificar y actualizar el monto total llega a ARCA', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total/, '2.000'],
        [/CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        [/Agregamos/, ['Alícuota']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, '1.210'],
        [/^Alícuota 2:/, '10,5%'],
        [/^Monto con IVA al 10,5%/, '552,50'],
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['10,5%'] })],
        [/^Alícuota 2:/, '27%'],
        [/^Monto con IVA al 27%/, '552,50'],
        [SUMMARY, 'Usar $'],
        [/^Monto (total|de la nota)/, KEEP],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5, Iva: [{ Id: 5 }, { Id: 6 }] });
  });
});

describe('un monto escrito después de "No, seguir" sin actualizar siempre gana (nota B por período)', () => {
  async function walkNote(steps: Steps) {
    screens = createScreens(steps);

    const session = approvingSession();
    const requests = await recordRequests(screens, () => runNoteFlow(session, 'credito'));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

    return requests;
  }

  const notaB = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura B'],
    [/A qué la asociamos/, 'A un período'],
    [/Período desde/, '01/10/2026'],
    [/Período hasta/, '31/10/2026'],
    [/A quién va la nota/, 'Consumidor final'],
    [/Qué concepto ajusta la nota/, 'Servicios'],
    [/Monto de la nota de crédito/, '1.762,50'],
    [/^Alícuota de IVA:/, 'Varias alícuotas'],
    [/^Alícuota 1:/, '21%'],
    [/^Monto con IVA al 21%/, '1.210'],
    [/^Alícuota 2:/, '10,5%'],
    [/^Monto con IVA al 10,5%/, '552,50'],
    [SUMMARY, 'No, seguir'],
    [/Agregamos/, []],
  ] as const;

  it('desde "No, editar datos": el monto nuevo no se pisa con el de antes', async () => {
    const requests = await walkNote([
      ...notaB,
      EDIT,
      [WHAT_TO_EDIT, ['Monto de la nota de crédito']],
      [/Monto de la nota de crédito/, '2.000'],
      // La suma ya no da con el monto escrito: vuelve a las alícuotas con el aviso del total escrito.
      [SUMMARY, 'Usar $'],
      [/^Monto (total|de la nota)/, KEEP],
      NO_EMIT,
    ]);

    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 2\.000\)/);
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });

  it('con Esc hasta el monto: el monto nuevo no se pisa con el de antes', async () => {
    await walkNote([
      ...notaB,
      [/Emitimos/, BACK],
      [/Agregamos/, BACK],
      [SUMMARY, BACK],
      [/^Monto con IVA al 10,5%/, BACK],
      [/^Alícuota 2:/, BACK],
      [/^Monto con IVA al 21%/, BACK],
      [/^Alícuota 1:/, BACK],
      [/^Alícuota de IVA:/, BACK],
      [/Monto de la nota de crédito/, '2.000'],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [SUMMARY, 'No, seguir'],
      [/Agregamos/, []],
      [SUMMARY, 'Usar $'],
      [/^Monto (total|de la nota)/, KEEP],
      NO_EMIT,
    ]);

    expect(shown()).toMatch(/no coincide con lo gravado del monto total \(\$ 2\.000\)/);
  });

  it('sin actualizar, la nota sale por el monto escrito (la suma coincide)', async () => {
    const requests = await walkNote([...notaB, NO_EMIT]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1762.5 });
  });
});

describe('volver a las alícuotas con una sola cargada', () => {
  it('arranca en el resumen, no en "Alícuota 1:"', async () => {
    const requests = await walk(
      [
        ...facturaA('1.210', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ remove: ['10,5%'] })],
        [SUMMARY, 'No, seguir'],
        [/Emitimos/, BACK],
        [/Agregamos/, ['Alícuota']],
        [/^Alícuota de IVA:/, 'Varias alícuotas'],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1210 });
  });

  it('al modificar la única que queda, el monto propone lo gravado', async () => {
    await walk(
      [
        ...facturaA('1.210', '1.210', '552,50'),
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ remove: ['10,5%'] })],
        [SUMMARY, 'Modificar o borrar'],
        [/^Alícuotas/, editing({ edit: ['21%'] })],
        [/^Alícuota 1:/, '21%'],
        [/^Monto con IVA al 21%/, ''],
        [SUMMARY, 'No, seguir'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    const proposed = screens.script.askTextStep.mock.calls
      .filter(([message]) => /^Monto con IVA al 21%/.test(message))
      .map(([, options]) => options?.defaultValue);

    expect(proposed.at(-1)).toBe('1210');
  });
});
