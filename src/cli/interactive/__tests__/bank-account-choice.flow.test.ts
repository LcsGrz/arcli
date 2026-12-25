import type { Command } from 'commander';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { billingDefaultsFromConfig } from '../../../modules/billing/billing.defaults';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import type { UnnumberedVoucherRequest } from '../../../modules/billing/voucher-request';
import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { findClient } from '../../../modules/clients/client-actions';
import type { ClientData } from '../../../modules/clients/client-store';
import { resolveConfigLocation } from '../../../modules/config/config.service';
import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { stripAnsi } from '../../../ui';
import { clientStore } from '../../__tests__/clients-seed.fixture';
import { loadBillingCommandPlan, parseBillingCommandPlan } from '../../commands/billing.command.parser';
import { withConfigService } from '../../config-service';
import { dataDirectory } from '../../data-directory';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EDIT,
  editLists,
  EMIT,
  historyOf,
  NO_EMIT,
  recordRequests,
  WHAT_TO_EDIT,
} from './emission-edit.harness';
import { captured, parseWithProgram } from './equivalent-command.parse';
import { ACME, ISSUER_CUIT, removeLocalData, seedClients } from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import { onlyChoices, type ScriptedAnswer } from './script';

/*
 * Varias cuentas bancarias en el asistente (diseño de varias cuentas, sección "Asistente", P7 y P8): al emitir una FCE,
 * con 2 o más cuentas guardadas se pregunta "¿En qué cuenta te pagan?" (arranca en la predeterminada, y "Otra cuenta"
 * sigue con el CBU y el alias de hoy); con una sola no se pregunta, pero "Cuenta bancaria" de "¿Qué datos cambiamos?"
 * abre la misma lista. Después del CAE, una cuenta escrita a mano se ofrece guardar sin tocar las otras. Repetir arranca
 * en la cuenta del original si está guardada. El comando equivalente no dice nada para la predeterminada, `--cuenta`
 * para otra guardada y `--cbu`/`--alias` para la escrita.
 *
 * Cada test recorre el flujo real con un guion estricto y mira lo que ve quien usa el CLI (las preguntas, sus opciones,
 * la vista previa, el comando equivalente), lo que recibe ARCA (opcionales 2101 y 2102) y lo que queda en el archivo de
 * la config (la del setup aislado).
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

/** Lo que recibió `buildEquivalentCommand` en cada vista previa: el comando que se mostró. */
const shown: string[] = [];

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../../../modules/interactive/equivalent-command', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/interactive/equivalent-command')>();

  return {
    ...actual,
    buildEquivalentCommand: (...args: Parameters<typeof actual.buildEquivalentCommand>) => {
      const line = actual.buildEquivalentCommand(...args);

      shown.push(line);

      return line;
    },
  };
});

vi.mock('../../commands/billing.command.shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/billing.command.shared')>()),
  executeBillingCommand: async (command: Command, shortcut: VoucherShortcut) => {
    captured.push({ command, shortcut });
  },
}));

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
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

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** Datos ficticios: tres CBU de prueba y dos alias. */
const GALICIA = '0170099220000067797370';
const NACION = '0110599520000012345678';
const TYPED = '2850590940090418135201';
const GALICIA_ALIAS = 'galicia.prueba';
const TYPED_ALIAS = 'escrito.prueba';

const ACCOUNT_QUESTION = /^¿En qué cuenta te pagan\?/;
const OTHER_ACCOUNT = 'Otra cuenta';
const CBU_QUESTION = /^CBU del emisor \(22 dígitos\):/;
const ALIAS_QUESTION = /^Alias del CBU:/;
const SAVE_ACCOUNT = /^¿Guardamos la cuenta /;
/** Solo la oferta de guardar la cuenta: la de guardar el receptor como cliente también empieza con "¿Guardamos". */
const ACCOUNT_OFFER = /^¿Guardamos (la cuenta|el CBU)/;

/** El CBU entero o abreviado como en el diseño (`0110…5678`). */
function cbuPattern(cbu: string): string {
  return `${cbu.slice(0, 4)}(?:${cbu.slice(4, -4)}|…)${cbu.slice(-4)}`;
}

/** FCE A a un CUIT, hasta el monto: lo que sigue es la cuenta (o el CBU) y los opcionales. */
const FCE_A: Steps = [
  [/comprobante/, 'Factura de crédito electrónica A'],
  [/A quién/, 'Con CUIT'],
  [/CUIT del receptor/, '30-70996581-2'],
  [/Condición frente al IVA/, 'Responsable inscripto'],
  [/Qué estás facturando/, 'Servicios'],
  [/Monto total/, '6.050.000'],
];

const NO_OPTIONALS = [/Agregamos/, []] as const;
/** Con CAE y el receptor escrito a mano, antes de la cuenta se ofrece guardarlo como cliente. */
const NOT_AS_CLIENT = [/como cliente para la próxima\?/, 'No'] as const;

/** La config de la sesión y la del archivo: galicia (con alias, predeterminada) y nacion (sin alias). */
function seedTwoAccounts(): Record<string, unknown> {
  return seed((service) => {
    service.addAccount(GALICIA, GALICIA_ALIAS, { nombre: 'galicia' });
    service.addAccount(NACION, undefined, { nombre: 'nacion' });
  });
}

/** Una sola cuenta, como la deja la 2.7: `cbu` y `aliasCbu` (nombre automático `cuenta-7370`). */
function seedOneAccount(): Record<string, unknown> {
  return seed((service) => {
    service.repairValue('cuenta', GALICIA, GALICIA_ALIAS);
  });
}

function seed(write: Parameters<typeof withConfigService>[0]): Record<string, unknown> {
  withConfigService(write);

  const { aliasCbu, cbu, cuentas } = withConfigService((service) => service.getConfig());

  return { aliasCbu, cbu, cuentas };
}

/** La config guardada en el archivo, como la dejan `config` y la oferta del asistente. */
function storedConfig(): Record<string, unknown> {
  const { configPath } = resolveConfigLocation({ cwd: dataDirectory() });

  return existsSync(configPath) ? (JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>) : {};
}

/** Corre el flujo con el guion y devuelve lo que se armó para ARCA; afirma que no quedaron respuestas sin usar. */
async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const invoice = (session: InteractiveSession) => () => runInvoiceFlow(session);

/** El opcional de la FCE que recibe ARCA: 2101 es el CBU y 2102 el alias. */
function optional(request: UnnumberedVoucherRequest | undefined, id: '2101' | '2102'): string | undefined {
  return request?.Opcionales?.find((item) => item.Id === id)?.Valor;
}

/** Cada vez que se mostró "¿En qué cuenta te pagan?": sus opciones (sin color) y con cuál arrancó marcada. */
function accountLists(): Array<{ readonly marked?: string; readonly options: readonly string[] }> {
  return screens.script.chooseStep.mock.calls
    .filter(([message]) => ACCOUNT_QUESTION.test(message))
    .map((call) => {
      const choices = onlyChoices(call[1]);
      const marked = choices.find((choice) => isDeepStrictEqual(choice.value, call[2]));

      return {
        marked: marked && stripAnsi(marked.name),
        options: choices.map((choice) => stripAnsi(choice.name)),
      };
    });
}

/** El comando equivalente de la última vista previa, pegado en la terminal con la misma config: lo que arma el CLI. */
async function pasted(session: InteractiveSession) {
  const line = shown.at(-1);

  if (!line) {
    throw new Error('No se mostró ningún comando equivalente.');
  }

  const { command, shortcut } = await parseWithProgram(line, 'linux');
  const plan = parseBillingCommandPlan(
    command,
    shortcut as VoucherShortcut,
    billingDefaultsFromConfig(session.runtime.config),
  );

  return { input: plan.inputs[0] as BillingCommandInput, line };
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
  rmSync(resolveConfigLocation({ cwd: dataDirectory() }).configPath, { force: true });
  shown.length = 0;
  captured.length = 0;
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Emitir FCE con dos o más cuentas guardadas', () => {
  it('pregunta "¿En qué cuenta te pagan?" con cada cuenta, arranca en la predeterminada y termina en "Otra cuenta"', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk([...FCE_A, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], invoice(session));
    const [list] = accountLists();

    expect(list?.options).toHaveLength(3);
    expect(list?.options[0]).toMatch(
      new RegExp(`^galicia — ${cbuPattern(GALICIA)} \\(${GALICIA_ALIAS.replace('.', '\\.')}\\) · predeterminada$`),
    );
    expect(list?.options[1]).toMatch(new RegExp(`^nacion — ${cbuPattern(NACION)}$`));
    expect(list?.options[2]).toBe('Otra cuenta (escribir el CBU)');
    expect(list?.marked).toBe(list?.options[0]);
    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(optional(requests.at(-1), '2102')).toBe(GALICIA_ALIAS);
  });

  it('otra cuenta guardada sin alias: ARCA recibe su CBU y ningún alias (no el de la predeterminada)', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk([...FCE_A, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(optional(requests.at(-1), '2101')).toBe(NACION);
    expect(optional(requests.at(-1), '2102')).toBeUndefined();
  });

  it('la vista previa nombra la cuenta elegida en la fila del CBU', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(stripAnsi(screens.transcript())).toMatch(new RegExp(`│\\s+CBU\\s+${cbuPattern(NACION)} \\(nacion\\)`));
  });

  it('comando equivalente con la predeterminada: sin --cbu, --alias ni --cuenta, y pegado va la misma cuenta', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], invoice(session));

    const paste = await pasted(session);

    expect(paste.line).not.toMatch(/--cbu|--alias|--cuenta/);
    expect(paste.input).toMatchObject({ cbu: GALICIA, cbuAlias: GALICIA_ALIAS });
  });

  it('comando equivalente con otra guardada: --cuenta nacion, sin --cbu ni --alias, y pegado va la misma cuenta', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], invoice(session));

    const paste = await pasted(session);

    expect(paste.line).toContain(' --cuenta nacion ');
    expect(paste.line).not.toMatch(/--cbu|--alias/);
    expect(paste.input.cbu).toBe(NACION);
    expect(paste.input.cbuAlias).toBeUndefined();
  });

  it('"Otra cuenta" pregunta el CBU y el alias de hoy; ARCA los recibe y el comando dice --cbu y --alias', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, TYPED_ALIAS],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      invoice(session),
    );
    const paste = await pasted(session);

    expect(optional(requests.at(-1), '2101')).toBe(TYPED);
    expect(optional(requests.at(-1), '2102')).toBe(TYPED_ALIAS);
    expect(paste.line).toContain(` --cbu ${TYPED} --alias ${TYPED_ALIAS} `);
    expect(paste.line).not.toContain('--cuenta');
    expect(paste.input).toMatchObject({ cbu: TYPED, cbuAlias: TYPED_ALIAS });
  });

  it('"¿Qué datos cambiamos?" > "Cuenta bancaria" vuelve a la lista, arranca en la elegida y va la nueva', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, 'nacion'],
        NO_OPTIONALS,
        EDIT,
        [WHAT_TO_EDIT, ['Cuenta bancaria']],
        [ACCOUNT_QUESTION, 'galicia'],
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(editLists(screens)[0]?.labels).toContain('Cuenta bancaria');
    expect(accountLists()[1]?.marked).toMatch(/^nacion — /);
    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(optional(requests.at(-1), '2102')).toBe(GALICIA_ALIAS);
  });
});

describe('Emitir FCE con una sola cuenta guardada', () => {
  it('no cambia: no pregunta la cuenta y ARCA recibe la guardada con su alias', async () => {
    const session = approvingSession(seedOneAccount());
    const requests = await walk([...FCE_A, NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(optional(requests.at(-1), '2102')).toBe(GALICIA_ALIAS);
  });

  it('el comando equivalente no dice --cbu ni --alias: es la predeterminada', async () => {
    const session = approvingSession(seedOneAccount());

    await walk([...FCE_A, NO_OPTIONALS, NO_EMIT], invoice(session));

    const paste = await pasted(session);

    expect(paste.line).not.toMatch(/--cbu|--alias|--cuenta/);
    expect(paste.input).toMatchObject({ cbu: GALICIA, cbuAlias: GALICIA_ALIAS });
  });

  it('"¿Qué datos cambiamos?" > "Cuenta bancaria" abre la lista con la guardada y "Otra cuenta"', async () => {
    const session = approvingSession(seedOneAccount());
    const requests = await walk(
      [
        ...FCE_A,
        NO_OPTIONALS,
        EDIT,
        [WHAT_TO_EDIT, ['Cuenta bancaria']],
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, ''],
        NO_EMIT,
      ],
      invoice(session),
    );
    const [list] = accountLists();

    expect(list?.options).toEqual([
      expect.stringMatching(new RegExp(`^cuenta-7370 — ${cbuPattern(GALICIA)} .*· predeterminada$`)),
      'Otra cuenta (escribir el CBU)',
    ]);
    expect(list?.marked).toBe(list?.options[0]);
    expect(optional(requests.at(-1), '2101')).toBe(TYPED);
    expect(optional(requests.at(-1), '2102')).toBeUndefined();
  });
});

describe('después del CAE, guardar la cuenta escrita a mano', () => {
  it('con alias: la oferta nombra la predeterminada, y "Sí" la suma con nombre automático sin tocar las otras', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, TYPED_ALIAS],
        NO_OPTIONALS,
        EMIT,
        NOT_AS_CLIENT,
        [SAVE_ACCOUNT, 'Sí'],
      ],
      invoice(session),
    );

    expect(screens.asked.find((message) => SAVE_ACCOUNT.test(message))).toMatch(
      new RegExp(
        `^¿Guardamos la cuenta ${cbuPattern(TYPED)} para la próxima\\? \\(la predeterminada sigue siendo galicia\\)$`,
      ),
    );
    expect(storedConfig()).toMatchObject({
      aliasCbu: GALICIA_ALIAS,
      cbu: GALICIA,
      cuentas: [
        { alias: GALICIA_ALIAS, cbu: GALICIA, nombre: 'galicia' },
        { cbu: NACION, nombre: 'nacion' },
        { alias: TYPED_ALIAS, cbu: TYPED, nombre: 'cuenta-5201' },
      ],
    });
  });

  it('sin alias: "Sí" la suma sin alias y no borra el alias de la predeterminada', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, ''],
        NO_OPTIONALS,
        EMIT,
        NOT_AS_CLIENT,
        [SAVE_ACCOUNT, 'Sí'],
      ],
      invoice(session),
    );

    const stored = storedConfig();

    expect(stored).toMatchObject({ aliasCbu: GALICIA_ALIAS, cbu: GALICIA });
    expect(stored.cuentas).toEqual([
      { alias: GALICIA_ALIAS, cbu: GALICIA, nombre: 'galicia' },
      { cbu: NACION, nombre: 'nacion' },
      { cbu: TYPED, nombre: 'cuenta-5201' },
    ]);
    expect(stripAnsi(screens.transcript())).not.toContain('Se borró el alias');
  });

  it('con una sola cuenta, la oferta nombra su nombre automático como la predeterminada que sigue', async () => {
    const session = approvingSession(seedOneAccount());

    await walk(
      [
        ...FCE_A,
        NO_OPTIONALS,
        EDIT,
        [WHAT_TO_EDIT, ['Cuenta bancaria']],
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, ''],
        EMIT,
        NOT_AS_CLIENT,
        [SAVE_ACCOUNT, 'No'],
      ],
      invoice(session),
    );

    expect(screens.asked.find((message) => SAVE_ACCOUNT.test(message))).toMatch(
      /\(la predeterminada sigue siendo cuenta-7370\)$/,
    );
    expect(storedConfig()).toMatchObject({ aliasCbu: GALICIA_ALIAS, cbu: GALICIA });
    expect(storedConfig().cuentas).toBeUndefined();
  });

  it('"Otra cuenta" con el CBU de una cuenta guardada no ofrece guardarla de nuevo', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, NACION],
        [ALIAS_QUESTION, ''],
        NO_OPTIONALS,
        EMIT,
        NOT_AS_CLIENT,
      ],
      invoice(session),
    );

    expect(optional(requests.at(-1), '2101')).toBe(NACION);
    expect(screens.asked.some((message) => ACCOUNT_OFFER.test(message))).toBe(false);
  });
});

/** Una FCE A 3-14 de productos a un CUIT, emitida con `cbu` en el CBU (opcional 2101). */
function originalWith(cbu: string): IssuedVoucher {
  return {
    cae: '86400940834693',
    concept: 1,
    date: '20261101',
    documentNumber: 30709965812,
    documentTypeCode: 80,
    ivaAmount: 210_000,
    netAmount: 1_000_000,
    number: 14,
    optionals: [{ id: '2101', value: cbu }],
    total: 1_210_000,
  };
}

const REPEAT_FCE_A: Steps = [
  [/comprobante querés repetir/, 'Factura de crédito electrónica A'],
  [/Cuál repetimos/, '00003-00000014'],
  [/Condición frente al IVA/, 'Responsable inscripto'],
  [/Mismo monto/, 'Sí'],
];

describe('Repetir una FCE con dos o más cuentas guardadas (P8)', () => {
  it('arranca en la cuenta del original si está guardada, y ARCA recibe esa', async () => {
    const session = approvingSession(seedTwoAccounts(), historyOf(201, [originalWith(NACION)]));
    const requests = await walk([...REPEAT_FCE_A, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], () =>
      runRepeatFlow(session),
    );

    expect(accountLists()[0]?.marked).toMatch(/^nacion — /);
    expect(optional(requests.at(-1), '2101')).toBe(NACION);
  });

  it('con un CBU del original que no está guardado, arranca en la predeterminada', async () => {
    const session = approvingSession(seedTwoAccounts(), historyOf(201, [originalWith(TYPED)]));

    await walk([...REPEAT_FCE_A, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], () => runRepeatFlow(session));

    expect(accountLists()[0]?.marked).toMatch(/^galicia — /);
  });

  it('si volvés y elegís otro comprobante, la lista arranca en la cuenta del nuevo, no en la elegida antes', async () => {
    const session = approvingSession(
      seedTwoAccounts(),
      historyOf(201, [originalWith(NACION), { ...originalWith(TYPED), number: 15 }]),
    );

    await walk(
      [
        [/comprobante querés repetir/, 'Factura de crédito electrónica A'],
        [/Cuál repetimos/, '00003-00000014'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Mismo monto/, 'Sí'],
        [ACCOUNT_QUESTION, 'nacion'],
        [/Agregamos/, BACK],
        [ACCOUNT_QUESTION, BACK],
        [/Mismo monto/, BACK],
        [/Condición frente al IVA/, BACK],
        [/Cuál repetimos/, '00003-00000015'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Mismo monto/, 'Sí'],
        [ACCOUNT_QUESTION, 'galicia'],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      () => runRepeatFlow(session),
    );

    expect(accountLists().map(({ marked }) => marked?.split(' ')[0])).toEqual(['nacion', 'nacion', 'galicia']);
  });
});

describe('no cambia: lo que no es una factura FCE no pregunta la cuenta, con dos guardadas', () => {
  it('Factura A común', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBeUndefined();
  });

  it('Nota de crédito sobre una FCE A', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura de crédito electrónica A'],
        [/Sobre qué factura de crédito electrónica A/, '00003-00000002'],
        [/Total o parcial/, 'Parcial'],
        [/Monto de la nota de crédito/, '1.210.000'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/comprador rechazó/, 'No'],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      () => runNoteFlow(session, 'credito'),
    );

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBeUndefined();
  });

  it('Recibo C', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '2.500'],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      () => runInvoiceFlow(session, true),
    );

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBeUndefined();
  });
});

/** Un cuarto CBU de prueba, para tener dos cuentas sin predeterminada y otra escrita. */
const SANTANDER = '0720123900000001234565';

/** nacion y santander guardadas, sin predeterminada (se borró galicia, que lo era). */
function seedWithoutDefault(): Record<string, unknown> {
  return seed((service) => {
    service.addAccount(GALICIA, GALICIA_ALIAS, { nombre: 'galicia' });
    service.addAccount(NACION, undefined, { nombre: 'nacion' });
    service.addAccount(SANTANDER, undefined, { nombre: 'santander' });
    service.repairUnset('cuenta', 'galicia');
  });
}

describe('decisiones del diseño sobre las dudas de los tests', () => {
  it('dos cuentas sin predeterminada: la lista arranca en la primera y la oferta va sin el paréntesis', async () => {
    const session = approvingSession(seedWithoutDefault());

    await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, TYPED],
        [ALIAS_QUESTION, ''],
        NO_OPTIONALS,
        EMIT,
        NOT_AS_CLIENT,
        [SAVE_ACCOUNT, 'Sí'],
      ],
      invoice(session),
    );

    const [list] = accountLists();

    expect(list?.options).toEqual([`nacion — ${NACION}`, `santander — ${SANTANDER}`, 'Otra cuenta (escribir el CBU)']);
    expect(list?.marked).toBe(list?.options[0]);
    expect(screens.asked.find((message) => SAVE_ACCOUNT.test(message))).toBe(
      `¿Guardamos la cuenta ${TYPED} para la próxima?`,
    );
    expect(storedConfig().cbu).toBeUndefined();
    expect(storedConfig().cuentas).toEqual([
      { cbu: NACION, nombre: 'nacion' },
      { cbu: SANTANDER, nombre: 'santander' },
      { cbu: TYPED, nombre: 'cuenta-5201' },
    ]);
  });

  it('"Otra cuenta" con el CBU de otra guardada es elegirla: --cuenta, su nombre en la vista previa y sin oferta', async () => {
    const session = approvingSession(seedTwoAccounts());

    await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, NACION],
        [ALIAS_QUESTION, ''],
        NO_OPTIONALS,
        EMIT,
        NOT_AS_CLIENT,
      ],
      invoice(session),
    );

    const paste = await pasted(session);

    expect(paste.line).toContain(' --cuenta nacion ');
    expect(paste.line).not.toMatch(/--cbu|--alias/);
    expect(stripAnsi(screens.transcript())).toMatch(new RegExp(`│\\s+CBU\\s+${NACION} \\(nacion\\)`));
    expect(screens.asked.some((message) => ACCOUNT_OFFER.test(message))).toBe(false);
  });

  it('"Otra cuenta" con el CBU de la predeterminada: el comando no dice nada y va su alias', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, GALICIA],
        [ALIAS_QUESTION, ''],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      invoice(session),
    );
    const paste = await pasted(session);

    expect(paste.line).not.toMatch(/--cbu|--alias|--cuenta/);
    expect(optional(requests.at(-1), '2102')).toBe(GALICIA_ALIAS);
  });

  it('"Otra cuenta" con el CBU de una guardada y otro alias: va ese alias, con --cbu y --alias', async () => {
    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [
        ...FCE_A,
        [ACCOUNT_QUESTION, OTHER_ACCOUNT],
        [CBU_QUESTION, GALICIA],
        [ALIAS_QUESTION, TYPED_ALIAS],
        NO_OPTIONALS,
        NO_EMIT,
      ],
      invoice(session),
    );
    const paste = await pasted(session);

    expect(paste.line).toContain(` --cbu ${GALICIA} --alias ${TYPED_ALIAS} `);
    expect(optional(requests.at(-1), '2102')).toBe(TYPED_ALIAS);
    expect(paste.input).toMatchObject({ cbu: GALICIA, cbuAlias: TYPED_ALIAS });
  });
});

/*
 * La cuenta habitual de un cliente guardado (P7): la lista arranca en la suya y el comando equivalente no la dice (la
 * pone `--cliente`). Lo marcado `Propuesta:` no lo fija el diseño.
 */
describe('Emitir FCE a un cliente guardado con cuenta habitual (P7)', () => {
  /** FCE A a ACME, cliente guardado, hasta el monto: lo que sigue es la cuenta. */
  const FCE_A_TO_ACME: Steps = [
    [/comprobante/, 'Factura de crédito electrónica A'],
    [/A quién/, 'Cliente guardado'],
    [/^¿A qué cliente\?/, 'ACME S.A.'],
    [/Qué estás facturando/, 'Servicios'],
    [/Monto total/, '6.050.000'],
  ];
  const acmeWith = (abc: Record<string, unknown>): ClientData => ({ ...ACME, valoresPorDefecto: { abc } });

  /** El comando equivalente pegado con la misma config y la misma agenda: lo que arma `--cliente`. */
  async function pastedWithClients(session: InteractiveSession) {
    const line = shown.at(-1);

    if (!line) {
      throw new Error('No se mostró ningún comando equivalente.');
    }

    const { command, shortcut } = await parseWithProgram(line, 'linux');
    const store = clientStore(dataDirectory(), ISSUER_CUIT);
    const plan = await loadBillingCommandPlan(
      command,
      shortcut as VoucherShortcut,
      billingDefaultsFromConfig(session.runtime.config),
      { find: (ref) => findClient(store, ref), padron: false },
    );

    return { input: plan.inputs[0] as BillingCommandInput, line };
  }

  beforeEach(() => {
    removeLocalData();
  });

  it('un cliente sin cuenta habitual: arranca en la predeterminada, como hoy', async () => {
    await seedClients(acmeWith({ concepto: 'servicios' }));

    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(accountLists()[0]?.marked).toMatch(/^galicia — /);
  });

  it('arranca en la habitual del cliente, no en la predeterminada, y ARCA recibe esa', async () => {
    await seedClients(acmeWith({ cuenta: 'nacion' }));

    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT],
      invoice(session),
    );

    expect(accountLists()[0]?.marked).toMatch(/^nacion — /);
    expect(optional(requests.at(-1), '2101')).toBe(NACION);
    expect(optional(requests.at(-1), '2102')).toBeUndefined();
  });

  it('el comando equivalente con la habitual no lleva --cuenta (la pone --cliente), y pegado va la misma', async () => {
    await seedClients(acmeWith({ cuenta: 'nacion' }));

    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], invoice(session));

    const paste = await pastedWithClients(session);

    expect(paste.line).toContain(' --cliente acme');
    expect(paste.line).not.toMatch(/--cbu|--alias|--cuenta/);
    expect(paste.input.cbu).toBe(NACION);
    expect(paste.input.cbuAlias).toBeUndefined();
  });

  // Propuesta: elegir la predeterminada cuando el cliente tiene otra habitual es elegir otra cuenta: el comando la dice,
  // porque `--cliente` solo pondría la habitual.
  it('elegir la predeterminada en vez de la habitual: el comando dice --cuenta galicia, y pegado va galicia', async () => {
    await seedClients(acmeWith({ cuenta: 'nacion' }));

    const session = approvingSession(seedTwoAccounts());
    const requests = await walk(
      [...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT],
      invoice(session),
    );
    const paste = await pastedWithClients(session);

    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(paste.line).toContain(' --cuenta galicia');
    expect(paste.input).toMatchObject({ cbu: GALICIA, cbuAlias: GALICIA_ALIAS });
  });

  // Propuesta: el asistente no corta por una habitual que ya no está; arranca en la predeterminada y el comando dice la
  // cuenta elegida, así pegado no da el error de la habitual.
  it('una habitual que ya no está guardada: arranca en la predeterminada y el comando dice la elegida', async () => {
    await seedClients(acmeWith({ cuenta: 'bna' }));

    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], invoice(session));

    const paste = await pastedWithClients(session);

    expect(accountLists()[0]?.marked).toMatch(/^galicia — /);
    expect(paste.line).toContain(' --cuenta galicia');
    expect(paste.input).toMatchObject({ cbu: GALICIA, cbuAlias: GALICIA_ALIAS });
  });

  it('una sola cuenta, que es la habitual: no pregunta y el comando no dice la cuenta', async () => {
    await seedClients(acmeWith({ cuenta: 'cuenta-7370' }));

    const session = approvingSession(seedOneAccount());
    const requests = await walk([...FCE_A_TO_ACME, NO_OPTIONALS, NO_EMIT], invoice(session));
    const paste = await pastedWithClients(session);

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(paste.line).not.toMatch(/--cbu|--alias|--cuenta/);
    expect(paste.input.cbu).toBe(GALICIA);
  });

  // Propuesta: con una sola cuenta y una habitual que ya no está, no se pregunta (como hoy con una sola) y va la única;
  // el comando la dice, así pegado no da el error de la habitual.
  it('una sola cuenta y una habitual que ya no está: no pregunta, va la única y el comando la dice', async () => {
    await seedClients(acmeWith({ cuenta: 'bna' }));

    const session = approvingSession(seedOneAccount());
    const requests = await walk([...FCE_A_TO_ACME, NO_OPTIONALS, NO_EMIT], invoice(session));
    const paste = await pastedWithClients(session);

    expect(accountLists()).toEqual([]);
    expect(optional(requests.at(-1), '2101')).toBe(GALICIA);
    expect(paste.line).toContain(' --cuenta cuenta-7370');
    expect(paste.input.cbu).toBe(GALICIA);
  });

  /*
   * Decidido el 11/12: con una cuenta habitual que ya no está guardada, el asistente no corta (el comando sí) y muestra
   * un aviso antes de la cuenta, con la que va.
   */
  const MISSING_NOTICE = 'La cuenta bancaria habitual de ACME S.A. (bna) ya no está guardada';
  /** Lo que se vio, sin color, sin los bordes de los paneles y sin los cortes de línea. */
  const transcript = () =>
    stripAnsi(screens.transcript())
      .replace(/[│┌┐└┘─]/g, ' ')
      .replace(/\s+/g, ' ');

  it('una habitual que ya no está, con varias cuentas: avisa antes de la lista con la que arranca', async () => {
    await seedClients(acmeWith({ cuenta: 'bna' }));

    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'galicia'], NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(transcript()).toContain(
      `${MISSING_NOTICE}: va galicia, salvo que elijas otra. Para las próximas facturas, elegile otra o sacala en Clientes > Editar.`,
    );
    expect(transcript().indexOf(MISSING_NOTICE)).toBeLessThan(transcript().indexOf('¿En qué cuenta te pagan?'));
  });

  it('una habitual que ya no está, con una sola cuenta: avisa aunque no pregunte, con la única', async () => {
    await seedClients(acmeWith({ cuenta: 'bna' }));

    const session = approvingSession(seedOneAccount());

    await walk([...FCE_A_TO_ACME, NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(transcript()).toContain(
      `${MISSING_NOTICE}: va cuenta-7370. Para las próximas facturas, elegile otra o sacala en Clientes > Editar.`,
    );
  });

  it('una habitual que ya no está, sin cuentas guardadas: pide el CBU y solo manda a sacársela', async () => {
    await seedClients(acmeWith({ cuenta: 'bna' }));

    const session = approvingSession({});

    await walk(
      [...FCE_A_TO_ACME, [CBU_QUESTION, TYPED], [ALIAS_QUESTION, ''], NO_OPTIONALS, NO_EMIT],
      invoice(session),
    );

    expect(transcript()).toContain(
      `${MISSING_NOTICE}: escribí el CBU. Para las próximas facturas, sacala en Clientes > Editar.`,
    );
  });

  it('una habitual guardada: no avisa', async () => {
    await seedClients(acmeWith({ cuenta: 'nacion' }));

    const session = approvingSession(seedTwoAccounts());

    await walk([...FCE_A_TO_ACME, [ACCOUNT_QUESTION, 'nacion'], NO_OPTIONALS, NO_EMIT], invoice(session));

    expect(transcript()).not.toContain('ya no está guardada');
  });
});
