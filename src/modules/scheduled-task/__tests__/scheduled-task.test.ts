import { describe, expect, it } from 'vitest';

import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { runsAlone } from '../scheduled-task';
import { taskNotices } from '../scheduled-task.presenter';

import { PATHS, type Platform, taskOn } from './scheduled-task.fixture';

const LOADS = /bootstrap |--user restart |EncodedCommand/;

/** Lo que es igual en los tres sistemas. */
describe.each(Object.keys(PATHS) as Platform[])('%s', (platform) => {
  const taskFiles = (files: ReadonlyMap<string, string>) =>
    [...files.keys()].filter((path) => !path.endsWith('tarea.json'));

  it('sin activarla no sale sola, y preguntarlo no corre ningún programa', () => {
    const { system, task } = taskOn(platform);

    expect(runsAlone(task.status())).toBe(false);
    expect(task.answered()).toBe(false);
    expect(system.commands).toEqual([]);
    expect(system.files.size).toBe(0);
  });

  it('activarla de nuevo deja una sola, y la registra otra vez aunque no haya cambiado nada', async () => {
    const { system, task } = taskOn(platform);

    expect(await task.activate()).toBe('activated');

    const before = new Map(system.files);

    system.commands.length = 0;
    expect(await task.activate()).toBe('unchanged');
    expect(system.files).toEqual(before);
    expect(system.commands.join('\n')).toMatch(LOADS);
    expect(runsAlone(task.status())).toBe(true);
    expect(task.answered()).toBe(true);
  });

  it('ponerla al día, igual, no toca nada', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();
    system.commands.length = 0;

    expect(await task.refresh()).toBe('unchanged');
    expect(system.commands.join('\n')).not.toMatch(LOADS);
  });

  it('si actualizarla falla, sigue la que andaba', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();

    const before = new Map(system.files);
    const { run } = system;
    let failures = 1;

    // Falla la nueva; la de antes se vuelve a cargar.
    system.run = function (command, args) {
      if (LOADS.test([command, ...args].join(' ')) && failures-- > 0) {
        this.loaded = false;

        return { status: 1, stderr: 'no', stdout: '' };
      }

      return run.call(this, command, args);
    };

    const moved = taskOn(platform, { arcli: { cliPath: '/nuevo/index.js', nodePath: '/nuevo/node' } }, system);

    await expect(moved.task.refresh()).rejects.toMatchObject({ code: 'SCHEDULED_TASK_ERROR' });
    expect(system.files).toEqual(before);
    expect(runsAlone(task.status())).toBe(true);
  });

  it.each([true, false])('si no se puede anotar el permiso, queda como estaba (con una de antes: %s)', async (had) => {
    const { system, task } = taskOn(platform);

    if (had) {
      await task.activate();
    }

    const before = new Map(system.files);
    const { write } = system;

    system.write = (path, content) => {
      if (path.endsWith('tarea.json')) {
        throw new Error('disco lleno');
      }

      write.call(system, path, content);
    };

    const moved = taskOn(platform, { arcli: { cliPath: '/nuevo/index.js', nodePath: '/nuevo/node' } }, system);

    await expect(moved.task.activate()).rejects.toMatchObject({ code: 'SCHEDULED_TASK_ERROR' });
    expect(system.files).toEqual(before);
    expect(system.loaded).toBe(had);
  });

  it('si el sistema no la saca, desactivar lo dice y la tarea sigue a la vista', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();

    const before = new Map(system.files);

    system.fails = /bootout |--user stop |\/delete /;

    await expect(task.deactivate()).rejects.toMatchObject({ code: 'SCHEDULED_TASK_ERROR' });
    expect(system.files).toEqual(before);
    expect(task.status()).toMatchObject({ active: true, allowed: true });
  });

  it('desde el caché de npx no se puede, y no toca la que ya está', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();

    const before = new Map(system.files);
    const npx = taskOn(platform, { arcli: { ...PATHS[platform], cliPath: '/_npx/arcli', isTemporary: true } }, system);

    expect(npx.task.canActivate()).toBe(false);

    for (const change of [() => npx.task.activate(), () => npx.task.refresh()]) {
      await expect(change()).rejects.toMatchObject({
        code: 'INPUT_VALIDATION_ERROR',
        message: expect.stringContaining('npx') as string,
      });
    }

    expect(system.files).toEqual(before);
  });

  it('la que permitieron y ya no está se avisa; sin permiso no se avisa ni se corre nada', async () => {
    const { system, task } = taskOn(platform);

    expect(taskNotices(task.status())).toEqual([]);
    expect(system.commands).toEqual([]);

    await task.activate();
    expect(taskNotices(task.status())).toEqual([]);

    system.loaded = false;
    expect(taskNotices(task.status())).toEqual([expect.stringContaining('no está activa')]);

    await task.deactivate();
    expect(taskNotices(task.status())).toEqual([]);
  });

  it('una que apunta a un ARCLI que ya no está no sale sola, y activarla la arregla', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();
    system.programs.delete(PATHS[platform].nodePath);

    expect(task.status()).toMatchObject({ active: true, missing: PATHS[platform].nodePath });
    expect(runsAlone(task.status())).toBe(false);

    const moved = taskOn(platform, { arcli: { cliPath: PATHS[platform].cliPath, nodePath: '/nuevo/node' } }, system);

    expect(await moved.task.activate()).toBe('updated');
    expect(runsAlone(moved.task.status())).toBe(true);
  });

  it('desactivarla la saca con sus archivos, y no se vuelve a preguntar', async () => {
    const { system, task } = taskOn(platform);

    await task.activate();

    expect(await task.deactivate()).toBe(true);
    expect(system.loaded).toBe(false);
    expect(taskFiles(system.files)).toEqual([]);
    expect(runsAlone(task.status())).toBe(false);
    expect(task.answered()).toBe(true);
    expect(await task.deactivate()).toBe(false);
  });

  it('desactivar sin tarea lo dice y termina bien', async () => {
    expect(await taskOn(platform).task.deactivate()).toBe(false);
  });

  it('si el sistema no la carga, no queda ningún archivo que la cargue después', async () => {
    const system = createFakeTaskSystem(platform);

    system.fails = LOADS;

    const { task } = taskOn(platform, {}, system);

    await expect(task.activate()).rejects.toMatchObject({ code: 'SCHEDULED_TASK_ERROR' });
    expect(system.files.size).toBe(0);
    expect(task.answered()).toBe(false);
  });

  it('la de otra carpeta de datos es otra', async () => {
    const { system, task } = taskOn(platform);
    const other = taskOn(platform, { folder: '/otra', suffix: '-1a2b3c4d' }, createFakeTaskSystem(platform));

    await task.activate();
    await other.task.activate();

    if (platform !== 'win32') {
      expect(other.task.status().path).not.toBe(task.status().path);
    }

    expect(system.commands.at(-1)).not.toBe(other.system.commands.at(-1));
  });

  it('el programa armado se abre solo, sin Node', async () => {
    const { system, task } = taskOn(platform, { arcli: { cliPath: '/programas/arcli' } });

    await task.activate();
    expect([...system.files.values()].join('')).toContain('/programas/arcli');
    expect([...system.files.values()].join('')).not.toContain('node');
  });

  it('desde el código fuente no se puede, y lo dice', async () => {
    const { system, task } = taskOn(platform, { arcli: {} });

    expect(task.canActivate()).toBe(false);
    await expect(task.activate()).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(system.files.size).toBe(0);
  });

  it('lo guardado roto es como si no estuviera', () => {
    const { system, task } = taskOn(platform);

    task.decline();
    expect(task.answered()).toBe(true);

    for (const [path] of system.files) {
      system.files.set(path, '{');
    }

    expect(task.answered()).toBe(false);
  });
});

it.each(['darwin', 'linux', 'win32'] as const)(
  'en %s, un ARCLI_EMISOR de la computadora no la deja en un solo CUIT',
  async (platform) => {
    const { system, task } = taskOn(platform);

    await task.activate();
    expect([...system.files.values()].join('\n')).toMatch(/ARCLI_EMISOR(?:<\/key>\s*<string><\/string>|="|"\) = "")/);
  },
);
