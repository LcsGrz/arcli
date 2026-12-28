import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, vi } from 'vitest';

import { stripAnsi } from '../../../ui';

import { location, rows, type Run, run } from './pendientes.fixture';
import { emissions, FC, FE as FE_OF_SERVICES } from './pendientes.reintentar.fixture';

/** Programar y correr con el programa entero. Hoy es el miércoles 18/11/2026. */

export const OTHER_CUIT = '30709965812';

/** `FE` de otros conceptos: en una de servicios la cotización no se escribe. */
export const FE = [...FE_OF_SERVICES, '--tipo-expo', '4'];
/** Una de cada servicio de ARCA. */
export const SERVICES = [
  { args: FC, name: 'fc' },
  { args: FE, name: 'fe' },
] as const;

export type Json = Readonly<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const jsonOf = ({ stderr, stdout }: Run): Json => {
  expect(stdout, stderr).toMatch(/^\s*\{/);

  return JSON.parse(stripAnsi(stdout)) as Json;
};
/** El día `day` de noviembre, al mediodía. */
export const on = (day: number) => vi.setSystemTime(new Date(Date.UTC(2026, 10, day, 15)));
export const programar = (args: readonly string[], date = '20/11/2026', ...more: readonly string[]) =>
  run(...args, '--programar', date, '--emitir', '--testing', ...more);
export const programada = async (args: readonly string[], date?: string, ...more: readonly string[]) => {
  const result = await programar(args, date, '--json', ...more);

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
};
export const correr = async (...args: readonly string[]) => {
  const result = await run('programadas', 'correr', ...args, '--json');

  return { ...result, json: jsonOf(result) };
};
export const lista = async (...args: readonly string[]) =>
  jsonOf(await run('programadas', ...args, '--json')).programadas as readonly Json[];
export const outcomes = ({ resultados }: Json) =>
  (resultados as readonly Json[]).map(({ motivo, resultado }) => (motivo ? `${resultado}: ${motivo}` : resultado));
export const states = () => rows().map(({ estado }) => estado);
export const lastSent = () => JSON.stringify(emissions().at(-1));

/** El segundo CUIT, con el mismo certificado ficticio. */
export async function addOtherIssuer(changes: object = {}): Promise<void> {
  await run('emisores', 'agregar', OTHER_CUIT, '--alias', 'estudio');

  const { cuit, dataDirectory } = location();
  const configOf = (owner: string) => join(dataDirectory, 'datos', owner, 'config.json');
  const saved = JSON.parse(readFileSync(configOf(cuit), 'utf8')) as object;

  writeFileSync(configOf(OTHER_CUIT), JSON.stringify({ ...saved, cuit: OTHER_CUIT, ...changes }));
}
