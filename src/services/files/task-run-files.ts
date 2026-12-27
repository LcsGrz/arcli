import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fieldsOf } from '../../lib/objects/fields-of';
import type { TaskMemory } from '../../modules/scheduled-task/task-run';

import { appendCappedLog } from './capped-log';
import { writeOwnerOnlyFiles } from './write-owner-only-files';

const MEMORY = 'vuelta.json';
/** Unos dos mil comprobantes. */
const MAX_LOG_BYTES = 256 * 1024;

export const taskLogPath = (folder: string): string => join(folder, 'registro.log');

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((text) => typeof text === 'string') : [];

/** Lo de la última vuelta de la tarea. Roto o sin leer, como si no hubiera. */
export function readTaskMemory(folder: string): TaskMemory | undefined {
  try {
    const path = join(folder, MEMORY);
    const { avisado, dia, fallas, ultimaVez } = fieldsOf(
      existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined,
    );

    return typeof dia === 'string' && typeof ultimaVez === 'string' && !Number.isNaN(Date.parse(ultimaVez))
      ? { avisado: texts(avisado), dia, fallas: texts(fallas), ultimaVez }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Guarda la vuelta y suma lo que pasó al registro. */
export function saveTaskRun(folder: string, memory: TaskMemory, log: readonly string[]): void {
  writeOwnerOnlyFiles(folder, [{ data: Buffer.from(`${JSON.stringify(memory)}\n`), name: MEMORY }], { replace: true });

  if (log.length > 0) {
    appendCappedLog(taskLogPath(folder), log, MAX_LOG_BYTES);
  }
}
