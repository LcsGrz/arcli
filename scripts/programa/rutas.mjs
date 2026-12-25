import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
/** Donde queda el programa armado. */
export const PROGRAM = join(ROOT, 'build', 'programa', process.platform === 'win32' ? 'arcli.exe' : 'arcli');
