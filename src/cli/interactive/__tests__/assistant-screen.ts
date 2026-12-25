import { PassThrough } from 'node:stream';
import { vi } from 'vitest';

import type { GlobalCliOptions } from '../../types';
import { runInteractiveMode } from '../interactive-mode';
import { withOutputGuard } from '../output-guard';

import { VirtualTerminal } from './virtual-terminal';

/**
 * El asistente entero en la pantalla de verdad: las preguntas reales, con teclas, sobre una terminal que interpreta lo que
 * se escribe. Lo usan startup.screen.test.ts y los tests de los pendientes en el asistente.
 */

export const UP = '\u001B[A';
export const DOWN = '\u001B[B';
export const ENTER = '\r';
export const ESCAPE = '\u001B';
export const CTRL_C = '\u0003';
export const BACKSPACE = '\u007F';
/** Readline espera esto despues de un Esc, por si es el comienzo de una secuencia. */
const ESCAPE_WAIT_MS = 600;

export interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly reject: (error: Error) => void;
  readonly resolve: (value: T) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, reject, resolve };
}

export const pause = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

let terminal: VirtualTerminal;
let input: PassThrough;
let run: Promise<void> = Promise.resolve();
let isEnded = true;
let written = 0;
let restore: Array<() => void> = [];

function define(target: object, key: string, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(target, key);

  Object.defineProperty(target, key, { configurable: true, value, writable: true });
  restore.push(() => {
    if (original) {
      Object.defineProperty(target, key, original);
    } else {
      delete (target as Record<string, unknown>)[key];
    }
  });
}

export function resize(columns: number, rows: number): void {
  terminal = new VirtualTerminal(columns, rows);
  define(process.stdout, 'columns', columns);
  define(process.stdout, 'rows', rows);
}

/** Pone la terminal. Con `showsStderr`, los avisos y los errores también se ven, como en una de verdad. */
export function openScreen({ showsStderr = false }: { readonly showsStderr?: boolean } = {}): void {
  written = 0;
  resize(100, 45);
  input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined });
  define(process, 'stdin', input);
  define(process.stdout, 'isTTY', true);

  const write = (chunk: unknown) => {
    written += 1;
    terminal.write(String(chunk));

    return true;
  };

  vi.spyOn(process.stdout, 'write').mockImplementation(write);
  vi.spyOn(process.stderr, 'write').mockImplementation(showsStderr ? write : () => true);
}

/** Cierra el asistente con Ctrl+C, si sigue abierto, y devuelve la terminal de antes. `release` suelta lo que espera. */
export async function closeScreen(release: () => void = () => undefined): Promise<void> {
  for (let turn = 0; turn < 20 && !isEnded; turn += 1) {
    release();
    input.write(CTRL_C);
    await pause();
  }

  restore.reverse().forEach((undo) => undo());
  restore = [];
}

export function start(options?: GlobalCliOptions): void {
  isEnded = false;
  run = withOutputGuard(() => runInteractiveMode(options)).finally(() => {
    isEnded = true;
  });
  run.catch(() => undefined);
}

/** El asistente que corre. */
export const running = () => run;
export const ended = () => isEnded;
/** Cuántas veces se escribió en la terminal. */
export const writes = () => written;

export async function press(...keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    input.write(key);
    await pause(key === ESCAPE ? ESCAPE_WAIT_MS : undefined);
  }
}

export const history = () => terminal.history();
export const lines = () => terminal.screen();
export const text = () => history().join('\n');
export const screen = () => lines().join('\n');
export const count = (pattern: RegExp) => [...text().matchAll(pattern)].length;

/** La fila marcada. */
export const marked = () =>
  lines()
    .filter((line) => line.startsWith('❯ '))
    .map((line) => line.slice(2));
