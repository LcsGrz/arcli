import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession, createExportGateway, NOW } from './screens.fixtures';
import { editing, KEEP, type ScriptedAnswer } from './script';

/**
 * Golden de pantallas de "No, editar datos" en "¿Emitimos?" (TUI-29 PR 2b): factura, recibo, FCE y consumidor final,
 * notas y "Repetir" (A, B y C), y la factura E, sus notas y "Repetir" E (PR 3). Cada uno edita un dato y vuelve a la
 * vista previa; `factura-c/editar-volver` y `factura-e/editar-volver` vuelven con Esc desde la primera pregunta
 * editada. Mismo mecanismo que `screens.golden.test.ts` (ver `screens.ts`): van aparte porque ese archivo ya pasa el
 * largo maximo.
 */

// Las fechas se calculan en hora local: la de Argentina, para que el golden sea el mismo en cualquier equipo o CI.
const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);
const savedConfig = vi.fn();

// "(nuevo)" depende de la version: fija, para que el golden no cambie con cada release.
vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));

// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../../../modules/interactive/equivalent-command', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/interactive/equivalent-command')>();

  return {
    ...actual,
    buildEquivalentCommand: (...args: Parameters<typeof actual.buildEquivalentCommand>) => {
      const command = actual.buildEquivalentCommand(...args);

      screens.section('comando equivalente', command);

      return command;
    },
  };
});

vi.mock('../../../modules/interactive/export-equivalent-command', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/interactive/export-equivalent-command')>();

  return {
    ...actual,
    buildExportEquivalentCommand: (...args: Parameters<typeof actual.buildExportEquivalentCommand>) => {
      const command = actual.buildExportEquivalentCommand(...args);

      screens.section('comando equivalente', command);

      return command;
    },
  };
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
    public changeValues({ set }: { set: ReadonlyArray<readonly [string, string]> }) {
      set.forEach(([key, value]) => savedConfig(key, value));
    }
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const NO_EMIT = [/Emitimos/, 'No, dejar sin emitir'] as const;
const EDIT = [/Emitimos/, 'No, editar datos'] as const;
const WHAT_TO_EDIT = /^¿Qué datos cambiamos\?/;

interface GoldenOptions {
  readonly config?: Record<string, unknown>;
  /** El flujo; por defecto, "Emitir factura". */
  readonly run?: (session: InteractiveSession) => Promise<unknown>;
  /** La sesion, si no es la de siempre (por ejemplo, con el padron). */
  readonly session?: (base: InteractiveSession) => InteractiveSession;
}

async function golden(name: string, steps: Steps, options: GoldenOptions = {}) {
  const run = options.run ?? ((session: InteractiveSession) => runInvoiceFlow(session));
  const base = createBillingSession(options.config);

  screens = createScreens(steps);
  await recordFlow(screens, () => run(options.session ? options.session(base) : base));
  await expectScreens(screens, name);
}

const receipt = { run: (session: InteractiveSession) => runInvoiceFlow(session, true) };
const creditNote = { run: (session: InteractiveSession) => runNoteFlow(session, 'credito') };
const repeat = { run: runRepeatFlow };

/** El padron de prueba: cada CUIT es una sociedad inscripta en IVA, con un nombre ficticio. */
const withPadron = (base: InteractiveSession): InteractiveSession => ({
  ...base,
  arca: {
    registerInscriptionProofService: {
      getTaxpayerDetails: async (cuit: number) => ({
        datosGenerales: { estadoClave: 'ACTIVO', razonSocial: `PRUEBA ${cuit} SA`, tipoPersona: 'JURIDICA' },
        datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
      }),
    },
  } as never,
});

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
  savedConfig.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const facturaC = [
  [/comprobante/, 'Factura C'],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Servicios'],
  [/Monto total/, '1.000'],
  [/Agregamos/, []],
] as const;

describe('golden de "No, editar datos": factura, recibo y FCE', () => {
  it('criterio 1: factura C, edita el monto y vuelve a la vista previa', () =>
    golden('factura-c/editar', [
      ...facturaC,
      EDIT,
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '2.000'],
      NO_EMIT,
    ]));

  it('criterio 11: Esc en la primera pregunta editada reabre la lista, y Esc otra vez vuelve a "¿Emitimos?"', () =>
    golden('factura-c/editar-volver', [
      ...facturaC,
      EDIT,
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, BACK],
      [WHAT_TO_EDIT, BACK],
      NO_EMIT,
    ]));

  it('criterio 2: factura A, otro CUIT en el receptor vuelve a consultar el padrón', () =>
    golden(
      'factura-a/editar-receptor',
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Productos y servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '20-20179706-4'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        NO_EMIT,
      ],
      { config: { consultarPadron: true }, session: withPadron },
    ));

  it('criterio 3: factura B, un monto que cruza el tope pide el documento una vez', () =>
    golden('consumidor-final/editar', [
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
      NO_EMIT,
    ]));

  it('criterio 4: FCE, "CBU y alias" pregunta los dos', () =>
    golden('fce/editar', [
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
    ]));

  it('criterio 5: recibo C, edita el concepto', () =>
    golden(
      'recibo/editar',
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
      receipt,
    ));
});

describe('golden de "No, editar datos": notas', () => {
  it('criterio 6: nota de crédito sobre una factura, de anular el total a parcial', () =>
    golden(
      'nota-credito/editar',
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura C/, '00003-00000014'],
        [/Total o parcial/, 'Anular el total'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Monto de la nota de crédito']],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '50.000'],
        NO_EMIT,
      ],
      creditNote,
    ));

  it('criterio 7: nota por período, "Período asociado" pregunta desde y hasta', () =>
    golden(
      'nota-periodo/editar',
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
      creditNote,
    ));
});

describe('golden de "No, editar datos": Repetir', () => {
  it('criterio 8: en pesos, edita el período del servicio', () =>
    golden(
      'repetir-pesos/editar',
      [
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000014'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Período del servicio']],
        [/Período del servicio/, 'El mes pasado'],
        NO_EMIT,
      ],
      repeat,
    ));

  it('criterio 9: en moneda extranjera, edita cómo te pagan', () =>
    golden(
      'repetir-moneda-extranjera/editar',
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
      repeat,
    ));
});

/** `factura-e/tipico` hasta "¿Emitimos?": servicios en dólares cobrados en dólares, a ESTADOS UNIDOS. */
const facturaE = [
  [/comprobante/, 'Factura de exportación E'],
  [/cliente del exterior/, 'ACME LLC'],
  [/Domicilio/, '123 Main St'],
  [/País de destino/, 'estados unidos'],
  [/ID impositivo/, '12-3456789'],
  [/Qué exportás/, 'Servicios'],
  [/Moneda del comprobante/, 'Dólares'],
  [/Cómo te pagan/, 'En dólares'],
  [/Descripción del ítem 1/, 'Consultoría de software'],
  [/Cantidad/, KEEP],
  [/Unidad/, 'unidades'],
  [/^(?:Importe|Precio unitario) en USD/, '1.500'],
  [/Descripción del ítem 2/, KEEP],
  [/Importe total/, 'Confirmar'],
  [/Forma de pago/, ''],
  [/Actividad de WSFEX/, '620100'],
  [/Fecha de pago/, ''],
  [/Agregamos/, []],
] as const;

describe('golden de "No, editar datos": factura E (TUI-29 PR 3)', () => {
  it('criterio 1: edita la forma de pago, sin repetir el aviso de la cotización', () =>
    golden('factura-e/editar', [
      ...facturaE,
      EDIT,
      [WHAT_TO_EDIT, ['Forma de pago']],
      [/^Forma de pago/, 'Pago anticipado'],
      NO_EMIT,
    ]));

  it('criterio 2: de dólares a euros, con el aviso de la cotización en EUR y el de revisar los importes', () =>
    golden('factura-e/editar-moneda', [
      ...facturaE,
      EDIT,
      [WHAT_TO_EDIT, ['Moneda']],
      [/Moneda del comprobante/, 'Euros'],
      [/Cómo te pagan/, 'En euros'],
      [/^Ítems de .*: modificá o eliminá ítems/, editing({})],
      [/Importe total/, 'Confirmar'],
      NO_EMIT,
    ]));

  it('criterio 3: de servicios a bienes, pregunta cómo te pagan, la cotización, el incoterm y los permisos', () =>
    golden('factura-e/editar-tipo', [
      ...facturaE,
      EDIT,
      [WHAT_TO_EDIT, ['Qué exportás']],
      [/Qué exportás/, 'Bienes'],
      [/Cómo te pagan/, 'En pesos'],
      [/^Cotización de USD/, '1.180'],
      [/^Incoterm:/, 'FOB'],
      [/^Permisos de embarque/, ''],
      NO_EMIT,
    ]));

  it('criterio 10: Esc en la primera pregunta editada reabre la lista, y Esc otra vez vuelve a "¿Emitimos?"', () =>
    golden('factura-e/editar-volver', [
      ...facturaE,
      EDIT,
      [WHAT_TO_EDIT, ['Forma de pago']],
      [/^Forma de pago/, BACK],
      [WHAT_TO_EDIT, BACK],
      NO_EMIT,
    ]));
});

/** Modifica el renglón que viene del asociado con otro precio, y confirma el total. */
const exportNoteItem = (price: string) =>
  [
    [/^Ítems de .*: modificá o eliminá ítems/, editing({ edit: ['Según detalle'] })],
    [/Descripción del ítem 1/, KEEP],
    [/Cantidad/, KEEP],
    [/Unidad/, 'unidades'],
    [/^(?:Importe|Precio unitario) en USD/, price],
    [/Importe total/, 'Confirmar'],
  ] as const;

describe('golden de "No, editar datos": notas E (TUI-29 PR 3)', () => {
  it('criterio 6: NC E sobre la factura E, edita los ítems y vuelve a la vista previa con la ayuda del asociado', () =>
    golden(
      'nota-e/editar',
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura de exportación E'],
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '3'],
        [/^Número:/, '7'],
        [/En qué moneda va la nota/, 'En USD'],
        ...exportNoteItem('500'),
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Ítems']],
        ...exportNoteItem('300'),
        NO_EMIT,
      ],
      creditNote,
    ));
});

describe('golden de "No, editar datos": Repetir E (TUI-29 PR 3)', () => {
  it('criterio 7: servicios en dólares, de dólares a pesos sin repetir el aviso de la cotización, con la ayuda de Repetir', () =>
    golden(
      'repetir-e/editar',
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000007'],
        [/^Ítems de .*: modificá o eliminá ítems/, editing({})],
        [/Importe total/, 'Confirmar'],
        [/Cómo te pagan/, 'En dólares'],
        [/Fecha de pago/, ''],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Cómo te pagan']],
        [/Cómo te pagan/, 'En pesos'],
        NO_EMIT,
      ],
      repeat,
    ));
});
