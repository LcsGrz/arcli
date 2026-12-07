import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { runInvoiceFlow } from '../invoice.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EDIT,
  editLists,
  EMIT,
  emitted,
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
import { NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * TUI-29 PR 2b, tests primero: "No, editar datos" en "Emitir factura" y "Emitir recibo" (A, B y C, FCE y consumidor
 * final). Cada test recorre el flujo real con un guion estricto (cada pregunta, en orden) y mira lo que ve quien usa el
 * CLI (las preguntas, las filas de "¿Qué datos cambiamos?" y su linea de ayuda) y lo que recibe ARCA (la solicitud de
 * la vista previa y la emitida). Los golden `editar*.txt` se graban al implementar; aca van las aserciones del recorrido.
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

/** Las preguntas desde la primera "No, editar datos" (sin incluirla). */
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

const facturaC = [
  [/comprobante/, 'Factura C'],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Servicios'],
] as const;

describe('"No, editar datos" en la factura C (TUI-29 PR 2b)', () => {
  it('criterio 1: marca "Monto total", pregunta solo el monto (ya escrito), vuelve a la vista previa y emite el nuevo', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        ...facturaC,
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Monto total/, '2.000'],
        EMIT,
      ],
      session,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    // Arranca con lo respondido, como al volver con Esc.
    expect(typedAt(screens, /^Monto total/)[1]).toMatch(/^1\.?000$/);
    expect(editLists(screens)[0]?.rows).toEqual([
      'Receptor — Consumidor final',
      'Concepto — Servicios',
      'Monto total — $ 1.000',
      'Opcionales — ninguno',
    ]);
    // Una vista previa por recorrido: la ultima es la de 2.000, y eso es lo que llega a ARCA.
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 2000 });
    expect(emitted(session)).toEqual([expect.objectContaining({ ImpTotal: 2000 })]);
  });

  it('criterio 12: la línea de ayuda de la lista es la de la factura, no la de las notas ni la de Repetir', async () => {
    await walk(
      [...facturaC, [/Monto total/, '1.000'], [/Agregamos/, []], EDIT, [WHAT_TO_EDIT, BACK], NO_EMIT],
      approvingSession(),
    );

    const [list] = editLists(screens);

    expect(list?.texts).toContain(INVOICE_HINT);
    expect(list?.texts).not.toContain(NOTE_HINT);
    expect(list?.texts).not.toContain(REPEAT_HINT);
  });

  it('criterio 11: Esc en la primera pregunta editada reabre la lista con lo marcado, y Esc otra vez vuelve a "¿Emitimos?" sin consultar ARCA', async () => {
    const session = approvingSession();
    const requests = await walk(
      [
        ...facturaC,
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Monto total/, BACK],
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      session,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total/),
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(editLists(screens).map(({ selected }) => selected)).toEqual([[], ['Monto total']]);
    // Una sola vista previa: la de antes de editar, que se vuelve a mostrar sin consultar ARCA otra vez.
    expect(requests).toHaveLength(1);
    expect(emitted(session)).toEqual([]);
  });

  it('D1: con el período del servicio marcado, pasar el concepto a productos no traba la vista previa ni lleva el período', async () => {
    const requests = await walk(
      [
        ...facturaC,
        [/Monto total/, '1.000'],
        [/Agregamos/, ['Período del servicio']],
        [/Servicio desde/, '01/11/2026'],
        [/Servicio hasta/, '15/11/2026'],
        EDIT,
        [WHAT_TO_EDIT, ['Concepto']],
        [/Qué estás facturando/, 'Productos'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(requests.at(-1)).toMatchObject({ Concepto: 1 });
    // Como cualquier factura de productos: sin fechas de servicio (la solicitud las lleva en `null`).
    expect(requests.at(-1)?.FchServDesde ?? undefined).toBeUndefined();
  });
});

const facturaA = [
  [/comprobante/, 'Factura A'],
  [/A quién/, 'Con CUIT'],
  [/CUIT del receptor/, '30-70996581-2'],
  [/Condición frente al IVA/, 'Responsable inscripto'],
  [/Qué estás facturando/, 'Productos y servicios'],
  [/Monto total/, '1.210'],
  [/Agregamos/, []],
] as const;

describe('"No, editar datos" en la factura A con el padrón (TUI-29 PR 2b)', () => {
  it('criterio 2: editar "Receptor" con otro CUIT vuelve a consultar el padrón y pregunta la condición frente al IVA', async () => {
    const { getTaxpayerDetails, session } = padronSession();
    const requests = await walk(
      [
        ...facturaA,
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '20-20179706-4'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        NO_EMIT,
      ],
      session,
    );

    expect(editLists(screens)[0]?.rows).toContain('Receptor — CUIT 30-70996581-2');
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿A quién/),
      expect.stringMatching(/^CUIT del receptor/),
      expect.stringMatching(/^Condición frente al IVA de PRUEBA 20201797064 SA/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(getTaxpayerDetails.mock.calls).toEqual([[30709965812], [20201797064]]);
    expect(requests.at(-1)).toMatchObject({ DocNro: 20201797064, DocTipo: 80 });
  });

  it('criterio 2: editar solo "Concepto" no vuelve a consultar el padrón', async () => {
    const { getTaxpayerDetails, session } = padronSession();
    const requests = await walk(
      [...facturaA, EDIT, [WHAT_TO_EDIT, ['Concepto']], [/Qué estás facturando/, 'Servicios'], NO_EMIT],
      session,
    );

    expect(getTaxpayerDetails).toHaveBeenCalledOnce();
    expect(requests.at(-1)).toMatchObject({ Concepto: 2, DocNro: 30709965812 });
  });

  it('padrón guardado: editar "Condición frente al IVA" con el mismo CUIT la pregunta sin volver a consultar', async () => {
    const { getTaxpayerDetails, session } = padronSession();

    await walk(
      [
        ...facturaA,
        EDIT,
        [WHAT_TO_EDIT, ['Condición frente al IVA']],
        [/Condición frente al IVA de PRUEBA 30709965812 SA/, 'Responsable inscripto'],
        NO_EMIT,
      ],
      session,
    );

    expect(getTaxpayerDetails).toHaveBeenCalledOnce();
  });

  it('padrón guardado: volver con Esc a la condición frente al IVA no vuelve a consultar el mismo CUIT', async () => {
    const { getTaxpayerDetails, session } = padronSession();

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, BACK],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      session,
    );

    expect(getTaxpayerDetails).toHaveBeenCalledOnce();
  });

  it('una consulta del padrón que falló no se guarda: al volver se intenta de nuevo', async () => {
    const { getTaxpayerDetails, session } = padronSession();

    getTaxpayerDetails.mockRejectedValueOnce(new Error('ECONNRESET'));

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA del receptor/, 'Responsable inscripto'],
        [/Qué estás facturando/, BACK],
        [/Condición frente al IVA de PRUEBA 30709965812 SA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      session,
    );

    expect(getTaxpayerDetails).toHaveBeenCalledTimes(2);
  });
});

describe('"No, editar datos" con el consumidor final (TUI-29 PR 2b)', () => {
  it('criterio 3: un monto que cruza el tope de la RG 5700 pide el documento una sola vez y la emisión lo lleva', async () => {
    const session = approvingSession();

    await walk(
      [
        [/comprobante/, 'Factura B'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '50.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Monto total/, '12.000.000'],
        [/Documento del consumidor final/, 'CUIL'],
        [/CUIL del consumidor final/, '20-30123456-3'],
        EMIT,
        // Con documento, se ofrece guardarlo como cliente (CLIENTES-1 PR 5).
        [/^¿Guardamos a CUIL 20-30123456-3 como cliente para la próxima\?/, 'No'],
      ],
      session,
    );

    expect(askedAfterEdit().filter((message) => /^Documento del consumidor final/.test(message))).toHaveLength(1);
    expect(emitted(session)).toEqual([
      expect.objectContaining({ DocNro: 20301234563, DocTipo: 86, ImpTotal: 12000000 }),
    ]);
  });

  it('editar "Datos del consumidor final" pedidos desde el tope pregunta el documento, y la fila sigue en la lista después', async () => {
    const requests = await walk(
      [
        ...facturaC,
        [/Monto total/, '12.000.000'],
        [/Documento del consumidor final/, 'CUIL'],
        [/CUIL del consumidor final/, '20-30123456-3'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      approvingSession(),
    );

    const lists = editLists(screens);

    expect(lists.map(({ labels }) => labels.includes('Datos del consumidor final'))).toEqual([true, true]);
    expect(requests.at(-1)).toMatchObject({ DocNro: 30123456, DocTipo: 96 });
  });

  it('editar "Datos del consumidor final" pedidos al final (en dólares por encima del tope) pregunta el documento', async () => {
    const requests = await walk(
      [
        ...facturaC,
        // En dólares (la moneda de la config), el total en pesos sale de la cotización oficial: recién al final.
        [/Monto total en USD/, '10.000'],
        [/Agregamos/, []],
        [/Documento del consumidor final/, 'CUIL'],
        [/CUIL del consumidor final/, '20-30123456-3'],
        EDIT,
        [WHAT_TO_EDIT, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      approvingSession({ monedaPorDefecto: 'USD' }),
    );

    expect(editLists(screens).map(({ labels }) => labels.includes('Datos del consumidor final'))).toEqual([true, true]);
    expect(requests.at(-1)).toMatchObject({ DocNro: 30123456, DocTipo: 96, MonId: 'DOL' });
  });
});

describe('el consumidor final cargado como opcional que pasa a obligatorio al editar (TUI-29 PR 2b, revisión)', () => {
  /** Las filas de cada "¿Qué datos cambiamos?" que se abrió. */
  const rowsOf = () => editLists(screens).map(({ rows }) => rows);

  it('en pesos: el monto nuevo por encima del tope pide el documento ya escrito, que queda como su propia fila', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura B'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '50.000'],
        [/Agregamos/, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Monto total/, '12.000.000'],
        // Desde el tope es obligatorio (`cf:*`): se pide con el aviso, ya escrito.
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EDIT,
        [WHAT_TO_EDIT, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'CUIL'],
        [/CUIL del consumidor final/, '20-30123456-3'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    const [first, second] = rowsOf();

    expect(first).toContain('Opcionales — Datos del consumidor final: DNI 30.123.456');
    // Ya obligatorio, tiene su fila: "Opcionales" no lo repite.
    expect(second).toEqual(
      expect.arrayContaining(['Datos del consumidor final — DNI 30.123.456', 'Opcionales — ninguno']),
    );
    expect(typedAt(screens, /^DNI del consumidor final/)).toEqual([undefined, '30123456']);
    expect(requests.at(-2)).toMatchObject({ DocNro: 30123456, DocTipo: 96, ImpTotal: 12000000 });
    expect(requests.at(-1)).toMatchObject({ DocNro: 20301234563, DocTipo: 86, ImpTotal: 12000000 });
  });

  it('en dólares (cf-final): el documento sigue en "Opcionales", con su valor, y se edita desde ahí ya escrito', async () => {
    const requests = await walk(
      [
        ...facturaC,
        [/Monto total en USD/, '1.000'],
        [/Agregamos/, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        // Por encima del tope con la cotización oficial, pero ya está cargado: `cf-final:*` no lo pide de nuevo.
        [/Monto total en USD/, '10.000'],
        EDIT,
        [WHAT_TO_EDIT, ['Opcionales']],
        [/Agregamos/, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.457'],
        NO_EMIT,
      ],
      approvingSession({ monedaPorDefecto: 'USD' }),
    );

    const [, second] = rowsOf();

    expect(second).toContain('Opcionales — Datos del consumidor final: DNI 30.123.456');
    expect(second?.filter((row) => row.includes('DNI'))).toHaveLength(1);
    expect(typedAt(screens, /^DNI del consumidor final/)).toEqual([undefined, '30123456']);
    expect(requests.at(-2)).toMatchObject({ DocNro: 30123456, DocTipo: 96, ImpTotal: 10000, MonId: 'DOL' });
    expect(requests.at(-1)).toMatchObject({ DocNro: 30123457, DocTipo: 96, MonId: 'DOL' });
  });
});

describe('"No, editar datos" en la FCE y el recibo (TUI-29 PR 2b)', () => {
  it('criterio 4: "CBU y alias" pregunta los dos, ya escritos, y la solicitud lleva el alias nuevo', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '6.050.000'],
        [/CBU del emisor/, '0170099220000067797370'],
        [/Alias del CBU/, 'emisor.prueba.cbu'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['CBU y alias']],
        [/CBU del emisor/, '0170099220000067797370'],
        [/Alias del CBU/, 'otro.alias.prueba'],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(editLists(screens)[0]?.rows).toContain('CBU y alias — 0170099220000067797370 (emisor.prueba.cbu)');
    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^CBU del emisor/),
      expect.stringMatching(/^Alias del CBU/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(typedAt(screens, /^CBU del emisor/)[1]).toBe('0170099220000067797370');
    expect(requests.at(-1)?.Opcionales).toContainEqual({ Id: '2102', Valor: 'otro.alias.prueba' });
  });

  it('criterio 5: en el recibo, "Concepto" pregunta solo el concepto y la solicitud lleva el nuevo', async () => {
    const requests = await walk(
      [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '2.500'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Concepto']],
        [/Qué estás cobrando/, 'Productos'],
        NO_EMIT,
      ],
      approvingSession(),
      true,
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Qué estás cobrando/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(editLists(screens)[0]?.texts).toContain(INVOICE_HINT);
    expect(requests.at(-1)).toMatchObject({ Concepto: 1, ImpTotal: 2500 });
  });
});

describe('el valor de cada fila de "¿Qué datos cambiamos?" (TUI-29 PR 2b, mutantes)', () => {
  it('"CBU y alias" sin alias muestra solo el CBU', async () => {
    await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '6.050.000'],
        [/CBU del emisor/, '0170099220000067797370'],
        [/Alias del CBU/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(editLists(screens)[0]?.rows).toContain('CBU y alias — 0170099220000067797370');
  });

  it('"Monto total" en la moneda de la config la nombra', async () => {
    await walk(
      [...facturaC, [/Monto total en USD/, '1.000'], [/Agregamos/, []], EDIT, [WHAT_TO_EDIT, BACK], NO_EMIT],
      approvingSession({ monedaPorDefecto: 'USD' }),
    );

    expect(editLists(screens)[0]?.rows).toContain('Monto total — 1.000 USD');
  });

  it('un monto nuevo menor que el exento vuelve al exento sin volver a preguntar la moneda, que queda como estaba', async () => {
    const requests = await walk(
      [
        [/comprobante/, 'Factura B'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total en USD/, '1.000'],
        [/Agregamos/, ['Moneda extranjera', 'Importe exento o no gravado']],
        [/Moneda del comprobante/, 'Dólares'],
        [/Cómo te pagan/, 'En dólares'],
        [/Parte exenta/, '500'],
        [/Parte no gravada/, ''],
        EDIT,
        [WHAT_TO_EDIT, ['Monto total']],
        [/Monto total en USD/, '100'],
        // `finalize` (exento mayor que el total) retoma en el exento: la moneda y como te pagan pasan sin preguntar.
        [/Parte exenta/, '50'],
        [/Parte no gravada/, ''],
        NO_EMIT,
      ],
      approvingSession({ monedaPorDefecto: 'USD' }),
    );

    expect(askedAfterEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total en USD/),
      expect.stringMatching(/^Parte exenta/),
      expect.stringMatching(/^Parte no gravada/),
      expect.stringMatching(/^¿Emitimos/),
    ]);
    expect(requests.at(-1)).toMatchObject({ CanMisMonExt: 'S', ImpOpEx: 50, ImpTotal: 100, MonId: 'DOL' });
  });

  it('"Opcionales" con dos aplicados los separa con "; "', async () => {
    await walk(
      [
        ...facturaC,
        [/Monto total/, '1.000'],
        [/Agregamos/, ['Período del servicio', 'Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        [/Servicio desde/, '01/11/2026'],
        [/Servicio hasta/, '15/11/2026'],
        EDIT,
        [WHAT_TO_EDIT, BACK],
        NO_EMIT,
      ],
      approvingSession(),
    );

    expect(editLists(screens)[0]?.rows).toContain(
      'Opcionales — Datos del consumidor final: DNI 30.123.456; Período del servicio: 01/11/2026 al 15/11/2026',
    );
  });
});
