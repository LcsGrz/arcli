import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { CLIENTS_COPY_26, COPY_26, CUIT, seedClients, seedVouchers } from '../../__tests__/local-data-seed.fixture';
import { withConfigService } from '../../config-service';
import { runLocalDataMenu } from '../local-data.flow';

import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import type { ScriptedAnswer } from './script';

/**
 * Golden de pantallas de Configuración > Datos locales (DATOS-1), con el mecanismo de `screens.golden.test.ts`: cada
 * pregunta y los paneles de `arcli datos`, `datos copias` y `datos restaurar`, sobre bases de SQLite de verdad (las de
 * local-data-seed.fixture.ts) y la hora fija (el nombre de la apartada la lleva). El último, a 40 columnas, sin color y
 * con `ARCLI_ASCII=1`. Para regenerarlos a propósito, `bun run test <archivo> -u` y revisar el diff.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../prompts', () => ({
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const MENU = /datos locales\?/;
const NOW = new Date('2026-12-02T13:00:00.000Z');

let directory = '';

async function golden(name: string, steps: Steps) {
  screens = createScreens([...steps, [MENU, BACK]]);
  await recordFlow(screens, () => runLocalDataMenu());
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

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-datos-golden-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');
  withConfigService((service) => service.setValue('cuit', CUIT));
  await seedVouchers(directory);
  await seedClients(directory);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe('golden de pantallas: Configuración > Datos locales (DATOS-1)', () => {
  it('ver: el panel de arcli datos', () => golden('datos-locales/ver', [[MENU, 'Ver datos locales']]));

  it('copias: las de comprobantes de la sesión y, debajo, las de clientes', () =>
    golden('datos-locales/copias', [[MENU, 'Copias']]));

  it('restaurar: elegir la copia, ver qué pasa, confirmar y el resultado', () =>
    golden('datos-locales/restaurar', [
      [MENU, 'Restaurar una copia'],
      [/copia volvemos/, COPY_26],
      [/Restauramos/, 'Sí, restaurar'],
    ]));

  it('restaurar clientes y decir que no: no toca nada', () =>
    golden('datos-locales/restaurar-no', [
      [MENU, 'Restaurar una copia'],
      [/copia volvemos/, CLIENTS_COPY_26],
      [/Restauramos/, 'No, dejar la actual'],
    ]));

  it('a 40 columnas, sin color y en ASCII: ninguna línea pasa de 40 ni tiene otros símbolos', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden('datos-locales/40-columnas-ascii', [
        [MENU, 'Ver datos locales'],
        [MENU, 'Copias'],
        [MENU, 'Restaurar una copia'],
        [/copia volvemos/, COPY_26],
        [/Restauramos/, 'No, dejar la actual'],
      ]);
    } finally {
      process.stdout.columns = undefined as never;
    }

    // Lo escrito en la terminal: lo de cada "== pantalla ==", hasta la pregunta que sigue.
    let onScreen = false;
    const panels = screens
      .transcript()
      .split('\n')
      .filter((line) => {
        if (line.startsWith('== ') || line.startsWith('? [')) {
          onScreen = line === '== pantalla ==';

          return false;
        }

        return onScreen;
      });

    expect(panels.length).toBeGreaterThan(20);
    // Con 2 de sangría el nombre de 33 caracteres se partía en 40 columnas: baja entero, con 1.
    expect(panels).toContain('|   comprobantes-2026-11-26-120000.db  |');

    expect(panels.filter((line) => line.length > 40)).toEqual([]);
    // eslint-disable-next-line no-control-regex
    expect(panels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
  });

  it('a 40 columnas, restaurar y ver la apartada: el nombre de la copia no se parte', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden('datos-locales/40-columnas-restaurar', [
        [MENU, 'Restaurar una copia'],
        [/copia volvemos/, COPY_26],
        [/Restauramos/, 'Sí, restaurar'],
        [MENU, 'Ver datos locales'],
      ]);
    } finally {
      process.stdout.columns = undefined as never;
    }

    const transcript = screens.transcript().split('\n');

    expect(
      transcript.filter((line) => line.includes('comprobantes-2026-11-26-120000.db') && line.startsWith('|')),
    ).toEqual(['|   comprobantes-2026-11-26-120000.db  |', '|   comprobantes-2026-11-26-120000.db  |']);
    // La apartada en una sola línea, sin la base, `.db` ni cantidad: antes `(comprobantes.reemplazada-` y
    // `2026-12-02-100000.db)`.
    expect(transcript).toContain('|    Apartadas                         |');
    expect(transcript).toContain('|      reemplazada-2026-12-02-100000   |');
  });
});
