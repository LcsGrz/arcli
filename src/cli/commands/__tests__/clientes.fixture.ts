import { afterEach, beforeEach, expect, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import type { ClientData } from '../../../modules/clients/client-store';
import { stripAnsi } from '../../../ui';
import * as clients from '../../__tests__/clients-seed.fixture';
import { runCli, testFolder, useConfigKeysFixture } from '../../__tests__/config-keys.fixture';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { createProgram } from '../../program';

/**
 * Lo común de los tests primero de los comandos `arcli clientes` (CLIENTES-1 PR 2, docs/backlog/diseno-clientes-1-2.md):
 * una carpeta de config por test (`ARCLI_CONFIG_DIR`) con el CUIT emisor, sin terminal salvo que el test la pida, el
 * programa entero (`createProgram`) y clientes.db de verdad en `datos/` de esa carpeta. Todos los datos son ficticios.
 *
 * Lo que eligieron estos tests y el diseño no fija (va en el informe de tests primero):
 *
 * - `clientes ver --json` es el `Cliente` más `ultimosComprobantes`: los 5 más nuevos del entorno (el de la config, o
 *   `--testing`/`--produccion`) con el documento del cliente como receptor, del más nuevo al más viejo, cada uno
 *   `{ cae, comprobante, fecha, numero, puntoVenta, tipoArca, total }` (fecha `YYYY-MM-DD`, total en pesos). En la lista
 *   no va.
 * - `agregar` y `editar` sacan siempre `avisos` (vacío si no hay nada que avisar): forma fija.
 * - La confirmación de `eliminar` usa `confirm` de src/cli/interactive/prompts, como `datos restaurar`; "No", Ctrl+C,
 *   sin terminal o `--json` sin `--confirmar` cortan con `CLIENT_DELETE_CONFIRMATION` sin tocar nada.
 * - Los errores de la base llevan la sugerencia con la base explícita: `arcli datos restaurar ultima --clientes`.
 */

/** El CUIT emisor de la config (ficticio, con dígito verificador válido). */
export const CUIT = '20111111112';

/** Otros CUITs de clientes, ficticios y con dígito verificador válido. */
export const NORTH_CUIT = '30712222227';
export const SOUTH_CUIT = '30713333332';
export const EAST_CUIT = '30714444448';
export const WEST_CUIT = '30715555553';

export const seedClients = (list: readonly ClientData[]) => clients.seedClientList(testFolder(), CUIT, list);
export const touchAt = (id: string, iso: string) => clients.touchClientAt(testFolder(), CUIT, id, iso);
export const clientsFile = () => clients.clientsFileOf(testFolder(), CUIT);
export const storeOfTest = () => clients.clientStore(testFolder(), CUIT);
export const savedCount = async () => (await storeOfTest().list()).length;

export interface Run {
  readonly code: number;
  /** Lo que cortó el comando, si algo lo cortó. */
  readonly error?: unknown;
  readonly stderr: string;
  readonly stdout: string;
}

/** El comando entero, como `index.ts`, guardando además el error que lo cortó. */
export async function run(...args: readonly string[]): Promise<Run> {
  let stdout = '';
  let stderr = '';
  let error: unknown;
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);

      return true;
    }),
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);

      return true;
    }),
  ];
  const argv = ['node', 'arcli', ...args];

  process.exitCode = undefined;

  try {
    await createProgram().parseAsync(argv);
  } catch (caught) {
    error = caught;
    process.exitCode = reportCliError(caught, shouldPrintErrorAsJson(argv));
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return { code: Number(process.exitCode ?? 0), error, stderr, stdout };
}

/** El JSON de la salida; si no es JSON, falla diciendo qué salió. */
export function json<T = Record<string, unknown>>({ code, error, stderr, stdout }: Run): T {
  expect(code, `salió con ${code}: ${error instanceof Error ? error.message : stderr}`).toBe(0);

  return JSON.parse(stdout) as T;
}

/** El error como en el `--json` (`codigo`, `detalles`, `sugerencia`), del que cortó el comando. */
export function failure({ error, stderr }: Run) {
  expect(error, `no hubo error: ${stderr}`).toBeDefined();

  return serializeError(error);
}

/** El texto sin color ni bordes de panel, con los espacios juntos; `·` también en ASCII. */
export const plain = (text: string) =>
  stripAnsi(text)
    .replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ')
    .replace(/ - /g, ' · ');

/** El `Cliente` del `--json`, con lo que suman `ver` (`ultimosComprobantes`) y `agregar`/`editar` (`avisos`). */
export interface Cliente {
  readonly actualizadoEl: string;
  readonly alias: string | null;
  readonly avisos?: readonly string[];
  readonly condicionIva: string | null;
  readonly contacto: string | null;
  readonly creadoEl: string;
  readonly documento: { readonly numero: string; readonly tipo: string } | null;
  readonly domicilio: string | null;
  readonly emails: readonly string[];
  readonly exterior: {
    readonly cuitPais: string | null;
    readonly idImpositivo: string | null;
    readonly pais: number;
  } | null;
  readonly id: string;
  readonly nombre: string | null;
  readonly nombreFantasia: string | null;
  readonly notas: string | null;
  readonly padronConsultadoEl: string | null;
  readonly telefono: string | null;
  readonly ultimoUsoEl: string | null;
  readonly valoresHabituales: {
    readonly abc: Readonly<Record<string, number | string>> | null;
    readonly e: Readonly<Record<string, number | string>> | null;
  };
  readonly ultimosComprobantes?: ReadonlyArray<Record<string, unknown>>;
}

/** Las claves de `Cliente`, todas siempre (lo vacío en `null`), en orden alfabético. */
export const CLIENT_KEYS = [
  'actualizadoEl',
  'alias',
  'condicionIva',
  'contacto',
  'creadoEl',
  'documento',
  'domicilio',
  'emails',
  'exterior',
  'id',
  'nombre',
  'nombreFantasia',
  'notas',
  'padronConsultadoEl',
  'telefono',
  'ultimoUsoEl',
  'valoresHabituales',
];

export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const asTerminal = () => {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
};

/** Registra los hooks: la config del test con el CUIT emisor y sin terminal. */
export function useClientsCommandFixture(): void {
  useConfigKeysFixture();

  let tty: { stdin?: boolean; stdout?: boolean } = {};

  beforeEach(async () => {
    tty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
    // Sin terminal salvo que el test la pida: así no hay preguntas.
    process.stdin.isTTY = false as never;
    process.stdout.isTTY = false as never;
    expect((await runCli('config', 'establecer', 'cuit', CUIT)).code).toBe(0);
  });

  afterEach(() => {
    process.stdin.isTTY = tty.stdin as boolean;
    process.stdout.isTTY = tty.stdout as boolean;
  });
}
