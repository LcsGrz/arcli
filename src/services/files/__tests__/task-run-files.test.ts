import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { readTaskMemory, saveTaskRun, taskLogPath } from '../task-run-files';

const MEMORY = { avisado: ['a'], dia: '20261120', fallas: ['No se pudo.'], ultimaVez: '2026-11-20T15:00:00.000Z' };

let folder = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-vuelta-'));
});
afterEach(() => rmSync(folder, { force: true, recursive: true }));

it('guarda la vuelta y suma al registro, solo para el dueño', () => {
  expect(readTaskMemory(folder)).toBeUndefined();

  saveTaskRun(folder, MEMORY, ['uno']);
  saveTaskRun(folder, { ...MEMORY, avisado: [] }, []);
  saveTaskRun(folder, MEMORY, ['dos', 'tres']);

  expect(readTaskMemory(folder)).toEqual(MEMORY);
  expect(readFileSync(taskLogPath(folder), 'utf8')).toBe('uno\ndos\ntres\n');

  if (process.platform !== 'win32') {
    for (const path of [taskLogPath(folder), join(folder, 'vuelta.json')]) {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
  }
});

it.each(['', '{', 'null', '{"dia":1}', '{"dia":"20261120","ultimaVez":"ayer"}'])(
  'una vuelta que no se puede leer (%s) es como ninguna',
  (saved) => {
    writeFileSync(join(folder, 'vuelta.json'), saved);
    expect(readTaskMemory(folder)).toBeUndefined();
  },
);
