import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { recordFromIssuedVoucher } from '../../../modules/vouchers/voucher-record.mapping';
import { memoryVoucherRecordStore, storedRecord } from '../../../testing/voucher-record-stores';
import { runHistoryFlow } from '../history.flow';
import { runNoteFlow } from '../note.flow';
import type { InteractiveSession } from '../session';

import { localData } from './local-first.fixture';
import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession, NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * Golden de pantallas del asistente en producción con lo guardado en esta computadora (LIBRO-1 PR 3b): Mis comprobantes
 * con la leyenda de orígenes bajo la lista y el pie "Guardado en esta computadora" en el detalle, y los dos avisos de
 * una nota sobre un asociado guardado (no coincide con ARCA; ARCA no responde). Los de testing, que no cambian, están
 * en screens.golden.test.ts. Mecanismo y cómo regenerarlos, en `screens.ts`.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));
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
vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  // La salida de "¿Qué hacemos con este comprobante?" va aparte, en `back`: se suma acá para verla en la pantalla.
  chooseOne: (
    message: string,
    choices: Parameters<typeof screens.prompts.chooseOne>[1],
    defaultValue?: unknown,
    options?: { readonly back?: { readonly label: string; readonly value: unknown } },
  ) =>
    screens.prompts.chooseOne(
      message,
      options?.back ? [...choices, { name: options.back.label, value: options.back.value }] : choices,
      defaultValue,
    ),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));
vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public changeValues() {}
  },
}));
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** Cuándo se guardó lo de la base: el 15/11/2026. */
const SAVED_AT = '2026-11-15T15:00:00.000Z';

/** La sesión de los golden, en producción, con lo que ARCA tiene de ese tipo en la base (`saved`, ya cambiado). */
async function productionSession(
  arcaType: number,
  number: number,
  change: (voucher: IssuedVoucher) => IssuedVoucher = (voucher) => voucher,
): Promise<InteractiveSession> {
  const session = createBillingSession();
  const voucher = await session.historyGateway.getVoucher(number, 3, arcaType);

  if (!voucher) {
    throw new Error(`Los fixtures no tienen el ${arcaType} N° ${number}.`);
  }

  const store = memoryVoucherRecordStore([
    // Los fixtures no dicen el tipo de emisión: lo que se guarda es lo autorizado con CAE.
    storedRecord(
      recordFromIssuedVoucher(change({ ...voucher, emissionType: 'CAE' }), { puntoVenta: 3, tipo: arcaType }),
      SAVED_AT,
    ),
  ]);

  localData.store = () => store;

  return { ...session, runtime: { ...session.runtime, environment: 'produccion' } };
}

async function golden(
  name: string,
  steps: Steps,
  session: InteractiveSession,
  run: (session: InteractiveSession) => Promise<unknown>,
) {
  screens = createScreens(steps);
  await recordFlow(screens, () => run(session));
  await expectScreens(screens, name);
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
  localData.store = undefined;
});

/** Como ARCA en producción, con el tipo de emisión: así lo traído se guarda y cuenta en la leyenda. */
function withEmissionType(session: InteractiveSession): InteractiveSession {
  const gateway = session.historyGateway;

  return {
    ...session,
    historyGateway: {
      ...gateway,
      getVoucher: async (...args: Parameters<typeof gateway.getVoucher>) => {
        const voucher = await gateway.getVoucher(...args);

        return voucher ? { ...voucher, emissionType: 'CAE' } : voucher;
      },
    },
  };
}

describe('golden de pantallas: Mis comprobantes en producción (LIBRO-1 PR 3b)', () => {
  it('la lista con lo traído de ARCA y guardado en la leyenda; el detalle de la guardada con el pie', async () =>
    golden(
      'mis-comprobantes/produccion',
      [
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, '00003-00000014'],
        [/¿Qué hacemos con este comprobante/, 'Volver'],
        [/Qué factura C querés ver/, '00003-00000015'],
        [/¿Qué hacemos con este comprobante/, 'Volver'],
        [/Qué factura C querés ver/, BACK],
      ],
      withEmissionType(await productionSession(11, 14)),
      runHistoryFlow,
    ));
});

const debitNoteOverB = [
  [/Sobre qué comprobante/, 'Facturas'],
  [/Qué factura\?/, 'Factura B'],
  [/A qué la asociamos/, 'A una factura'],
  [/Sobre qué factura B/, '00003-00000021'],
  [/Monto de la nota de débito/, '60,50'],
  [/Agregamos/, []],
  [/Emitimos/, 'No, dejar sin emitir'],
] as const;

const debitNote = (session: InteractiveSession) => runNoteFlow(session, 'debito');

describe('golden de pantallas: nota sobre un asociado guardado, en producción (LIBRO-1 PR 3b, decisión 11)', () => {
  it('si lo guardado no coincide con ARCA, la vista previa sale con lo de ARCA y lo avisa', async () =>
    golden(
      'nota-debito/asociado-guardado-distinto',
      debitNoteOverB,
      await productionSession(6, 21, (voucher) => ({ ...voucher, date: '20261109' })),
      debitNote,
    ));

  it('si ARCA no responde al verificarlo, sigue con lo guardado y lo avisa', async () => {
    const session = await productionSession(6, 21);

    await golden(
      'nota-debito/asociado-guardado-sin-respuesta',
      debitNoteOverB,
      {
        ...session,
        historyGateway: {
          ...session.historyGateway,
          getVoucher: async (number, pointOfSale, arcaType) => {
            // La 21 sale de la base: la única consulta es la de la vista previa.
            if (number === 21) {
              throw new Error('socket hang up');
            }

            return session.historyGateway.getVoucher(number, pointOfSale, arcaType);
          },
        },
      },
      debitNote,
    );
  });
});
