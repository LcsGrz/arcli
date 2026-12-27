import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { openTaskSystem } from '../task-system';

/** El adaptador de verdad, en una carpeta temporal y sin correr nada. */
vi.mock('../system-guard', () => ({ assertSystemAllowed: () => undefined }));

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-tarea-'));
});
afterEach(() => {
  rmSync(folder, { force: true, recursive: true });
});

it('escribe entero, solo para el usuario, y crea la carpeta', () => {
  const system = openTaskSystem();
  const path = join(folder, 'LaunchAgents', 'x.plist');

  expect(system.read(path)).toBeUndefined();
  system.write(path, 'uno');
  system.write(path, 'dos ñ');

  expect(readFileSync(path, 'utf8')).toBe('dos ñ');
  expect(readdirSync(join(folder, 'LaunchAgents'))).toEqual(['x.plist']);

  if (process.platform !== 'win32') {
    expect(statSync(path).mode & 0o777).toBe(0o600);
  }

  system.remove(path);
  system.remove(path);
  expect(system.exists(path)).toBe(false);
});
