import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, expect, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import type { ClientData, StoredClient } from '../../../modules/clients/client-store';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { PdfPlugin } from '../../../services/pdf/pdf-plugin';
import { type ArcaProfileFixture, PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import * as clients from '../../__tests__/clients-seed.fixture';
import { CLOCK_CONFIG, sdk, useClockFixture } from '../../__tests__/clock.fixture';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { createProgram } from '../../program';

/**
 * Lo común de los tests primero de CLIENTES-1 PR 3 (docs/backlog/diseno-clientes-1-3.md, "Decidido el 3/12"): facturar
 * a un cliente guardado con `--cliente <alias|documento|id>`. Entra por el CLI entero (`createProgram`), con la config
 * en una carpeta temporal (`ARCLI_CONFIG_DIR`), certificados autofirmados de prueba, el SDK de ARCA falso y las bases de
 * verdad (clientes.db y comprobantes.db) en `datos/` de esa carpeta. Se mira lo que recibe ARCA (el SDK), el PDF (lo
 * que recibe el plugin), el `--json` y lo guardado. Sin red. Todos los datos son ficticios.
 *
 * El archivo de tests registra `vi.mock('@arcasdk/core', …)` con `fakeArcaSdk`, como los del reloj.
 *
 * Lo que eligieron estos tests y el diseño no fija (va en el informe de tests primero):
 *
 * - `clienteGuardado` es `{ id, alias }` con las dos claves siempre: sin alias, `alias: null` (como el `Cliente` de
 *   `arcli clientes`).
 * - Los avisos de la emisión (deprecado, base ilegible) se buscan en `avisos` del `--json` o en stderr: el diseño no
 *   dice dónde salen.
 * - `touch` y el guardado se hacen con los mismos adaptadores (`openSqliteClientStore` del paquete de datos, por
 *   `openLocalClients`): las fallas se simulan reemplazándolo, como hace local-records.command.test.ts con
 *   `openSqliteVoucherRecordStore`.
 */

export { sdk };

export interface Run {
  readonly code: number;
  /** Lo que cortó el comando, si algo lo cortó. */
  readonly error?: unknown;
  readonly stderr: string;
  readonly stdout: string;
}

export type Json = Record<string, unknown>;

/** El emisor completo, para que el PDF se pueda generar. */
const ISSUER = {
  emisor: {
    condicionIva: 'responsable-inscripto',
    domicilio: 'Calle Emisora 123',
    inicioActividades: '20200301',
    razonSocial: 'Ana Ficticia',
  },
};

/** El CBU ficticio de las FCE. */
export const CBU = '0110599520000012345678';

/** Lo que contesta el padrón falso: un responsable inscripto ficticio. */
const PADRON_NAME = 'CLIENTE DE PRUEBA SA';

export interface SavedClientFixture {
  readonly profile: ArcaProfileFixture;
  /** Escribe la config: testing, punto de venta 3, sin padrón y sin PDF; `extra` pisa lo que haga falta. */
  configure(extra?: Json): void;
  /** El comando entero, como `index.ts`, con lo que escribió esta corrida. */
  run(...args: readonly string[]): Promise<Run>;
  /** Guarda los clientes en clientes.db del CUIT emisor; devuelve lo guardado, en orden. */
  seed(...list: readonly ClientData[]): Promise<StoredClient[]>;
  /** clientes.db del CUIT emisor, con el adaptador de verdad. */
  store(): ReturnType<typeof clients.clientStore>;
  /** `datos/<CUIT>/clientes.db`. */
  clientsFile(): string;
  /** `datos/<CUIT>/<entorno>/comprobantes.db`. */
  vouchersFile(environment?: 'produccion' | 'testing'): string;
  /** Escribe un JSON de `--cargar` en la carpeta del test y devuelve su ruta. */
  writeInput(name: string, content: unknown): string;
}

/** Registra los hooks: config aislada, SDK falso, sin terminal y el padrón falso contestando un inscripto. */
export function useSavedClientFixture(): SavedClientFixture {
  const profile = useClockFixture();

  const configure = (extra: Json = {}) =>
    profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, ...extra }));

  beforeEach(() => {
    process.stdin.isTTY = false as never;
    process.stdout.isTTY = false as never;
    configure();
    sdk.padron.getTaxpayerDetails.mockResolvedValue({
      datosGenerales: {
        domicilioFiscal: { codPostal: '1425', descripcionProvincia: 'CABA', direccion: 'AV SIEMPRE VIVA 742' },
        estadoClave: 'ACTIVO',
        razonSocial: PADRON_NAME,
        tipoPersona: 'JURIDICA',
      },
      datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
    });
  });

  return {
    clientsFile: () => clients.clientsFileOf(profile.configDirectory, PROFILE_CUIT),
    configure,
    profile,
    async run(...args) {
      const argv = ['node', 'arcli', ...args];
      const [outStart, errStart] = [profile.stdout.length, profile.stderr.length];
      let error: unknown;

      process.exitCode = undefined;

      try {
        await createProgram().parseAsync(argv);
      } catch (caught) {
        error = caught;
        process.exitCode = reportCliError(caught, shouldPrintErrorAsJson(argv));
      }

      return {
        code: Number(process.exitCode ?? 0),
        error,
        stderr: profile.stderr.slice(errStart),
        stdout: profile.stdout.slice(outStart),
      };
    },
    seed: (...list) => clients.seedClientList(profile.configDirectory, PROFILE_CUIT, list),
    store: () => clients.clientStore(profile.configDirectory, PROFILE_CUIT),
    vouchersFile: (environment = 'testing') =>
      clients.vouchersFileOf(profile.configDirectory, PROFILE_CUIT, environment),
    writeInput(name, content) {
      const path = join(profile.configDirectory, name);

      writeFileSync(path, JSON.stringify(content), 'utf8');

      return path;
    },
  };
}

/** El JSON de la salida; si no salió bien, falla diciendo qué pasó. */
export function json<T = Json>({ code, error, stderr, stdout }: Run): T {
  expect(code, `salió con ${code}: ${error instanceof Error ? error.message : stderr}`).toBe(0);

  return JSON.parse(stdout) as T;
}

/** El error como en el `--json` (`codigo`, `error`, `detalles`, `sugerencia`), del que cortó el comando. */
export function failure({ code, error, stderr, stdout }: Run): Json {
  expect(error, `no hubo error (exit ${code}): ${stdout}${stderr}`).toBeDefined();

  return serializeError(error) as unknown as Json;
}

/**
 * El texto del error, con la sugerencia. Un flag que commander no conoce ("opción desconocida") no cuenta: es lo que
 * pasa hoy, antes de `--cliente`.
 */
export function failureText(run: Run): string {
  const serialized = failure(run);
  const text = `${String(serialized.error)}\n${String(serialized.sugerencia ?? '')}`;

  expect(text).not.toMatch(/opción desconocida/);

  return text;
}

/** Los avisos de una emisión: los de `avisos` del `--json` y lo que salió por stderr. */
export function warningsOf(run: Run): string {
  const parsed = [JSON.parse(run.stdout || '{}')].flat() as Array<{ readonly avisos?: readonly string[] }>;

  return [...parsed.flatMap(({ avisos = [] }) => avisos), run.stderr].join('\n');
}

/** Lo que recibió WSFE en cada emisión, en orden. */
export const wsfeSent = () => sdk.wsfe.createVoucher.mock.calls.map(([request]) => request as Json);

/** Lo que recibió WSFEX en cada emisión (el `Cmp`), en orden. */
export const wsfexSent = () => sdk.wsfex.authorize.mock.calls.map(([input]) => (input as { Cmp: Json }).Cmp);

/** Nada salió a emitir ni a pedir el último número: lo que dice "antes de ARCA". */
export function expectNothingSentToArca(): void {
  expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  expect(sdk.wsfe.getLastVoucher).not.toHaveBeenCalled();
  expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  expect(sdk.wsfex.getLastCmp).not.toHaveBeenCalled();
}

/** Una fila de comprobantes.db con lo que importa acá. */
export interface SavedVoucherRow {
  readonly cliente_id: string | null;
  readonly numero: number;
  readonly receptor_nombre: string | null;
  readonly tipo_arca: number;
}

/** Lo guardado en comprobantes.db, por número; sin base, nada. */
export function savedVoucherRows(file: string): SavedVoucherRow[] {
  if (!existsSync(file)) {
    return [];
  }

  const database = new DatabaseSync(file, { readOnly: true });

  try {
    return database
      .prepare('SELECT tipo_arca, numero, cliente_id, receptor_nombre FROM comprobantes ORDER BY tipo_arca, numero')
      .all() as unknown as SavedVoucherRow[];
  } finally {
    database.close();
  }
}

/**
 * El plugin de PDF instalado y un render que anota lo que recibe; devuelve el receptor de cada PDF generado. Pide la
 * config con los datos del emisor y la carpeta de PDFs en la del test.
 */
export function capturePdfReceivers(fixture: SavedClientFixture, extra: Json = {}): () => InvoicePdfData['receptor'][] {
  const rendered = capturePdfData(fixture, extra);

  return () => rendered().map(({ receptor }) => receptor);
}

/** Como `capturePdfReceivers`, con todo lo que recibe el render de cada PDF. */
export function capturePdfData(fixture: SavedClientFixture, extra: Json = {}): () => InvoicePdfData[] {
  const rendered: InvoicePdfData[] = [];

  fixture.configure({ ...ISSUER, pdf: 'siempre', pdfCarpeta: join(fixture.profile.configDirectory, 'pdfs'), ...extra });
  vi.spyOn(PdfPlugin.prototype, 'getStatus').mockReturnValue({
    installed: true,
    path: join(fixture.profile.configDirectory, 'plugins', 'pdf'),
    version: '25.0.0',
  } as never);
  vi.spyOn(PdfPlugin.prototype, 'load').mockReturnValue({
    render: async (data: InvoicePdfData) => {
      rendered.push(data);

      return new Uint8Array([1]);
    },
  } as never);

  return () => [...rendered];
}
