import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK, runWizard, type WizardStep } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import type { Choice } from '../prompts';
import { runRepeatFlow } from '../repeat.flow';

import {
  approvingSession,
  EDIT,
  editLists,
  INVOICE_HINT,
  NO_EMIT,
  NOTE_HINT,
  recordExportRequests,
  REPEAT_HINT,
  typedAt,
  WHAT_TO_EDIT,
} from './emission-edit.harness';
import { createScreens, withoutTerminal } from './screens';
import {
  createExportGateway,
  EXPORT_GOODS_INVOICE,
  EXPORT_SERVICES_INVOICE,
  EXPORT_SERVICES_INVOICE_WITHOUT_ACTIVITY,
  NOW,
} from './screens.fixtures';
import { KEEP_EXPORT_ITEMS, noteExportItem, type ScriptedAnswer, singleExportItem } from './script';

/*
 * TUI-29 PR 3: "No, editar datos" en la factura E, las notas de crédito y débito E y "Repetir" E. Como
 * `emission-edit.invoice.test.ts`: el flujo real con un guion estricto (cada pregunta, en orden), y lo que ve quien usa
 * el CLI (las preguntas, las filas de "¿Qué datos cambiamos?" con su linea de ayuda y cuantas veces sale el aviso de la
 * cotizacion que exige ARCA) y lo que recibe ARCA (la solicitud a `FEXAuthorize` de cada vista previa). Los golden
 * `editar*.txt` de la E estan en `screens.edit.golden.test.ts`.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

// Para leer los pasos de cada flujo E (`[name, edit?.id]`): `runWizard` real, espiado.
vi.mock('../../../modules/interactive/wizard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/interactive/wizard')>();

  return { ...actual, runWizard: vi.fn(actual.runWizard) };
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

// La 3-7 de siempre, una de bienes sin actividad (3-8) y la de servicios sin actividad (3-9); CHILE y URUGUAY ademas.
const exportGateway = createExportGateway({
  invoices: [EXPORT_SERVICES_INVOICE, EXPORT_GOODS_INVOICE, EXPORT_SERVICES_INVOICE_WITHOUT_ACTIVITY],
  moreDestinations: true,
});

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** Corre el flujo con el guion y devuelve las solicitudes a `FEXAuthorize` de cada vista previa, en orden. */
async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordExportRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const exportInvoice = () => runInvoiceFlow(approvingSession());
const exportCreditNote = () => runNoteFlow(approvingSession(), 'credito');
const exportRepeat = () => runRepeatFlow(approvingSession());

/** Las preguntas desde el primer "¿Emitimos?" (sin incluirlo). */
function askedAfterEdit(): string[] {
  const start = screens.asked.findIndex((message) => /^¿Emitimos/.test(message));

  return screens.asked.slice(start + 1);
}

/** Las opciones de cada "¿Emitimos?" que se pregunto. */
function emissionChoices(): string[][] {
  return screens.script.chooseStep.mock.calls
    .filter(([message]) => /^¿Emitimos/.test(message))
    .map(([, choices]) =>
      // El texto del botón (`short`), sin el ícono de la lista (UI-49).
      (choices as ReadonlyArray<Choice<unknown>>)
        .filter((item) => 'name' in item)
        .map((item) => stripAnsi(item.short ?? item.name)),
    );
}

/**
 * El aviso de la cotizacion que exige ARCA ("Cotización: 1.174,60 por USD, …"), cada vez que salio en la terminal, hasta
 * la moneda. La vista previa la nombra en minuscula ("cotización 1.174,60") y la pregunta, "Cotización de USD".
 */
function fixedRateNotices(): string[] {
  return screens.transcript().match(/Cotización: [\d.,]+ por [A-Z]{3}/g) ?? [];
}

/** `[name, edit?.id]` de los pasos de la corrida de `runWizard` que tiene todos los pasos `names`. */
function stepIds(...names: string[]): Array<readonly [string, string | undefined]> {
  const call = vi
    .mocked(runWizard)
    .mock.calls.find(([steps]) =>
      names.every((name) => (steps as ReadonlyArray<WizardStep<unknown>>).some((step) => step.name === name)),
    );
  const steps = (call?.[0] ?? []) as ReadonlyArray<WizardStep<unknown>>;

  return steps.map((step) => [step.name, step.edit?.id] as const);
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
  vi.mocked(runWizard).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Hasta el total de los ítems: servicios en dólares, cobrados en dólares, a ESTADOS UNIDOS (`factura-e/tipico`). */
const facturaEHastaItems = [
  [/comprobante/, 'Factura de exportación E'],
  [/cliente del exterior/, 'ACME LLC'],
  [/Domicilio/, '123 Main St'],
  [/País de destino/, 'estados unidos'],
  [/ID impositivo/, '12-3456789'],
  [/Qué exportás/, 'Servicios'],
  [/Moneda del comprobante/, 'Dólares'],
  [/Cómo te pagan/, 'En dólares'],
  ...singleExportItem('1.500', 'Consultoría de software'),
] as const;

/** El camino de `factura-e/tipico` hasta "¿Emitimos?". */
const facturaE = [
  ...facturaEHastaItems,
  [/Forma de pago/, ''],
  [/Actividad de WSFEX/, '620100'],
  [/Fecha de pago/, ''],
  [/Agregamos/, []],
] as const;

describe('"No, editar datos" en la factura E (TUI-29 PR 3)', () => {
  it('criterio 1: la lista tiene cada dato con su valor y la ayuda del tipo de comprobante; "Forma de pago" pregunta solo eso, sin repetir el aviso de la cotización, y la solicitud lleva la nueva', async () => {
    const requests = await walk(
      [...facturaE, EDIT, [WHAT_TO_EDIT, ['Forma de pago']], [/^Forma de pago/, 'Pago anticipado'], NO_EMIT],
      exportInvoice,
    );

    const [list] = editLists(screens);

    expect(list?.labels).toEqual([
      'Cliente',
      'Domicilio',
      'País de destino',
      'ID impositivo',
      'Qué exportás',
      'Moneda',
      'Cómo te pagan',
      'Ítems',
      'Forma de pago',
      'Actividad de WSFEX',
      'Fecha de pago',
      'Opcionales',
    ]);
    expect(list?.rows).toEqual([
      'Cliente — ACME LLC',
      'Domicilio — 123 Main St',
      expect.stringMatching(/^País de destino — ESTADOS UNIDOS/),
      'ID impositivo — 12-3456789',
      'Qué exportás — Servicios',
      expect.stringMatching(/^Moneda — Dólares/),
      'Cómo te pagan — En dólares',
      'Ítems — 1.500 USD (1 ítem)',
      'Forma de pago — Transferencia Internacional',
      'Actividad de WSFEX — 620100',
      'Fecha de pago — la del comprobante',
      'Opcionales — ninguno',
    ]);
    expect(list?.texts).toContain(INVOICE_HINT);
    expect(list?.texts).not.toContain(NOTE_HINT);
    expect(list?.texts).not.toContain(REPEAT_HINT);
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Forma de pago/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    // El tipo de cotizacion y la moneda no cambiaron: el aviso salio una sola vez, antes de editar.
    expect(fixedRateNotices()).toEqual(['Cotización: 1.174,60 por USD']);
    expect(requests).toHaveLength(2);
    expect(requests.at(-1)).toMatchObject({ Forma_pago: 'Pago anticipado', Moneda_ctz: 1174.6 });
  });

  it('criterio 2 y HE3: de dólares a euros pregunta el pago, muestra el aviso con EUR y vuelve a los ítems con el aviso de revisar los importes, conservándolos', async () => {
    const requests = await walk(
      [
        ...facturaE,
        EDIT,
        [WHAT_TO_EDIT, ['Moneda']],
        [/Moneda del comprobante/, 'Euros'],
        [/Cómo te pagan/, 'En euros'],
        ...KEEP_EXPORT_ITEMS,
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Moneda del comprobante/),
      expect.stringMatching(/^¿Cómo te pagan/),
      expect.stringMatching(/^Ítems de la factura de exportación E \(1\)/),
      expect.stringMatching(/^Importe total de la factura de exportación E: 1\.500 EUR \(1 ítem\)/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(fixedRateNotices()).toEqual(['Cotización: 1.174,60 por USD', 'Cotización: 1.350,25 por EUR']);
    expect(screens.transcript()).toMatch(/Cambiaste la moneda a EUR: revisá los importes de los ítems\./);
    expect(requests.at(-1)).toMatchObject({
      CanMisMonExt: 'S',
      Imp_total: 1500,
      Items: { Item: [expect.objectContaining({ Pro_ds: 'Consultoría de software', Pro_precio_uni: 1500 })] },
      Moneda_ctz: 1350.25,
      Moneda_Id: '060',
    });
  });

  it('criterio 3: de servicios a bienes pregunta cómo te pagan, la cotización (sin aviso fijo), el incoterm y los permisos, y la fecha de pago no va', async () => {
    const requests = await walk(
      [
        ...facturaE,
        EDIT,
        [WHAT_TO_EDIT, ['Qué exportás']],
        [/Qué exportás/, 'Bienes'],
        [/Cómo te pagan/, 'En pesos'],
        [/^Cotización de USD/, '1.180'],
        [/^Incoterm:/, 'FOB'],
        [/^Permisos de embarque/, ''],
        // Otra vez la lista, para ver como quedo "Cómo te pagan".
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(askedAfterEdit().slice(0, 7)).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Qué exportás/),
      expect.stringMatching(/^¿Cómo te pagan/),
      expect.stringMatching(/^Cotización de USD/),
      expect.stringMatching(/^Incoterm:/),
      expect.stringMatching(/^Permisos de embarque/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(editLists(screens)[1]?.rows).toEqual(
      expect.arrayContaining([
        'Qué exportás — Bienes',
        'Cómo te pagan — En pesos, cotización 1.180',
        'Incoterm — FOB',
        'Permisos de embarque — ninguno',
      ]),
    );
    expect(editLists(screens)[1]?.labels).not.toContain('Fecha de pago');
    expect(fixedRateNotices()).toEqual(['Cotización: 1.174,60 por USD']);
    expect(requests.at(-1)).toMatchObject({
      CanMisMonExt: 'N',
      Incoterms: 'FOB',
      Moneda_ctz: 1180,
      Permiso_existente: 'N',
      Tipo_expo: 1,
    });
    expect(requests.at(-1)).not.toHaveProperty('Fecha_pago');
  });

  it('criterio 4 y HE2: de un destino sin CUIT publicado a otro, "País de destino" vuelve a preguntar el CUIT del país con el elegido marcado', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de exportación E'],
        [/cliente del exterior/, 'Importadora Exemplo Ltda'],
        [/Domicilio/, 'Rua Exemplo 100, Sao Paulo'],
        [/País de destino/, 'BRASIL'],
        [/ARCA no tiene un CUIT publicado para BRASIL/, '55000002126'],
        [/ID impositivo/, ''],
        [/Qué exportás/, 'Servicios'],
        [/Moneda del comprobante/, 'Dólares'],
        [/Cómo te pagan/, 'En dólares'],
        ...singleExportItem('1.500'),
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, ''],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['País de destino']],
        [/País de destino/, 'CHILE'],
        // Enter: el CUIT elegido para BRASIL, que arranca marcado.
        [/ARCA no tiene un CUIT publicado para CHILE/, ''],
        NO_EMIT,
      ],
      exportInvoice,
    );

    const cuitQuestions = screens.script.chooseOrTypeStep.mock.calls.filter(([message]) =>
      /ARCA no tiene un CUIT publicado/.test(message),
    );

    expect(editLists(screens)[0]?.labels.filter((label) => /País|CUIT/.test(label))).toEqual(['País de destino']);
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^País de destino/),
      expect.stringMatching(/^ARCA no tiene un CUIT publicado para CHILE/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(cuitQuestions[1]?.[2]).toMatchObject({ previous: 55000002126 });
    expect(requests[0]).toMatchObject({ Cuit_pais_cliente: 55000002126, Dst_cmp: 203 });
    expect(requests.at(-1)).toMatchObject({ Cuit_pais_cliente: 55000002126, Dst_cmp: 208 });
  });

  it('HE2: a otro destino sin CUIT, sin el CUIT del país, vuelve a pedir el ID impositivo, que ahora es obligatorio', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de exportación E'],
        [/cliente del exterior/, 'Importadora Exemplo Ltda'],
        [/Domicilio/, 'Rua Exemplo 100, Sao Paulo'],
        [/País de destino/, 'BRASIL'],
        [/ARCA no tiene un CUIT publicado para BRASIL/, '55000002126'],
        [/ID impositivo/, ''],
        [/Qué exportás/, 'Servicios'],
        [/Moneda del comprobante/, 'Dólares'],
        [/Cómo te pagan/, 'En dólares'],
        ...singleExportItem('1.500'),
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, ''],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['País de destino']],
        [/País de destino/, 'CHILE'],
        [/ARCA no tiene un CUIT publicado para CHILE/, 'Sin CUIT del país (solo ID impositivo)'],
        [/^ID impositivo del cliente en su país \(sin CUIT del país, ARCA lo pide\)/, '76.123.456-7'],
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(requests.at(-1)).toMatchObject({ Dst_cmp: 208, Id_impositivo: '76.123.456-7' });
    expect(requests.at(-1)).not.toHaveProperty('Cuit_pais_cliente');
  });

  it('criterio 5: "Cliente", "Domicilio" e "ID impositivo" se editan por separado', async () => {
    const requests = await walk(
      [
        ...facturaE,
        EDIT,
        [WHAT_TO_EDIT, ['Cliente', 'ID impositivo']],
        [/cliente del exterior/, 'ACME Holdings LLC'],
        [/^ID impositivo/, '98-7654321'],
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/cliente del exterior/),
      expect.stringMatching(/^ID impositivo/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(typedAt(screens, /cliente del exterior/)).toEqual([undefined, 'ACME LLC']);
    expect(requests.at(-1)).toMatchObject({
      Cliente: 'ACME Holdings LLC',
      Domicilio_cliente: '123 Main St',
      Id_impositivo: '98-7654321',
    });
  });

  it('criterio 10: Esc en la primera pregunta editada reabre la lista con lo marcado, y Esc otra vez vuelve a "¿Emitimos?" sin consultar ARCA', async () => {
    const requests = await walk(
      [...facturaE, EDIT, [WHAT_TO_EDIT, ['Forma de pago']], [/^Forma de pago/, BACK], [WHAT_TO_EDIT, BACK], NO_EMIT],
      exportInvoice,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Forma de pago/),
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(editLists(screens).map(({ selected }) => selected)).toEqual([[], ['Forma de pago']]);
    // Una sola vista previa: la de antes de editar.
    expect(requests).toHaveLength(1);
  });

  it('D-E2: el opcional "CUIT del país" no queda al cambiar el destino a otro con CUIT publicado', async () => {
    const requests = await walk(
      [
        ...facturaEHastaItems,
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, ''],
        [/Fecha de pago/, ''],
        [/Agregamos/, ['CUIT del país']],
        [/^CUIT del país del cliente \(ESTADOS UNIDOS\)/, '55000002126'],
        EDIT,
        [WHAT_TO_EDIT, ['País de destino']],
        [/País de destino/, 'URUGUAY'],
        NO_EMIT,
      ],
      exportInvoice,
    );

    // Sin trabarse en la vista previa: el CUIT de ESTADOS UNIDOS se olvida y va el de la tabla para URUGUAY.
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^País de destino/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({ Cuit_pais_cliente: 55000003106, Dst_cmp: 225 });
  });

  it('D-E3: la descripción del incoterm escrita para FOB no queda al cambiar el incoterm', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de exportación E'],
        [/cliente del exterior/, 'ACME LLC'],
        [/Domicilio/, '123 Main St'],
        [/País de destino/, 'estados unidos'],
        [/ID impositivo/, '12-3456789'],
        [/Qué exportás/, 'Bienes'],
        [/Moneda del comprobante/, 'Dólares'],
        [/Cómo te pagan/, 'En dólares'],
        ...singleExportItem('2.000'),
        [/^Incoterm:/, 'FOB'],
        [/^Permisos de embarque/, ''],
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, ''],
        [/Agregamos/, ['Descripción del incoterm']],
        [/^Descripción del incoterm FOB/, 'FOB Buenos Aires'],
        EDIT,
        [WHAT_TO_EDIT, ['Incoterm']],
        [/^Incoterm:/, 'EXW'],
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(requests[0]).toMatchObject({ Incoterms: 'FOB', Incoterms_Ds: 'FOB Buenos Aires' });
    expect(requests.at(-1)).toMatchObject({ Incoterms: 'EXW', Incoterms_Ds: 'EXW' });
  });

  it('bienes cobrados en pesos: otra moneda vuelve a preguntar la cotización, que no queda con la escrita para la anterior', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de exportación E'],
        [/cliente del exterior/, 'ACME LLC'],
        [/Domicilio/, '123 Main St'],
        [/País de destino/, 'estados unidos'],
        [/ID impositivo/, '12-3456789'],
        [/Qué exportás/, 'Bienes'],
        [/Moneda del comprobante/, 'Dólares'],
        [/Cómo te pagan/, 'En pesos'],
        [/^Cotización de USD/, '1.180'],
        ...singleExportItem('2.000'),
        [/^Incoterm:/, 'FOB'],
        [/^Permisos de embarque/, ''],
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Moneda']],
        [/Moneda del comprobante/, 'Euros'],
        [/Cómo te pagan/, 'En pesos'],
        [/^Cotización de EUR/, '1.400'],
        ...KEEP_EXPORT_ITEMS,
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(askedAfterEdit().slice(0, 4)).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Moneda del comprobante/),
      expect.stringMatching(/^¿Cómo te pagan/),
      expect.stringMatching(/^Cotización de EUR/),
    ]);
    expect(requests[0]).toMatchObject({ Moneda_ctz: 1180, Moneda_Id: 'DOL' });
    expect(requests.at(-1)).toMatchObject({ CanMisMonExt: 'N', Moneda_ctz: 1400, Moneda_Id: '060' });
  });

  it('"Opcionales" nombra el idioma elegido con el nombre de la tabla de WSFEX', async () => {
    await walk(
      [
        ...facturaEHastaItems,
        [/Forma de pago/, ''],
        [/Actividad de WSFEX/, '620100'],
        [/Fecha de pago/, ''],
        [/Agregamos/, ['Idioma']],
        [/Idioma del comprobante/, 'Inglés'],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      exportInvoice,
    );

    expect(editLists(screens)[0]?.rows).toContain('Opcionales — Idioma: Inglés');
  });
});

/** La NC E sobre la 3-7 (servicios en dólares), en dólares, con el ítem a 500 (`nota-e/tipico`). */
const notaCreditoE = [
  [/Sobre qué comprobante/, 'Facturas'],
  [/Qué factura\?/, 'Factura de exportación E'],
  [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
  [/^Punto de venta:/, '3'],
  [/^Número:/, '7'],
  [/En qué moneda va la nota/, 'En USD'],
  ...noteExportItem('500'),
  [/Agregamos/, []],
] as const;

describe('"No, editar datos" en las notas E (TUI-29 PR 3)', () => {
  it('criterio 6: la lista no tiene la moneda ni el asociado y la ayuda es la de las notas; "Ítems" vuelve a la vista previa con los ítems nuevos', async () => {
    const requests = await walk(
      [...notaCreditoE, EDIT, [WHAT_TO_EDIT, ['Ítems']], ...noteExportItem('300'), NO_EMIT],
      exportCreditNote,
    );

    const [list] = editLists(screens);

    expect(list?.labels).toEqual(['Ítems', 'Opcionales']);
    expect(list?.rows).toContain('Ítems — 500 USD (1 ítem)');
    expect(list?.texts).toContain(NOTE_HINT);
    expect(list?.texts).not.toContain(INVOICE_HINT);
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Ítems de la nota de crédito de exportación E \(1\)/),
      expect.stringMatching(/^Descripción del ítem 1/),
      expect.stringMatching(/^Cantidad/),
      expect.stringMatching(/^Unidad/),
      expect.stringMatching(/^Importe en USD/),
      expect.stringMatching(/^Importe total/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(fixedRateNotices()).toEqual(['Cotización: 1.174,60 por USD']);
    expect(requests[0]).toMatchObject({ Imp_total: 500 });
    expect(requests.at(-1)).toMatchObject({ Imp_total: 300 });
  });

  it('criterio 6: sobre una factura E de bienes, "Cotización" y "Permisos de embarque" están en la lista', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura de exportación E'],
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '3'],
        [/^Número:/, '8'],
        [/En qué moneda va la nota/, 'En USD'],
        // En bienes la cotizacion se pregunta.
        [/^Cotización de USD/, '1.180'],
        ...noteExportItem('500'),
        [/^Permisos de embarque/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      exportCreditNote,
    );

    expect(editLists(screens)[0]?.labels).toEqual(['Cotización', 'Ítems', 'Permisos de embarque', 'Opcionales']);
    expect(editLists(screens)[0]?.rows).toContain('Cotización — 1.180');
  });

  it('sobre una factura E de bienes, sin tocar la cotización la fila dice que va la de la factura E', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura de exportación E'],
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '3'],
        [/^Número:/, '8'],
        [/En qué moneda va la nota/, 'En USD'],
        // La que propone, la de la factura: como el CLI sin `--cm`.
        [/^Cotización de USD \(la de la factura E es 1\.174,60\)/, '1174,60'],
        ...noteExportItem('500'),
        [/^Permisos de embarque/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      exportCreditNote,
    );

    expect(editLists(screens)[0]?.rows).toEqual(
      expect.arrayContaining(['Cotización — la de la factura E', 'Ítems — 500 USD (1 ítem)']),
    );
  });
});

describe('"No, editar datos" en Repetir E (TUI-29 PR 3)', () => {
  it('criterio 7 y HE1: de dólares a pesos en servicios, el aviso no se repite y la solicitud lleva cómo te pagan y la actividad preguntada', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000009'],
        ...KEEP_EXPORT_ITEMS,
        [/Cómo te pagan/, 'En dólares'],
        [/Actividad de WSFEX/, '620100'],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Cómo te pagan']],
        [/Cómo te pagan/, 'En pesos'],
        // Otra vez la lista, para ver como quedo "Cómo te pagan".
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      exportRepeat,
    );

    const [list, after] = editLists(screens);

    expect(list?.labels).toEqual(['Ítems', 'Cómo te pagan', 'Actividad de WSFEX', 'Fecha de pago', 'Opcionales']);
    expect(list?.rows).toEqual(
      expect.arrayContaining([
        'Ítems — 1.500 USD (1 ítem)',
        'Cómo te pagan — En dólares',
        'Actividad de WSFEX — 620100',
      ]),
    );
    expect(list?.texts).toContain(REPEAT_HINT);
    expect(list?.texts).not.toContain(INVOICE_HINT);
    expect(askedAfterEdit().slice(0, 3)).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Cómo te pagan/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(after?.rows).toContain('Cómo te pagan — En pesos, con la de aduana de ARCA');
    // Servicios en USD: la misma cotizacion fija antes y despues.
    expect(fixedRateNotices()).toEqual(['Cotización: 1.174,60 por USD']);
    expect(requests[0]).toMatchObject({ CanMisMonExt: 'S' });
    expect(requests.at(-1)).toMatchObject({
      Actividades: { Actividad: [{ Id: 620100 }] },
      CanMisMonExt: 'N',
      Moneda_ctz: 1174.6,
    });
  });

  it('HE1: bienes en dólares sin actividad, de dólares a pesos: pregunta la cotización y la actividad pasa sin pisar cómo te pagan', async () => {
    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000008'],
        ...KEEP_EXPORT_ITEMS,
        [/Cómo te pagan/, 'En dólares'],
        [/^Permisos de embarque/, ''],
        [/Actividad de WSFEX/, '620100'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Cómo te pagan']],
        [/Cómo te pagan/, 'En pesos'],
        [/^Cotización de USD/, '1.180'],
        NO_EMIT,
      ],
      exportRepeat,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Cómo te pagan/),
      expect.stringMatching(/^Cotización de USD/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({
      Actividades: { Actividad: [{ Id: 620100 }] },
      CanMisMonExt: 'N',
      Moneda_ctz: 1180,
      Tipo_expo: 1,
    });
  });
});

describe('la E, sus notas y Repetir E ofrecen "No, editar datos" (TUI-29 PR 3, criterio 11)', () => {
  // Reemplazan a los tres de `emission-edit.notes-repeat.test.ts` que fijaban que no se ofrecia (criterio 14 de PR 2b).
  const OFFERED = [
    [
      'Sí, emitir ahora',
      'Sí, emitir y generar el PDF',
      'No, programar para otro día',
      'No, editar datos',
      'No, dejar sin emitir',
    ],
  ];

  it('factura E', async () => {
    await walk([...facturaE, NO_EMIT], exportInvoice);

    expect(emissionChoices()).toEqual(OFFERED);
  });

  it('nota de crédito E', async () => {
    await walk([...notaCreditoE, NO_EMIT], exportCreditNote);

    expect(emissionChoices()).toEqual(OFFERED);
  });

  it('Repetir E', async () => {
    await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000007'],
        ...KEEP_EXPORT_ITEMS,
        [/Cómo te pagan/, 'En dólares'],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      exportRepeat,
    );

    expect(emissionChoices()).toEqual(OFFERED);
  });
});

describe('qué pasos de la E son datos editables y cuáles van juntos (TUI-29 PR 3, criterio 11)', () => {
  it('factura E: país y CUIT del país, y cómo te pagan y la cotización, son un dato cada par', async () => {
    await walk([...facturaE, NO_EMIT], exportInvoice);

    expect(stepIds('cliente', 'forma-pago')).toEqual([
      ['cliente', 'cliente'],
      ['domicilio', 'domicilio'],
      ['pais', 'destino'],
      ['cuit-pais', 'destino'],
      ['id-impositivo', 'id-impositivo'],
      ['tipo', 'tipo-exportacion'],
      ['moneda', 'moneda'],
      ['pago', 'pago'],
      ['cotizacion', 'pago'],
      ['items', 'items'],
      ['incoterm', 'incoterm'],
      ['permisos', 'permisos'],
      ['forma-pago', 'forma-pago'],
      ['actividad', 'actividad'],
      ['fecha-pago', 'fecha-pago'],
      ['opcionales', 'opcionales'],
    ]);
  });

  it('notas E: el asociado y la moneda no se editan', async () => {
    await walk([...notaCreditoE, NO_EMIT], exportCreditNote);

    expect(stepIds('factura', 'permisos')).toEqual([
      ['factura', undefined],
      ['moneda', undefined],
      ['cotizacion', 'cotizacion'],
      ['total-esperado', 'monto'],
      ['items', 'items'],
      ['permisos', 'permisos'],
      ['opcionales', 'opcionales'],
    ]);
  });

  it('Repetir E: el comprobante que se repite y el CUIT del país (del receptor copiado) no se editan', async () => {
    await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000007'],
        ...KEEP_EXPORT_ITEMS,
        [/Cómo te pagan/, 'En dólares'],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      exportRepeat,
    );

    expect(stepIds('factura', 'cuit-pais')).toEqual([
      ['factura', undefined],
      ['items', 'items'],
      ['pago', 'pago'],
      ['cotizacion', 'pago'],
      ['cuit-pais', undefined],
      ['permisos', 'permisos'],
      ['actividad', 'actividad'],
      ['fecha-pago', 'fecha-pago'],
      ['opcionales', 'opcionales'],
    ]);
  });
});
