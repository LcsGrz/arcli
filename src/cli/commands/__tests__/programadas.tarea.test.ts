import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { installedArcli } from '../../../services/process/installed-arcli';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { confirm } from '../../interactive/prompts';

import { answering, location, run, seen } from './pendientes.fixture';
import { CTRL_C, FC, useRetryCommand } from './pendientes.reintentar.fixture';
import { jsonOf, programada, states } from './programadas.fixture';

/**
 * La tarea del sistema que emite los programados, con el programa entero y el sistema operativo en memoria: no se instala
 * nada ni sale ninguna notificación. Hoy es el miércoles 18/11/2026.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: vi.fn() }));
vi.mock('../../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));

const ARCLI = { cliPath: '/opt/arcli/dist/cli/index.js', nodePath: '/opt/node' };

useRetryCommand();

let system: FakeTaskSystem;

beforeEach(() => {
  system = createFakeTaskSystem();
  Object.values(ARCLI).forEach((path) => system.programs.add(path));
  vi.mocked(openTaskSystem).mockReturnValue(system);
  vi.mocked(installedArcli).mockReturnValue(ARCLI);
});

const plist = () => [...system.files.entries()].find(([path]) => path.endsWith('.plist'))?.[1];
const questions = () => vi.mocked(confirm).mock.calls.map(([question]) => question);
const activar = (...args: readonly string[]) => run('programadas', 'activar', ...args);
const lista = async () => jsonOf(await run('programadas', '--json'));
const logPath = () => join(location().dataDirectory, 'programadas', 'registro.log');

describe('programar en una terminal', () => {
  const programarEnTerminal = (...args: readonly string[]) =>
    run(...FC, '--programar', '20/11/2026', '--testing', ...args);

  it('la primera vez pregunta, después de guardarlo, y con sí deja la tarea', async () => {
    answering(true, () => {
      // Cuando pregunta por la tarea ya está guardado: un corte ahí no lo pierde.
      if (questions().length === 2) {
        expect(states()).toEqual(['programado']);
        expect(plist()).toBeUndefined();
      }
    });

    const text = seen(await programarEnTerminal());

    expect(questions()[1]).toContain('¿Querés que ARCLI lo emita solo ese día?');
    expect(text).toMatch(/LaunchAgents.*com\.github\.lcsgrz\.arcli\.programadas.*arcli programadas desactivar/);
    expect(text).toContain('Listo: desde ahora los programados salen solos');
    expect(text).not.toContain('No sale solo');
    expect(plist()).toContain('/opt/arcli/dist/cli/index.js');
    expect(plist()).toContain(location().dataDirectory);
    expect(system.loaded).toBe(true);

    // La segunda ya no pregunta, y dice que sale solo.
    const again = seen(await programarEnTerminal('--pv', '4'));

    expect(questions()).toHaveLength(3);
    expect(again).toContain('Sale solo ese día');
  });

  it('con --emitir también pregunta por la tarea', async () => {
    answering(true);
    await programarEnTerminal('--emitir');

    expect(questions()).toEqual([expect.stringContaining('emita solo')]);
    expect(system.loaded).toBe(true);
  });

  it('con no, queda como hoy, dice el comando y no se vuelve a preguntar', async () => {
    answering(false);

    const text = seen(await programarEnTerminal('--emitir'));

    expect(text).toMatch(/No sale solo.*arcli programadas activar/);
    expect(plist()).toBeUndefined();

    const again = seen(await programarEnTerminal('--emitir', '--pv', '4'));

    expect(questions()).toHaveLength(1);
    expect(again).toMatch(/No sale solo.*arcli programadas correr.*arcli programadas activar/);
  });

  it('Ctrl+C en la pregunta no pierde lo programado, y se pregunta la próxima', async () => {
    answering(CTRL_C);

    const { code } = await programarEnTerminal('--emitir');

    expect(code).toBe(0);
    expect(states()).toEqual(['programado']);
    expect(plist()).toBeUndefined();

    answering(false);
    await programarEnTerminal('--emitir', '--pv', '4');
    expect(questions()).toHaveLength(2);
  });

  it('si el sistema no deja crearla, queda programado y lo dice', async () => {
    answering(true);
    system.fails = /bootstrap/;

    const result = await programarEnTerminal('--emitir');

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/No se pudo crear la tarea.*arcli programadas correr/);
    expect(states()).toEqual(['programado']);
    expect(plist()).toBeUndefined();
  });

  it('donde no se puede no pregunta', async () => {
    vi.mocked(openTaskSystem).mockReturnValue(
      Object.assign(createFakeTaskSystem('linux'), { fails: /systemctl/ }) as FakeTaskSystem,
    );
    answering(true);
    await programarEnTerminal('--emitir');

    expect(questions()).toEqual([]);
  });

  it('con otro Node, pone al día la tarea ya permitida', async () => {
    await activar('--confirmar');
    system.programs.add('/nuevo/node');
    vi.mocked(installedArcli).mockReturnValue({ ...ARCLI, nodePath: '/nuevo/node' });
    answering(true);

    const text = seen(await programarEnTerminal('--emitir'));

    expect(questions()).toEqual([]);
    expect(text).toContain('Se actualizó la tarea');
    expect(plist()).toContain('/nuevo/node');
  });
});

it('sin terminal, --programar nunca crea la tarea, y avisa', async () => {
  const saved = await programada(FC);

  expect(saved.avisos.join(' ')).toMatch(/No sale solo.*arcli programadas activar/);
  expect(system.files.size).toBe(0);
  expect(system.commands).toEqual([]);

  const text = seen(await run(...FC, '--pv', '4', '--programar', '20/11/2026', '--emitir', '--testing'));

  expect(text).toMatch(/No sale solo.*arcli programadas activar/);
  expect(system.files.size).toBe(0);
});

it('activada, --programar --json ya no avisa', async () => {
  await activar('--confirmar');
  expect((await programada(FC)).avisos).toEqual([]);
});

describe('activar y desactivar', () => {
  it('sin terminal o con --json hace falta --confirmar', async () => {
    for (const args of [[], ['--json']]) {
      const result = await activar(...args);

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('--confirmar');
      expect(system.files.size).toBe(0);
    }
  });

  it('en una terminal pregunta: con no, no crea nada', async () => {
    answering(false);

    const result = await activar();

    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(/Queda en .*LaunchAgents/);
    expect(system.files.size).toBe(0);
  });

  it('--json', async () => {
    expect(jsonOf(await activar('--confirmar', '--json'))).toEqual({
      registro: logPath(),
      resultado: 'activada',
      salenSolas: true,
      tarea: expect.stringMatching(/programadas-[0-9a-f]{8}\.plist$/) as string,
    });
    // Ya permitida: ni pregunta ni pide el flag.
    expect(jsonOf(await activar('--json'))).toMatchObject({ resultado: 'sin-cambios' });
    expect(await lista()).toEqual({ avisos: [], programadas: [], salenSolas: true });
    expect(jsonOf(await run('programadas', 'desactivar', '--json'))).toEqual({
      resultado: 'desactivada',
      salenSolas: false,
    });
    expect(jsonOf(await run('programadas', 'desactivar', '--json'))).toEqual({
      resultado: 'sin-tarea',
      salenSolas: false,
    });
    expect(await lista()).toMatchObject({ salenSolas: false });
  });

  it('desactivar no toca lo programado', async () => {
    await programada(FC);
    await activar('--confirmar');

    expect(seen(await run('programadas', 'desactivar'))).toContain('Siguen guardados');
    expect(states()).toEqual(['programado']);
    expect(system.loaded).toBe(false);
  });

  it('si la tarea abre un ARCLI que ya no está, la lista lo dice', async () => {
    await activar('--confirmar');
    system.programs.delete(ARCLI.nodePath);

    const { avisos, salenSolas } = await lista();

    expect(salenSolas).toBe(false);
    expect(avisos).toEqual([expect.stringMatching(/\/opt\/node, que ya no está.*arcli programadas activar/)]);
    expect(seen(await run('programadas'))).toContain('No salen solos');
  });

  it('sin systemd explica cómo hacerlo con cron', async () => {
    vi.mocked(openTaskSystem).mockReturnValue(
      Object.assign(createFakeTaskSystem('linux'), { fails: /systemctl/ }) as FakeTaskSystem,
    );

    const result = await activar('--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'SCHEDULED_TASK_ERROR',
      sugerencia: expect.stringContaining('crontab -e') as string,
    });
  });
});

it('nada quedó en la carpeta personal', () => {
  expect(existsSync(join(homedir(), 'Library'))).toBe(false);
});
