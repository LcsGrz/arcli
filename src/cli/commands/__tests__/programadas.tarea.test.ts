import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { waitForConnection } from '../../../services/process/connection';
import { installedArcli } from '../../../services/process/installed-arcli';
import { notify } from '../../../services/process/notifier';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { confirm } from '../../interactive/prompts';

import { answering, arca, arcaIsDown, location, rows, run, seen, writeConfig } from './pendientes.fixture';
import {
  arcaRejects,
  authorized,
  CTRL_C,
  emissions,
  FC,
  FE,
  NEXT,
  useRetryCommand,
} from './pendientes.reintentar.fixture';
import { correr, jsonOf, on, programada, states } from './programadas.fixture';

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
vi.mock('../../../services/process/notifier', () => ({ notify: vi.fn() }));
vi.mock('../../../services/process/connection', () => ({ waitForConnection: vi.fn() }));

const ARCLI = { cliPath: '/opt/arcli/dist/cli/index.js', nodePath: '/opt/node' };

useRetryCommand();

let system: FakeTaskSystem;

beforeEach(() => {
  system = createFakeTaskSystem();
  Object.values(ARCLI).forEach((path) => system.programs.add(path));
  vi.mocked(openTaskSystem).mockReturnValue(system);
  vi.mocked(installedArcli).mockReturnValue(ARCLI);
  vi.mocked(waitForConnection).mockReset().mockResolvedValue(true);
  vi.mocked(notify).mockReset().mockResolvedValue(true);
});

const plist = () => [...system.files.entries()].find(([path]) => path.endsWith('.plist'))?.[1];
const questions = () => vi.mocked(confirm).mock.calls.map(([question]) => question);
const activar = (...args: readonly string[]) => run('programadas', 'activar', ...args);
const lista = async () => jsonOf(await run('programadas', '--json'));
/** Como lo corre el sistema: sin terminal y con las variables de la tarea. */
const laTarea = async () => {
  vi.stubEnv('ARCLI_TAREA', '1');

  try {
    return await run('programadas', 'correr');
  } finally {
    vi.stubEnv('ARCLI_TAREA', undefined);
  }
};
const notified = () => vi.mocked(notify).mock.calls.map(([, text]) => text.replaceAll('\u00a0', ' '));
const logPath = () => join(location().dataDirectory, 'programadas', 'registro.log');
const log = () => (existsSync(logPath()) ? readFileSync(logPath(), 'utf8').replaceAll('\u00a0', ' ') : '');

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

describe('la vuelta de la tarea', () => {
  it('sale el día que toca, una sola vez y sin nadie, y avisa sin decir a quién', async () => {
    await programada(FC);
    await activar('--confirmar');

    // El día antes, nada: ni se conecta ni avisa.
    on(19);
    expect((await laTarea()).code).toBe(0);
    expect(arca().requests).toEqual([]);
    expect(waitForConnection).not.toHaveBeenCalled();
    expect(notified()).toEqual([]);
    expect(log()).toBe('');

    on(20);
    expect((await laTarea()).code).toBe(0);
    expect((await laTarea()).code).toBe(0);
    expect(authorized()).toEqual([NEXT]);
    expect(notified()).toEqual([expect.stringMatching(/^Se emitió Factura C 0*3-\d+ por \$ 1\.000 \(testing\)\.$/)]);
    expect(log()).toMatch(/^20\/11\/2026 12:00 Se emitió Factura C .*\n$/);
    expect(seen(await run('programadas'))).toMatch(/Salen solos ese día.*última vez el 20\/11\/2026 12:00/);

    if (process.platform !== 'win32') {
      expect(statSync(logPath()).mode & 0o777).toBe(0o600);
    }
  });

  it('dos a la vez, la tarea y la persona: sale una', async () => {
    await programada(FC);
    on(20);
    vi.stubEnv('ARCLI_TAREA', '1');

    const { runScheduled } = await import('../scheduled-run.action');
    const { createProgram } = await import('../../program');
    const command = () =>
      createProgram()
        .commands.find((entry) => entry.name() === 'programadas')!
        .commands.find((entry) => entry.name() === 'correr')!;
    const [one, other] = [command(), command()];
    const spies = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write').mockReturnValue(true));

    await Promise.all([runScheduled(one), runScheduled(other)]);
    spies.forEach((spy) => spy.mockRestore());

    expect(authorized()).toEqual([NEXT]);
  });

  it('si lo corre la persona no hay notificación ni registro', async () => {
    await programada(FC);
    on(20);
    await correr();

    expect(authorized()).toEqual([NEXT]);
    expect(notify).not.toHaveBeenCalled();
    expect(existsSync(join(location().dataDirectory, 'programadas'))).toBe(false);
  });

  it('lo que no salió se avisa una vez por día, no cada hora', async () => {
    await programada(FC);
    on(20);
    arcaRejects(10_048);

    expect((await laTarea()).code).toBe(2);
    expect(notified()).toEqual([expect.stringMatching(/no se emitió\.\nMiralo con arcli programadas\.$/)]);
    expect(log()).toContain('Motivo: rechazado.');

    await laTarea();
    await laTarea();
    expect(notified()).toHaveLength(1);

    on(21);
    await laTarea();
    await laTarea();
    expect(notified().slice(1)).toEqual([expect.stringMatching(/^1 programado de otro día sin resolver\./)]);
  });

  it('sin internet no se toca ninguno: siguen programados y salen cuando vuelve', async () => {
    await programada(FC);
    await programada(FE);
    on(20);
    vi.mocked(waitForConnection).mockResolvedValue(false);

    // Programar una factura E consulta sus tablas: acá se cuentan solo los pedidos de la tarea.
    const before = arca().requests.length;

    expect((await laTarea()).code).toBe(1);
    await laTarea();
    expect(states()).toEqual(['programado', 'programado']);
    expect(arca().requests).toHaveLength(before);
    expect(notified()).toEqual([expect.stringMatching(/^2 programados todavía no salieron: se prueba cada hora\./)]);

    vi.mocked(waitForConnection).mockResolvedValue(true);
    expect((await laTarea()).code).toBe(0);
    expect(authorized()).toHaveLength(2);
    expect(notified()).toHaveLength(2);
  });

  it('con internet y ARCA caída, va a los pendientes como siempre', async () => {
    await programada(FC);
    on(20);
    arcaIsDown(['FECompUltimoAutorizado', 'FECompConsultar', 'FECAESolicitar', 'FEDummy']);

    await laTarea();
    expect(states()).toEqual(['sin-enviar']);
    expect(emissions()).toEqual([]);
    expect(notified()).toEqual([expect.stringContaining('no se emitió')]);
  });

  it('que la notificación falle no cambia el resultado ni el código', async () => {
    await programada(FC);
    on(20);
    vi.mocked(notify).mockRejectedValue(new Error('sin permiso'));

    expect((await laTarea()).code).toBe(0);
    expect(rows()[0]).toMatchObject({ estado: 'emitido' });
  });

  it('con json=true en la config, avisa igual antes del error', async () => {
    writeConfig({ output: { jsonPorDefecto: true } });
    await programada(FC);
    on(20);
    arcaRejects(10_048);

    expect((await laTarea()).code).toBe(2);
    expect(notified()).toHaveLength(1);
  });

  it('si falla entera, por ejemplo sin CUIT, avisa una vez por día', async () => {
    on(20);
    writeConfig({ cuit: undefined });

    expect((await laTarea()).code).toBe(1);
    await laTarea();
    expect(notified()).toEqual([expect.stringContaining('No se pudieron emitir los comprobantes programados')]);
  });
});

it('nada quedó en la carpeta personal', () => {
  expect(existsSync(join(homedir(), 'Library'))).toBe(false);
});
