import { describe, expect, it } from 'vitest';

import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { runsAlone } from '../scheduled-task';

import { PATHS, type Platform, taskOn } from './scheduled-task.fixture';

/** Lo que es igual en los tres sistemas. */
describe.each(['darwin', 'win32'] as Platform[])('%s', (platform) => {
  const taskFiles = (files: ReadonlyMap<string, string>) =>
    [...files.keys()].filter((path) => !path.endsWith('tarea.json'));

  it('sin activarla no sale sola, y preguntarlo no corre ningún programa', () => {
    const { system, task } = taskOn(platform);

    expect(runsAlone(task.status())).toBe(false);
    expect(task.answered()).toBe(false);
    expect(system.commands).toEqual([]);
    expect(system.files.size).toBe(0);
  });

  it('activarla dos veces deja una sola, y la segunda no toca nada', async () => {
    const { system, task } = taskOn(platform);

    expect(await task.activate()).toBe('activated');

    const before = new Map(system.files);

    system.commands.length = 0;
    expect(await task.activate()).toBe('unchanged');
    expect(system.files).toEqual(before);
    expect(system.commands.join('\n')).not.toMatch(/bootstrap|bootout|enable --now|EncodedCommand/);
    expect(runsAlone(task.status())).toBe(true);
    expect(task.answered()).toBe(true);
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

    system.fails = /bootstrap|enable --now|EncodedCommand/;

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
