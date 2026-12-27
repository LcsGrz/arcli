import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { waitForConnection } from '../../../services/arca/connection';
import { installedArcli } from '../../../services/process/installed-arcli';
import { notify } from '../../../services/process/notifier';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { stripAnsi } from '../../../ui';
import { confirm } from '../../interactive/prompts';
import { openStatusHeader } from '../../interactive/status-header';

import { answering, arca, arcaIsDown, location, readConfig, rows, run, seen, writeConfig } from './pendientes.fixture';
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
import { addOtherIssuer, correr, jsonOf, on, OTHER_CUIT, programada, states } from './programadas.fixture';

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
vi.mock('../../../services/arca/connection', () => ({ waitForConnection: vi.fn() }));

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

describe('una permitida que dejó de andar', () => {
  const NOTICE = /no está activa: no van a salir solos.*arcli programadas activar/;
  /** El menú del asistente. */
  const header = () => {
    const opened = openStatusHeader({});

    opened.cancel();

    return seen({ code: 0, stderr: '', stdout: opened.text() });
  };

  it('se avisa en el menú y después de emitir, también con --json', async () => {
    await activar('--confirmar');
    expect(header()).not.toMatch(NOTICE);
    expect(seen(await run(...FC, '--emitir', '--testing'))).not.toMatch(NOTICE);

    system.loaded = false;
    expect(header()).toMatch(NOTICE);
    expect(seen(await run(...FC, '--emitir', '--testing', '--pv', '4'))).toMatch(NOTICE);

    const result = await run(...FE, '--emitir', '--testing', '--json');

    expect(jsonOf(result)).toHaveProperty('cae');
    expect(stripAnsi(result.stderr).replace(/[\s╏]+/g, ' ')).toMatch(NOTICE);
  });

  it('también al emitir uno que había quedado pendiente', async () => {
    await activar('--confirmar');
    arcaIsDown(['FECompUltimoAutorizado', 'FEDummy']);
    await run(...FC, '--emitir', '--testing', '--dejar-pendiente');
    expect(states()).toEqual(['sin-enviar']);

    arca().respond(() => undefined);
    system.loaded = false;

    const result = await run('pendientes', 'reintentar', '--emitir', '--testing');

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(NOTICE);
  });

  it('sin permiso no se corre ningún programa, ni en el menú ni al emitir', async () => {
    header();
    await run(...FC, '--emitir', '--testing');
    expect(system.commands).toEqual([]);
  });

  it('que no se pueda mirar no frena nada', async () => {
    await activar('--confirmar');
    vi.mocked(openTaskSystem).mockImplementation(() => {
      throw new Error('sin permiso');
    });
    expect((await run(...FC, '--emitir', '--testing')).code).toBe(0);
    expect(header()).not.toMatch(NOTICE);
  });

  it('al programar se arregla la que abre algo que no está, sin decir antes que no sale sola', async () => {
    await activar('--confirmar');
    system.programs.delete(ARCLI.nodePath);
    system.programs.add('/nuevo/node');
    vi.mocked(installedArcli).mockReturnValue({ ...ARCLI, nodePath: '/nuevo/node' });
    answering(true);

    const text = seen(await run(...FC, '--programar', '20/11/2026', '--testing'));

    expect(text).toContain('Se actualizó la tarea');
    expect(text).not.toContain('No sale solo');
    expect(plist()).toContain('/nuevo/node');
  });

  it('desde npx no se puede activar, y programar no toca la que está', async () => {
    await activar('--confirmar');

    const before = plist();

    vi.mocked(installedArcli).mockReturnValue({ ...ARCLI, cliPath: '/_npx/a/index.js', isTemporary: true });
    answering(true);

    expect((await activar('--confirmar')).stderr).toMatch(/npx/);
    const scheduled = await run(...FC, '--programar', '20/11/2026', '--emitir', '--testing');

    expect(scheduled.code).toBe(0);
    expect(seen(scheduled)).not.toContain('npx');
    expect(plist()).toBe(before);
  });
});

it('la pregunta y el resultado de activar dicen cuántos ya tocan', async () => {
  answering(true);
  expect(seen(await activar('--confirmar'))).not.toContain('ya toca');
  await run('programadas', 'desactivar');

  await programada(FC, '18/11/2026');
  await programada(FE, '19/11/2026');

  const one = seen(await activar());

  expect(one.match(/Hay 1 que ya toca: sale en la próxima hora, desde las 8\./g)).toHaveLength(2);

  on(19);
  expect(seen(await activar())).toContain('Hay 2 que ya tocan: salen en la próxima hora, desde las 8.');
  // El del 18 pasó sus 3 días: ya no sale solo.
  on(22);
  expect(seen(await activar())).toContain('Hay 1 que ya toca');
});

describe('la vuelta de la tarea', () => {
  /** A esa hora de Argentina, con la computadora en cualquier zona horaria. */
  const at = (day: number, hour: number, minute = 0) =>
    vi.setSystemTime(new Date(Date.UTC(2026, 10, day, hour + 3, minute)));

  it('hasta las 7:59 no hace nada, ni al activarla; a las 8:00 sale', async () => {
    await programada(FC);
    await activar('--confirmar');

    for (const [hour, minute] of [
      [0, 10],
      [7, 59],
    ] as const) {
      at(20, hour, minute);
      expect(await laTarea()).toMatchObject({ code: 0, stderr: '', stdout: '' });
    }

    expect(arca().requests).toEqual([]);
    expect(waitForConnection).not.toHaveBeenCalled();
    expect(notified()).toEqual([]);
    expect(existsSync(join(location().dataDirectory, 'programadas', 'vuelta.json'))).toBe(false);
    expect(states()).toEqual(['programado']);

    at(20, 8);
    await laTarea();
    expect(authorized()).toEqual([NEXT]);
  });

  it('el que quedó de ayer sale a las 8 de hoy, no al cambiar el día', async () => {
    await programada(FC);
    vi.mocked(waitForConnection).mockResolvedValue(false);
    at(20, 23, 10);
    await laTarea();
    expect(notified()).toHaveLength(1);

    vi.mocked(waitForConnection).mockClear().mockResolvedValue(true);
    at(21, 0, 10);
    await laTarea();
    expect(waitForConnection).not.toHaveBeenCalled();
    expect(states()).toEqual(['programado']);
    expect(notified()).toHaveLength(1);

    at(21, 8);
    await laTarea();
    expect(authorized()).toEqual([NEXT]);
  });

  it('a mano sale a cualquier hora', async () => {
    await programada(FC);
    at(20, 7, 59);
    await correr();
    expect(authorized()).toEqual([NEXT]);
  });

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

  it('si falla uno que se repite, el registro dice que sigue y cómo cortarlo', async () => {
    await activar('--confirmar');
    await programada(FC, '20/11/2026', '--repetir', 'mensual');
    on(20);
    arcaRejects(10_048);
    await laTarea();

    const next = rows().find(({ estado }) => estado === 'programado')!;

    expect(log()).toMatch(
      new RegExp(
        `Motivo: rechazado\\. Se sigue repitiendo todos los meses: el próximo es del 20/12/2026.*programadas cancelar ${next.id.slice(0, 8)}`,
      ),
    );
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
    expect(notified().slice(1)).toEqual([expect.stringMatching(/^1 programado sin resolver\./)]);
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

  it('se fija en el servidor del entorno de cada uno', async () => {
    await programada(FC);
    on(20);
    vi.mocked(waitForConnection).mockImplementation((environment) => Promise.resolve(environment === 'produccion'));

    await laTarea();
    expect(vi.mocked(waitForConnection).mock.calls).toEqual([['testing']]);
    expect(states()).toEqual(['programado']);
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

  it('el motivo de la que falló se ve en la lista hasta que una vuelta sale bien', async () => {
    const noCertificate = { cert: { testing: '/no/esta.crt' } };
    const { cert } = readConfig();

    await programada(FC);
    await activar('--confirmar');
    on(20);
    writeConfig(noCertificate);

    expect((await laTarea()).code).toBe(1);
    // No se arregla solo: no promete que se prueba cada hora.
    expect(notified()).toEqual(['1 programado no pudo salir.\nMiralo con arcli programadas.']);

    const why =
      /ARCLI miró por última vez, el 20\/11\/2026 12:00, no se pudo emitir un comprobante programado.*esta\.crt/;

    expect((await lista()).avisos).toEqual([expect.stringMatching(why)]);
    expect(seen(await run('programadas'))).toMatch(why);

    writeConfig({ cert });
    await laTarea();
    expect(authorized()).toEqual([NEXT]);
    expect((await lista()).avisos).toEqual([]);
  });

  it('sin conexión, la lista también lo dice', async () => {
    await programada(FC);
    await activar('--confirmar');
    on(20);
    vi.mocked(waitForConnection).mockResolvedValue(false);
    await laTarea();

    expect((await lista()).avisos).toEqual([expect.stringMatching(/No hay conexión con ARCA/)]);
    await run('programadas', 'desactivar');
    expect((await lista()).avisos).toEqual([]);
  });

  it.each([
    ['sin certificado', () => writeConfig({ cert: { testing: '/no/esta.crt' } })],
    ['sin conexión', () => vi.mocked(waitForConnection).mockResolvedValue(false)],
  ])('al que se le pasó el plazo deja de esperar aunque no se pueda emitir: %s', async (_name, breakIt) => {
    await programada(FC);
    await programada(FE, '24/11/2026');
    on(24);
    breakIt();

    expect((await laTarea()).code).toBe(1);
    expect(states()).toEqual(['sin-enviar', 'programado']);
    expect((await lista()).programadas[0].error).toMatchObject({ codigo: 'a-destiempo' });
    expect(emissions()).toEqual([]);
    expect(notified()[0]).toMatch(/^Factura C .*: no se emitió\.\n1 programado /);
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

  it('con varios CUIT cuenta y emite los de todos, sea cual sea el que está en uso', async () => {
    const { cuit } = location();

    await addOtherIssuer();
    await programada(FC, undefined, '--emisor', cuit);
    await programada(FC, undefined, '--emisor', 'estudio');
    await run('emisores', 'usar', 'estudio');
    on(20);

    expect(seen(await activar('--confirmar'))).toContain('Hay 2 que ya tocan');
    expect((await laTarea()).code).toBe(0);

    const sent = emissions().map((emission) => JSON.stringify(emission));

    expect(sent).toHaveLength(2);
    expect(sent.filter((emission) => emission.includes(cuit))).toHaveLength(1);
    expect(sent.filter((emission) => emission.includes(OTHER_CUIT))).toHaveLength(1);
    // Con cuál se emitió cada una se ve en la notificación.
    expect(notified().join('\n')).toContain(' con estudio');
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
