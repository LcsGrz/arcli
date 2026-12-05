import { existsSync, readFileSync, rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClientStore } from '../../../modules/clients/client-store';
import { resolveConfigLocation } from '../../../modules/config/config.service';
import { BACK } from '../../../modules/interactive/wizard';
import { billingAnswer } from '../../../testing/arca-answers';
import { stripAnsi } from '../../../ui';
import { dataDirectory } from '../../data-directory';
import { promptCancellation } from '../../prompt-cancellation';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { offerPdf } from '../pdf.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import { approvingSession, EMIT, emitted, NO_EMIT, recordRequests } from './emission-edit.harness';
import {
  ACME,
  COOP,
  damageClientsBase,
  emittedRecord,
  occurrences,
  removeLocalData,
  savedClient,
  savedClientByDocument,
  seedClients,
  UNREADABLE_CLIENTS,
} from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * CLIENTES-1 PR 5 (docs/backlog/diseno-clientes-1-5.md §1, criterios 11 a 16 del plan): después de
 * emitir con CAE y del PDF, con el receptor escrito a mano y no guardado, el asistente pregunta "¿Guardamos a <nombre>
 * como cliente para la próxima?" (Sí, guardarlo / No / No volver a preguntar), antes de ofrecer el CBU. El flujo real
 * con un guion estricto, la base de clientes de verdad en la carpeta de datos del test y la config de verdad (la del
 * setup aislado), para ver lo que deja "No volver a preguntar".
 *
 * Lo que el diseño no fija y estos tests suponen:
 * - La pregunta es de una sola elección (`chooseOne`, `chooseStep` o `confirm` con tres opciones: el guion las atiende
 *   igual) y el alias se pregunta con un texto que nombra "alias", arrancando con el propuesto (como Agregar del PR 4).
 * - El nombre del receptor sale del padrón ya consultado (`padronSession` con un nombre ficticio): el PDF no se genera
 *   en estos tests (`offerPdf` falso), así que el nombre escrito en el PDF no se prueba acá.
 * - El aviso de un guardado que falla dice "no se pudo guardar"; "Guardado: …" es una línea de la salida.
 * - Los "No pregunta si…" pasan hoy (todavía no se pregunta nunca): son guardas para que la implementación no pregunte
 *   de más. Cada uno llega al final del flujo con CAE, así que no pasan por cortarse antes.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

/** La pregunta en la que el guion simula Ctrl+C, y las veces que se abrió. */
const cancel = vi.hoisted(() => ({ asked: [] as string[], at: undefined as RegExp | undefined }));
/** `create` del store de clientes, que falla si el test lo pide. */
const faults = vi.hoisted(() => ({ create: false }));

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

/** Ctrl+C en la pregunta de `cancel.at`; las demás, al guion. */
function cancellable<A extends readonly unknown[], R>(ask: (...args: A) => Promise<R>) {
  return (...args: A): Promise<R> => {
    const message = String(args[0]);

    if (cancel.at?.test(message)) {
      cancel.asked.push(message);

      return Promise.reject(promptCancellation());
    }

    return ask(...args);
  };
}

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askText: (message: string, options: { defaultValue?: string; hint?: string; validate?: never } = {}) =>
    screens.prompts.askTextStep(message, {
      hint: options.hint,
      previousAnswer: options.defaultValue,
      validate: options.validate,
    }),
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  chooseOne: cancellable((...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args)),
  chooseStep: cancellable((...args: Parameters<typeof screens.prompts.chooseStep>) =>
    screens.prompts.chooseStep(...args),
  ),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: cancellable((...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args)),
  editRowsStep: (...args: Parameters<typeof screens.prompts.editRowsStep>) => screens.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

// El PDF no se genera: se mira cuándo se ofreció.
vi.mock('../pdf.flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pdf.flow')>()),
  offerPdf: vi.fn(async () => undefined),
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]): ClientStore => {
      const store = actual.openSqliteClientStore(options);

      return {
        ...store,
        create: (data) => (faults.create ? Promise.reject(new Error('database is locked')) : store.create(data)),
      };
    },
  };
});

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** El CAE con que aprueba `approvingSession`. */
const CAE = '86400940834693';
/** La pregunta nueva, con cualquier nombre. */
const SAVE_QUESTION = /como cliente para la próxima\?/;
/** La pregunta nueva, con el nombre que dio el padrón. */
const SAVE_ACME = /^¿Guardamos a ACME S\.A\. como cliente para la próxima\?/;
const ALIAS = /alias/i;
/** El CUIT de ACME, como se escribe. */
const ACME_CUIT = '30-71222222-7';

let errors = '';

/** Corre el flujo con el guion y devuelve lo que se armó para ARCA; afirma que no quedaron respuestas sin usar. */
async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const invoice = (session: InteractiveSession) => () => runInvoiceFlow(session);

/** Si se preguntó por guardar el receptor como cliente (también si se cortó con Ctrl+C). */
const askedToSave = () => [...screens.asked, ...cancel.asked].some((message) => SAVE_QUESTION.test(message));

/** Lo escrito en la terminal y en stderr, sin color. */
const written = () => stripAnsi(screens.transcript() + errors);

/** Las opciones de la pregunta nueva, sin color. */
function saveOptions(): string[] {
  const call = screens.script.chooseStep.mock.calls.find(([message]) => SAVE_QUESTION.test(message));

  return (call?.[1] ?? []).flatMap((choice) =>
    'name' in choice && typeof choice.name === 'string' ? [stripAnsi(choice.name)] : [],
  );
}

/** Con qué arrancó escrita cada pregunta del alias. */
const aliasStartedWith = () =>
  screens.script.askTextStep.mock.calls
    .filter(([message]) => ALIAS.test(message))
    .map(([, options]) => options?.previousAnswer);

/** La config guardada, como la deja `config establecer`. */
function storedConfig(): Record<string, unknown> {
  const { configPath } = resolveConfigLocation({ cwd: dataDirectory() });

  return existsSync(configPath) ? (JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>) : {};
}

/** La sesión que aprueba con el padrón de prueba: cada CUIT es ACME S.A., responsable inscripta. */
function padronSession(config: Record<string, unknown> = {}): InteractiveSession {
  const getTaxpayerDetails = vi.fn(async () => ({
    datosGenerales: {
      domicilioFiscal: { codPostal: '1425', descripcionProvincia: 'CABA', direccion: 'AV SIEMPRE VIVA 742' },
      estadoClave: 'ACTIVO',
      razonSocial: 'ACME S.A.',
      tipoPersona: 'JURIDICA',
    },
    datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
  }));

  return {
    ...approvingSession({ consultarPadron: true, ...config }),
    arca: { registerInscriptionProofService: { getTaxpayerDetails } } as never,
  };
}

/** Factura A a ACME escrita a mano, hasta "¿Emitimos?". */
const TYPED_ACME_INVOICE: Steps = [
  [/comprobante/, 'Factura A'],
  [/A quién/, 'Con CUIT'],
  [/CUIT del receptor/, ACME_CUIT],
  [/Condición frente al IVA/, 'Responsable inscripto'],
  [/Qué estás facturando/, 'Productos y servicios'],
  [/Monto total/, '1.210'],
  [/Agregamos/, []],
];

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
  removeLocalData();
  rmSync(resolveConfigLocation({ cwd: dataDirectory() }).configPath, { force: true });
  errors = '';
  cancel.at = undefined;
  cancel.asked = [];
  faults.create = false;
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    errors += String(chunk);

    return true;
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(offerPdf).mockClear();
});

describe('guarda: la factura a mano emite y sigue como antes', () => {
  it('la FCE A a ACME con el padrón emite, y después ofrece guardar el CBU', async () => {
    const session = padronSession();

    await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/Condición frente al IVA de ACME S\.A\./, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '5000000'],
        [/^CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        [/Agregamos/, []],
        EMIT,
        [SAVE_ACME, 'No'],
        [/Guardamos el CBU/, 'No'],
      ],
      invoice(session),
    );

    expect(emitted(session)).toHaveLength(1);
  });
});

describe('"¿Guardamos a … como cliente?" después de emitir (CLIENTES-1 PR 5)', () => {
  it('criterio 11: con CAE, después del PDF y antes del CBU, con Sí, guardarlo / No / No volver a preguntar', async () => {
    const session = padronSession();

    await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '5000000'],
        [/^CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        [/Agregamos/, []],
        EMIT,
        [SAVE_ACME, 'No'],
        [/Guardamos el CBU/, 'No'],
      ],
      invoice(session),
    );

    const question = screens.script.chooseStep.mock.calls.findIndex(([message]) => SAVE_QUESTION.test(message));

    expect(saveOptions()).toEqual(['Sí, guardarlo', 'No', 'No volver a preguntar']);
    expect(vi.mocked(offerPdf).mock.invocationCallOrder[0]).toBeLessThan(
      screens.script.chooseStep.mock.invocationCallOrder[question]!,
    );
    expect(await savedClientByDocument('30712222227')).toBeUndefined();
  });

  it('criterio 12: "Sí": alias propuesto desde el nombre, "Guardado: …", y lo emitido vinculado y con último uso', async () => {
    await walk(
      [...TYPED_ACME_INVOICE, EMIT, [SAVE_ACME, 'Sí, guardarlo'], [ALIAS, 'acme-sa']],
      invoice(padronSession()),
    );

    const client = await savedClient('acme-sa');

    expect(aliasStartedWith()).toEqual(['acme-sa']);
    expect(client).toMatchObject({
      condicionIva: 1,
      nombre: 'ACME S.A.',
      numeroDocumento: '30712222227',
      tipoDocumento: 80,
    });
    expect(written()).toContain('Guardado: ACME S.A. (acme-sa)');
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
    expect(client?.lastUsedAt).toBeDefined();
  });

  it('el nombre y el domicilio escritos en el PDF pisan los del padrón', async () => {
    vi.mocked(offerPdf).mockResolvedValueOnce({ address: 'Calle Falsa 123', name: 'ACME Argentina S.A.' });

    await walk(
      [
        ...TYPED_ACME_INVOICE,
        EMIT,
        [/^¿Guardamos a ACME Argentina S\.A\. como cliente para la próxima\?/, 'Sí, guardarlo'],
        [ALIAS, 'acme'],
      ],
      invoice(padronSession()),
    );

    expect(aliasStartedWith()).toEqual(['acme-argentina-sa']);
    expect(await savedClient('acme')).toMatchObject({ domicilio: 'Calle Falsa 123', nombre: 'ACME Argentina S.A.' });
  });

  it('Esc en el alias cuenta como No: no guarda nada', async () => {
    await walk([...TYPED_ACME_INVOICE, EMIT, [SAVE_ACME, 'Sí, guardarlo'], [ALIAS, BACK]], invoice(padronSession()));

    expect(await savedClientByDocument('30712222227')).toBeUndefined();
    expect(written()).not.toContain('Guardado:');
  });

  it('criterio 12: el alias vacío lo guarda sin alias', async () => {
    await walk([...TYPED_ACME_INVOICE, EMIT, [SAVE_ACME, 'Sí, guardarlo'], [ALIAS, '']], invoice(padronSession()));

    const client = await savedClientByDocument('30712222227');

    expect(client).toMatchObject({ nombre: 'ACME S.A.' });
    expect(client?.alias).toBeUndefined();
    expect(written()).toMatch(/Guardado: ACME S\.A\.(?! \()/);
  });

  it('criterio 12: un alias que ya es de otro se vuelve a pedir', async () => {
    await seedClients(COOP);
    await walk(
      [...TYPED_ACME_INVOICE, EMIT, [SAVE_ACME, 'Sí, guardarlo'], [ALIAS, 'coop'], [ALIAS, 'acme']],
      invoice(padronSession()),
    );

    expect(written()).toContain('El alias "coop" ya es de Cooperativa Exenta Ltda');
    expect(await savedClient('acme')).toMatchObject({ numeroDocumento: '30712222227' });
  });

  it('criterio 12: sin nombre (DNI sin PDF), antes pide "Nombre del cliente (Enter para omitir)"', async () => {
    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Con DNI'],
        [/DNI del receptor/, '30123456'],
        [/Condición frente al IVA/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EMIT,
        [SAVE_QUESTION, 'Sí, guardarlo'],
        [/^Nombre del cliente \(Enter para omitir\)/, 'Juan Pérez'],
        [ALIAS, 'juan-perez'],
      ],
      invoice(approvingSession()),
    );

    expect(aliasStartedWith()).toEqual(['juan-perez']);
    expect(await savedClient('juan-perez')).toMatchObject({
      condicionIva: 5,
      nombre: 'Juan Pérez',
      numeroDocumento: '30123456',
      tipoDocumento: 96,
    });
  });

  it('criterio 14: "No volver a preguntar" apaga asistente.ofrecerGuardarCliente y dice cómo prenderla', async () => {
    await walk([...TYPED_ACME_INVOICE, EMIT, [SAVE_ACME, 'No volver a preguntar']], invoice(padronSession()));

    expect(storedConfig()).toMatchObject({ asistente: { ofrecerGuardarCliente: false } });
    expect(written()).toMatch(/Modificar configuración[\s\S]*Asistente/);
    expect(await savedClientByDocument('30712222227')).toBeUndefined();
  });

  it('criterio 14: Ctrl+C en la pregunta cuenta como No: no guarda, no cambia la config y el flujo termina bien', async () => {
    cancel.at = SAVE_QUESTION;

    const session = padronSession();

    await walk([...TYPED_ACME_INVOICE, EMIT], invoice(session));

    expect(cancel.asked).toHaveLength(1);
    expect(emitted(session)).toHaveLength(1);
    expect(await savedClientByDocument('30712222227')).toBeUndefined();
    expect(storedConfig()).not.toHaveProperty('asistente');
    expect(written()).not.toMatch(/No se emitió/);
  });

  it('criterio 16: si falla el guardado, avisa y el flujo sigue (ofrece el CBU después)', async () => {
    faults.create = true;

    const session = padronSession();

    await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '5000000'],
        [/^CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        [/Agregamos/, []],
        EMIT,
        [SAVE_ACME, 'Sí, guardarlo'],
        [ALIAS, 'acme-sa'],
        [/Guardamos el CBU/, 'No'],
      ],
      invoice(session),
    );

    expect(written()).toMatch(/no se pudo guardar/i);
    expect(written()).not.toContain('Guardado: ACME S.A.');
    expect(await savedClientByDocument('30712222227')).toBeUndefined();
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
  });

  it('criterio 15: una nota por período con el receptor a mano también pregunta', async () => {
    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.210'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Agregamos/, []],
        EMIT,
        [SAVE_ACME, 'Sí, guardarlo'],
        [ALIAS, 'acme-sa'],
      ],
      () => runNoteFlow(padronSession(), 'credito'),
    );

    expect(await savedClient('acme-sa')).toMatchObject({ numeroDocumento: '30712222227' });
  });
});

/*
 * Criterio 13: cuándo no se pregunta. Fijan que la implementación no pregunte de más. Cada uno emite (o llega al
 * final), para que no pasen por cortarse antes.
 */
describe('cuándo no se pregunta (CLIENTES-1 PR 5, criterio 13)', () => {
  it('criterio 13: sin CAE (dejado sin emitir)', async () => {
    await walk([...TYPED_ACME_INVOICE, NO_EMIT], invoice(padronSession()));

    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: sin CAE (ARCA lo rechazó)', async () => {
    const session = padronSession();

    vi.mocked(session.billingGateway.createVoucher).mockImplementation(async () =>
      billingAnswer({
        cae: '',
        caeFchVto: '',
        response: {
          Errors: { Err: [{ Code: 10015, Msg: 'Rechazado' }] },
          FeDetResp: { FECAEDetResponse: [{ Resultado: 'R' }] },
        },
      }),
    );
    await walk([...TYPED_ACME_INVOICE, EMIT], invoice(session));

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: el receptor es un cliente elegido de la lista', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Cliente guardado'],
        [/cliente/i, 'ACME S.A.'],
        [/Qué estás facturando/, 'Productos y servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: el documento escrito ya está guardado y se usaron sus datos', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/^Es tu cliente ACME S\.A\./, 'Sí, usar sus datos'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: el documento escrito ya está guardado, aunque se siguió a mano', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, ACME_CUIT],
        [/^Es tu cliente ACME S\.A\./, 'No, seguir a mano'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: consumidor final sin documento', async () => {
    const session = approvingSession();

    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: asistente.ofrecerGuardarCliente en false', async () => {
    const session = padronSession({ asistente: { ofrecerGuardarCliente: false } });

    await walk([...TYPED_ACME_INVOICE, EMIT], invoice(session));

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: la base de clientes no se puede leer (y no avisa de nuevo)', async () => {
    damageClientsBase();

    const session = padronSession();

    await walk([...TYPED_ACME_INVOICE, EMIT], invoice(session));

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
    expect(occurrences(screens.transcript() + errors, UNREADABLE_CLIENTS)).toBeLessThanOrEqual(1);
  });

  it('criterio 13: Repetir', async () => {
    const session = approvingSession();

    await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura A'],
        [/Cuál repetimos/, '00003-00000008'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        EMIT,
      ],
      () => runRepeatFlow(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });

  it('criterio 13: una nota sobre una factura', async () => {
    const session = approvingSession();

    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura A/, '00003-00000008'],
        [/Total o parcial/, 'Anular el total'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Agregamos/, []],
        EMIT,
      ],
      () => runNoteFlow(session, 'credito'),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(askedToSave()).toBe(false);
  });
});
