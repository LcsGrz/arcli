import type { Command } from 'commander';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { billingDefaultsFromConfig } from '../../modules/billing/billing.defaults';
import { BillingService } from '../../modules/billing/billing.service';
import type { BillingGateway } from '../../modules/billing/billing.types.internal';
import { EXPORT_VOUCHER_KIND, EXPORT_VOUCHER_KINDS, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import type { VoucherShortcut } from '../../modules/catalog/voucher-kind.types';
import { VOUCHER_FAMILIES, VOUCHER_SHORTCUTS } from '../../modules/catalog/voucher-kind-map';
import { clientNotFoundError } from '../../modules/clients/client-errors';
import type { ClientData, StoredClient } from '../../modules/clients/client-store';
import { ConfigService } from '../../modules/config/config.service';
import { acceptsAlias } from '../../modules/config/config-keys';
import { renderExamples } from '../../modules/examples/examples';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { ExportService } from '../../modules/export/export.service';
import type { StoredItem } from '../../modules/items/item-store';
import type { PadronGateway } from '../../modules/padron/padron';
import { openConfigFileStore } from '../../services/files/conf-config-store';
import { nodeLocalFiles } from '../../services/files/local-files';
import { systemClock } from '../../services/time/system-clock';
import { stripAnsi } from '../../ui';
import { loadBillingCommandPlan } from '../commands/billing.command.parser';
import { loadExportCommandPlan } from '../commands/export.command.parser';
import { createExportShortcutHelp, createFamilyHelp, createProgramHelp, createShortcutHelp } from '../help';
import { MCP_TOOLS } from '../mcp/mcp-tools';
import { createProgram } from '../program';

/**
 * Cada ejemplo de facturacion que mostramos (ayuda, `arcli ejemplos`, docs, README y llms.txt) y cada JSON de ejemplo
 * para `--cargar` tiene que pasar por el parser real y armar la solicitud a ARCA, con una config minima y sin red. Si
 * este test falla, arregla el ejemplo que lista; si es invalido a proposito, sumalo aca con el motivo.
 *
 * Por regla no se validan: los pedidos de ayuda (`ayuda`, `--ayuda`), los comandos sin flags (son el nombre del
 * comando, como `arcli factura a`), las sintaxis con marcadores (`<a|b|c>`, `...`) y los `--cargar` (necesitan un
 * archivo; los JSON de los docs se validan aparte).
 */
const EXCLUDED_EXAMPLES = new Map<string, string>([]);

/**
 * Relojes fijos y lejanos: un ejemplo con una fecha escrita a mano envejece, y tiene que fallar ya. Dos épocas del año,
 * a seis meses: una fecha sin año (`15/11`) cae en el pasado en una de ellas (ARCLI toma la más cercana a hoy).
 */
const EPOCHS = [
  ['mediados de junio', new Date('2031-06-18T15:00:00Z')],
  ['mediados de diciembre', new Date('2031-12-17T15:00:00Z')],
] as const;

/** El reloj de la época que se está probando. */
let NOW: Date = EPOCHS[0][1];

/**
 * El setup minimo (CUIT, credenciales y punto de venta). En un bloque de los docs, los `arcli config establecer`
 * anteriores al ejemplo se suman a esta config.
 */
const BASE_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ['cuit', '20123456786'],
  ['puntoVenta', '3'],
];

/** El padron conoce a cualquier CUIT como responsable inscripto, con nombre y domicilio. */
const padron: PadronGateway = {
  getTaxpayer: async (cuit) => ({
    activities: [],
    address: 'Calle 1, Ciudad',
    cuit,
    ivaCondition: 'responsable-inscripto',
    keyStatus: 'ACTIVO',
    monotributoCategory: null,
    monotributoCategoryLetter: null,
    monotributoCategorySince: null,
    name: 'Cliente SA',
    notices: [],
    personType: 'juridica',
    taxes: [],
  }),
};

const gateway: BillingGateway = {
  createVoucher: () => Promise.reject(new Error('los ejemplos no emiten')),
  getNextVoucherNumber: () => Promise.reject(new Error('los ejemplos no emiten')),
  getQuotation: async () => 1000,
};

/** Las tablas de WSFEX que usan los ejemplos de la factura E, sin red. */
const exportGateway: ExportGateway = {
  authorize: () => Promise.reject(new Error('los ejemplos no emiten')),
  checkPermit: async () => 'OK',
  getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  getCurrencies: async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }],
  getDestinationCountries: async () => [
    { code: 203, name: 'BRASIL' },
    { code: 212, name: 'ESTADOS UNIDOS' },
  ],
  getDestinationCountryCuits: async () => [
    { countryName: 'BRASIL - Persona Jurídica', cuit: 55000000050 },
    { countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 },
  ],
  getIncoterms: async () => [{ code: 'FOB', name: 'FOB' }],
  getLanguages: async () => [{ id: 1, name: 'Español' }],
  getLastRequestId: async () => 0,
  getLastVoucherNumber: async () => 0,
  getQuotations: async () => [{ code: 'DOL', rate: 1000 }],
  getSalesPoints: async () => [],
  // Las de la tabla de WSFEX que usan los ejemplos de las docs: verificado contra WSFEX testing el 20/11.
  getUnits: async () => [
    { id: 1, name: 'kilogramos' },
    { id: 5, name: 'litros' },
    { id: 7, name: 'unidades' },
    { id: 97, name: 'seña/anticipo' },
    { id: 98, name: 'otras unidades' },
    { id: 99, name: 'bonificación' },
  ],
  // Las notas E de los ejemplos ajustan una factura E de servicios en dolares.
  getVoucher: async (query) => ({
    activities: [620100],
    arcaType: query.arcaType,
    clientAddress: '123 Main St',
    clientCountryCuit: 55000002126,
    clientName: 'ACME LLC',
    currencyCode: 'DOL',
    date: '20260101',
    destinationCountry: 212,
    exchangeRate: 1000,
    exportType: 2,
    number: query.number,
    pointOfSale: query.pointOfSale,
    result: 'A',
    total: 1500,
  }),
};

/**
 * Los clientes guardados de los ejemplos con `--cliente` o la clave `cliente` (docs/clientes.md): por alias o documento.
 * Uno que no está es `CLIENT_NOT_FOUND`, como en la base; en la E, eso lo toma como nombre (deprecado).
 */
const savedClient = (id: string, data: ClientData): StoredClient => ({
  ...data,
  createdAt: '2031-01-01T00:00:00.000Z',
  id,
  updatedAt: '2031-01-01T00:00:00.000Z',
});
const ACME = savedClient('ejemplo-acme', {
  alias: 'acme',
  condicionIva: 1,
  domicilio: 'Calle 1, Ciudad',
  nombre: 'ACME S.A.',
  numeroDocumento: '30546689979',
  tipoDocumento: 80,
});
const GLOBEX = savedClient('ejemplo-globex', {
  alias: 'globex',
  idImpositivo: '98-7654321',
  nombre: 'Globex Corp.',
  pais: 212,
});
const ACME_US = savedClient('ejemplo-acme-us', {
  alias: 'acme-us',
  cuitPais: '55000002126',
  domicilio: '1 Main St, Springfield',
  idImpositivo: 'US-000-TEST',
  nombre: 'Acme Inc.',
  pais: 212,
});
const SAVED_CLIENTS = new Map<string, StoredClient>([
  ['acme', ACME],
  ['30546689979', ACME],
  ['globex', GLOBEX],
  ['acme-us', ACME_US],
]);

async function findSavedClient(ref: string): Promise<StoredClient> {
  const key = ref.trim().toLowerCase();
  const found = SAVED_CLIENTS.get(key) ?? SAVED_CLIENTS.get(key.replace(/\D/g, ''));

  if (!found) throw clientNotFoundError(ref);

  return found;
}

/** Los ítems guardados de los ejemplos con `@` (docs/items.md). */
const savedItem = (data: Pick<StoredItem, 'alias' | 'descripcion' | 'moneda' | 'precio' | 'unidad'>): StoredItem => ({
  ...data,
  createdAt: '2031-01-01T00:00:00.000Z',
  id: `ejemplo-${data.alias}`,
  updatedAt: '2031-01-01T00:00:00.000Z',
});
const SAVED_ITEMS = [
  savedItem({ alias: 'remera', descripcion: 'Remera lisa', moneda: 'PES', precio: 15_000, unidad: 'unidad' }),
  savedItem({ alias: 'consultoria', descripcion: 'Hora de consultoría', moneda: 'DOL', precio: 60, unidad: 'hora' }),
];
const listSavedItems = async (): Promise<readonly StoredItem[]> => SAVED_ITEMS;

const captured: Array<{ command: Command; exportKind?: ExportVoucherKind; shortcut?: VoucherShortcut }> = [];

vi.mock('../commands/export.command', async (importOriginal) => {
  const original = await importOriginal<typeof import('../commands/export.command')>();

  return {
    ...original,
    executeExportCommand: async (command: Command, options: { voucherKind?: ExportVoucherKind } = {}) => {
      captured.push({ command, exportKind: options.voucherKind ?? EXPORT_VOUCHER_KIND });
    },
  };
});

vi.mock('../commands/billing.command.shared', async (importOriginal) => {
  const original = await importOriginal<typeof import('../commands/billing.command.shared')>();

  return {
    ...original,
    executeBillingCommand: async (command: Command, shortcut: VoucherShortcut) => {
      captured.push({ command, shortcut });
    },
  };
});

/** Un `config establecer`, o `config agregar cuenta` con la clave `AGREGAR_CUENTA` y el nombre de `--nombre`. */
type Setting = readonly [key: string, value: string, alias?: string | undefined, nombre?: string | undefined];

const AGREGAR_CUENTA = 'agregar cuenta';

/** `config agregar cuenta <CBU> [ALIAS] [--nombre <nombre>]`, como una cuenta más para los ejemplos que la eligen. */
function addAccountSetting(args: readonly string[]): Setting {
  const nameIndex = args.indexOf('--nombre');
  const nombre = nameIndex < 0 ? undefined : args[nameIndex + 1];
  const withoutName = nameIndex < 0 ? args : [...args.slice(0, nameIndex), ...args.slice(nameIndex + 2)];
  const [cbu = '', alias] = withoutName.slice(3).filter((arg) => !arg.startsWith('--'));

  return [AGREGAR_CUENTA, cbu, alias, nombre];
}

interface Example {
  /** Lo que va despues de `arcli`. */
  readonly args: readonly string[];
  /** `arcli config establecer` que el ejemplo da por hechos, ademas de `BASE_CONFIG`. */
  readonly config: readonly Setting[];
  readonly source: string;
}

const BILLING_COMMANDS = new Set<string>([
  ...VOUCHER_SHORTCUTS,
  ...VOUCHER_FAMILIES,
  ...EXPORT_VOUCHER_KINDS.map((kind) => kind.shortcut),
]);
const HELP_TOKENS = new Set(['ayuda', '--ayuda', '--help', '-h', 'help']);

const root = new URL('../../../', import.meta.url);
/** La skill para programas de IA (skills/arcli): la lee una IA, así que un comando inventado lo corre. */
const skillFiles = readdirSync(new URL('skills/', root), { encoding: 'utf8', recursive: true })
  .filter((file) => file.endsWith('.md'))
  .map((file) => `skills/${file.replaceAll('\\', '/')}`);
const docFiles = [
  ...skillFiles,
  ...readdirSync(new URL('docs/', root))
    .filter((file) => file.endsWith('.md'))
    .map((file) => `docs/${file}`),
  'README.md',
  'llms.txt',
];

/** Separa una linea de shell en palabras, con comillas, y corta en un comentario, un pipe o una redireccion. */
function shellWords(line: string): string[] {
  const words: string[] = [];
  let current: string | null = null;
  let quote: '"' | "'" | null = null;

  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current = (current ?? '') + char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= '';
    } else if (/\s/.test(char)) {
      if (current !== null) words.push(current);
      current = null;
    } else if ('#|;&>'.includes(char) && current === null) {
      break;
    } else {
      current = (current ?? '') + char;
    }
  }

  if (current !== null) words.push(current);

  return words;
}

/** Los argumentos despues de `arcli` (o `bun run dev`), o null si la linea no es un comando de arcli. */
function arcliArgs(line: string): string[] | null {
  const words = shellWords(line);
  const start = words.findIndex(
    (word, index) => word === 'arcli' || (word === 'dev' && /^(yarn|run)$/.test(words[index - 1] ?? '')),
  );

  // Antes de `arcli` solo puede haber variables de entorno (`ARCLI_ASCII=1 arcli ...`), `npx`, `bun run` o `yarn`.
  if (
    start === -1 ||
    !words.slice(0, start).every((word) => /^[A-Z_]+=/.test(word) || /^(npx|bun|run|yarn)$/.test(word))
  ) {
    return null;
  }

  return words.slice(start + 1);
}

const isBilling = (args: readonly string[] | null): args is string[] => BILLING_COMMANDS.has(args?.[0] ?? '');

function isValidatable(args: readonly string[]): boolean {
  return (
    args.some((arg) => arg.startsWith('-')) &&
    !args.some(
      (arg) =>
        HELP_TOKENS.has(arg) || arg === '--cargar' || arg.includes('...') || arg.includes('…') || /^[<[]/.test(arg),
    )
  );
}

const display = (args: readonly string[]) =>
  ['arcli', ...args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg))].join(' ');

function examplesFromText(text: string, source: string): Example[] {
  return stripAnsi(text)
    .split('\n')
    .flatMap((line, index) => {
      const match = /\barcli\s.*$/.exec(line);
      const args = match ? arcliArgs(match[0]) : null;

      return isBilling(args) ? [{ args, config: [], source: `${source}:${index + 1}` }] : [];
    });
}

interface CodeBlock {
  readonly content: string;
  readonly language: string;
  /** Numero de linea (desde 1) de la primera linea de contenido. */
  readonly line: number;
}

function codeBlocks(text: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  let open: { language: string; line: number; lines: string[] } | null = null;

  text.split(/\r?\n/).forEach((line, index) => {
    const fence = /^\s*```(\w*)/.exec(line);

    if (fence && !open) {
      open = { language: fence[1] ?? '', line: index + 2, lines: [] };
    } else if (fence && open) {
      blocks.push({ content: open.lines.join('\n'), language: open.language, line: open.line });
      open = null;
    } else {
      open?.lines.push(line);
    }
  });

  return blocks;
}

function examplesFromBashBlock(block: CodeBlock, file: string): Example[] {
  const examples: Example[] = [];
  const config: Setting[] = [];
  const lines = block.content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const first = index;
    let line = lines[index] ?? '';

    while (line.endsWith('\\') && index + 1 < lines.length) {
      index += 1;
      line = `${line.slice(0, -1)} ${lines[index] ?? ''}`;
    }

    const args = arcliArgs(line);

    if (args?.[0] === 'config' && args[1] === 'establecer' && args.length >= 4) {
      // `cuenta` lleva ademas el alias; con otra clave, el CLI lo rechaza. Un `<11 dígitos>` no es un valor.
      if (!line.includes('<') && args.length > (acceptsAlias(args[2] as string) ? 5 : 4)) {
        throw new Error(`${file}:${block.line + first}: sobran argumentos en \`${line.trim()}\`.`);
      }

      config.push([args[2] as string, args[3] as string, args[4]]);
    } else if (args?.[0] === 'config' && args[1] === 'agregar' && args[2] === 'cuenta') {
      config.push(addAccountSetting(args));
    } else if (isBilling(args)) {
      examples.push({ args, config: [...config], source: `${file}:${block.line + first}` });
    }
  }

  return examples;
}

const readDoc = (file: string) => readFileSync(new URL(file, root), 'utf8');

function collectHelpExamples(): Example[] {
  return [
    ...examplesFromText(createProgramHelp(), 'arcli --ayuda'),
    ...VOUCHER_SHORTCUTS.flatMap((shortcut) =>
      examplesFromText(createShortcutHelp(shortcut), `arcli ${shortcut} --ayuda`),
    ),
    ...VOUCHER_FAMILIES.flatMap((family) => examplesFromText(createFamilyHelp(family), `arcli ${family} --ayuda`)),
    ...EXPORT_VOUCHER_KINDS.flatMap((kind) =>
      examplesFromText(createExportShortcutHelp(kind), `arcli ${kind.shortcut} --ayuda`),
    ),
  ];
}

const collectExamplesCommand = () => examplesFromText(renderExamples(NOW), 'arcli ejemplos');

function collectDocExamples(): Example[] {
  return docFiles.flatMap((file) =>
    codeBlocks(readDoc(file))
      .filter((block) => block.language === 'bash' || block.language === 'sh')
      .flatMap((block) => examplesFromBashBlock(block, file)),
  );
}

interface JsonExample {
  readonly items: readonly Record<string, unknown>[];
  readonly shortcut: string;
  readonly source: string;
}

/** Un comprobante de entrada de `--cargar` (no una respuesta ni un error): tiene `montoTotal` o `alicuotas`. */
function isBillingInput(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !('codigo' in value) &&
    // La factura E tambien lleva `montoTotal`, pero tiene otro schema (`cliente` es de las dos: el cliente guardado).
    !['domicilioCliente', 'idImpositivo', 'items', 'paisDestino', 'tipoExpo'].some((key) => key in value) &&
    ('montoTotal' in value || 'alicuotas' in value)
  );
}

/** Con asociado, la nota de credito de esa letra (`fa` -> `nca`, `fcea` -> `ncea`, `fe` -> `nce`); si no, Factura C. */
function shortcutForJsonInput(items: readonly Record<string, unknown>[]): string {
  const associated = items.map((item) => item.comprobanteAsociado).find((value) => typeof value === 'object');
  const atajo = (associated as { atajo?: unknown } | undefined)?.atajo;

  if (typeof atajo !== 'string') return 'fc';

  if (EXPORT_VOUCHER_KINDS.some((kind) => kind.shortcut === atajo)) return 'nce';

  return (atajo.startsWith('fce') ? `nce${atajo.slice(3)}` : `nc${atajo.slice(1)}`) as VoucherShortcut;
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

function collectJsonExamples(): JsonExample[] {
  return docFiles.flatMap((file) =>
    codeBlocks(readDoc(file))
      .filter((block) => block.language === 'json')
      .flatMap((block) => {
        const value = parseJson(block.content);
        const items: unknown[] = Array.isArray(value) ? value : [value];

        return items.length > 0 && items.every(isBillingInput)
          ? [{ items, shortcut: shortcutForJsonInput(items), source: `${file}:${block.line}` }]
          : [];
      }),
  );
}

function createTestProgram(): Command {
  const program = createProgram();
  const silence = (command: Command) => {
    command.exitOverride().configureOutput({ writeErr: () => {}, writeOut: () => {} });
    command.commands.forEach(silence);
  };

  silence(program);

  return program;
}

const folders: string[] = [];

/** Una carpeta temporal que se borra al terminar el archivo. */
function temporaryFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));

  folders.push(folder);

  return folder;
}

afterAll(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

const configs = new Map<string, ReturnType<ConfigService['getConfig']>>();

/**
 * La config de `BASE_CONFIG` mas `settings`, por el `ConfigService` real (valida cada valor como `config establecer`).
 * Se arma una vez por combinacion: escribirla en disco era casi todo el tiempo del archivo y la mayoria comparte la misma.
 */
function createConfig(settings: readonly Setting[]) {
  const id = JSON.stringify(settings);
  const cached = configs.get(id);

  if (cached) return cached;

  const service = new ConfigService({
    files: nodeLocalFiles,
    store: openConfigFileStore(temporaryFolder('arcli-ejemplos-')),
  });

  for (const [key, value, alias, nombre] of [...BASE_CONFIG, ...settings] as Setting[]) {
    if (key === AGREGAR_CUENTA) service.addAccount(value, alias, { nombre });
    else service.setValue(key, value, alias);
  }

  const config = service.getConfig();

  configs.set(id, config);

  return config;
}

/** El camino de `executeBillingCommand` hasta la solicitud a ARCA, sin emitir. */
async function validate(args: readonly string[], settings: Example['config'] = []): Promise<void> {
  const config = createConfig(settings);
  const runtime = {
    certificateNotices: [],
    config,
    context: { cert: 'CERT', cuit: Number(config.cuit), key: 'KEY', production: false },
    cuit: Number(config.cuit),
    environment: 'testing' as const,
    outputJson: false,
    outputRaw: false,
    pointOfSale: config.puntoVentaPorDefecto,
  };
  const service = new BillingService({ clock: systemClock });

  captured.length = 0;
  await createTestProgram().parseAsync(['node', 'arcli', ...args]);

  const call = captured[0];

  if (!call) throw new Error('no llego a un comando de facturacion');

  if (call.exportKind) {
    const exportPlan = await loadExportCommandPlan(call.command, { voucherKind: call.exportKind }, findSavedClient, {
      items: listSavedItems,
    });

    await new ExportService({ clock: { now: () => NOW } }).resolve(exportPlan.input, exportGateway, runtime);

    return;
  }

  if (!call.shortcut) throw new Error('falta el atajo del comprobante');

  const plan = await loadBillingCommandPlan(call.command, call.shortcut, billingDefaultsFromConfig(config), {
    find: findSavedClient,
    items: listSavedItems,
    padron: false,
  });

  if (plan.invalidItems.length > 0) throw new Error(plan.invalidItems.map((item) => item.message).join('; '));

  for (const input of plan.inputs) {
    const resolution = await service.resolveIvaConditionFromPadron(input, padron);

    service.buildVoucherPayload(await service.resolveExchangeRate(resolution.input, gateway), runtime);
  }
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function findInvalid(examples: readonly Example[]): Promise<string[]> {
  const invalid: string[] = [];

  for (const example of examples) {
    const command = display(example.args);

    if (EXCLUDED_EXAMPLES.has(command) || !isValidatable(example.args)) continue;

    try {
      await validate(example.args, example.config);
    } catch (error) {
      invalid.push(`${example.source}: ${command}\n    ${errorMessage(error)}`);
    }
  }

  return invalid;
}

describe.each(EPOCHS)('ejemplos de facturacion validos, a %s', (_epoch, now) => {
  beforeAll(() => {
    NOW = now;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('finds examples to check in every source', () => {
    const validatable = (examples: readonly Example[]) => examples.filter((example) => isValidatable(example.args));

    expect(validatable(collectHelpExamples()).length).toBeGreaterThan(VOUCHER_SHORTCUTS.length * 3);
    // Cuatro por atajo, mas cuatro por cada E (factura y notas).
    expect(validatable(collectExamplesCommand())).toHaveLength(
      (VOUCHER_SHORTCUTS.length + EXPORT_VOUCHER_KINDS.length) * 4,
    );
    expect(validatable(collectDocExamples()).length).toBeGreaterThan(20);
    expect(collectJsonExamples().length).toBeGreaterThan(3);
  });

  it('only excludes examples that still exist', () => {
    const commands = new Set(
      [...collectHelpExamples(), ...collectDocExamples()].map((example) => display(example.args)),
    );

    expect([...EXCLUDED_EXAMPLES.keys()].filter((command) => !commands.has(command))).toEqual([]);
  });

  // Valida ~150 ejemplos construyendo el programa entero en cada uno: con la suite completa en paralelo
  // pasa de 5 s, asi que el limite es explicito.
  it('accepts every billing example in the help', { timeout: 30_000 }, async () => {
    expect(await findInvalid(collectHelpExamples())).toEqual([]);
  });

  it('accepts every example of arcli ejemplos', { timeout: 30_000 }, async () => {
    expect(await findInvalid(collectExamplesCommand())).toEqual([]);
  });

  it('accepts every billing command in docs, README and llms.txt', { timeout: 30_000 }, async () => {
    expect(await findInvalid(collectDocExamples())).toEqual([]);
  });

  it('accepts every --cargar JSON example in docs and llms.txt', async () => {
    const invalid: string[] = [];

    for (const example of collectJsonExamples()) {
      const path = join(temporaryFolder('arcli-ejemplo-'), 'comprobante.json');

      // La E toma un objeto, nunca un lote.
      const isExport = EXPORT_VOUCHER_KINDS.some((kind) => kind.shortcut === example.shortcut);

      writeFileSync(path, JSON.stringify(isExport ? example.items[0] : example.items));

      try {
        await validate([example.shortcut, '--cargar', path]);
      } catch (error) {
        invalid.push(`${example.source} (como ${example.shortcut}): ${errorMessage(error)}`);
      }
    }

    expect(invalid).toEqual([]);
  });
});

/** Cada `arcli …` que escribe la skill, en un bloque de comandos o entre backticks. */
function skillCommands(file: string) {
  const text = readDoc(file);
  const fromBlocks = codeBlocks(text).flatMap((block) => block.content.split('\n'));
  const inline = [...text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)].map((match) => match[1] ?? '');

  return [...fromBlocks, ...inline].flatMap((line) => {
    const args = arcliArgs(line.trim());

    return args ? [{ args, source: `${file}: ${line.trim()}` }] : [];
  });
}

/** Lo que le falta al CLI para que ese comando exista: el subcomando o algún flag. */
function unknownParts(program: Command, args: readonly string[]): string[] {
  let command = program;
  const path = [program];
  let index = 0;

  for (; index < args.length; index += 1) {
    const sub = command.commands.find((candidate) => candidate.name() === args[index]);

    if (!sub) break;

    command = sub;
    path.push(sub);
  }

  const next = args[index] ?? '';
  const isWord = next !== '' && !/^[-<…]/.test(next);
  const unknownCommand = isWord && command.registeredArguments.length === 0 ? [next] : [];
  // En `arcli <comando> --ayuda` no se sabe cuál es: vale un flag de cualquiera.
  const commands = next.startsWith('<') && command === program ? allCommands(program) : path;
  const flags = flagsOf(commands);

  return [...unknownCommand, ...args.filter((arg) => /^--?[a-z]/.test(arg) && !flags.has(arg.split('=')[0]))];
}

const allCommands = (command: Command): Command[] => [command, ...command.commands.flatMap(allCommands)];

/** Con los atajos ocultos (`--cfinal`) y `--ayuda`, que commander guarda aparte. */
const flagsOf = (commands: readonly Command[]) =>
  new Set(
    commands.flatMap((command) =>
      [...command.options, ...command.createHelp().visibleOptions(command)].flatMap((option) => [
        option.short,
        option.long,
      ]),
    ),
  );

describe('la skill para programas de IA nombra lo que existe', () => {
  const program = createProgram();

  it('encuentra comandos en cada archivo que los usa', () => {
    expect(skillFiles).toContain('skills/arcli/SKILL.md');
    expect(skillFiles.flatMap(skillCommands).length).toBeGreaterThan(20);
  });

  it('cada comando y cada flag de los comandos existe', () => {
    const unknown = skillFiles.flatMap(skillCommands).flatMap(({ args, source }) => {
      const parts = unknownParts(program, args);

      return parts.length > 0 ? [`${source} -> ${parts.join(' ')}`] : [];
    });

    expect(unknown).toEqual([]);
  });

  it('cada flag nombrado suelto existe en algún comando', () => {
    const flags = flagsOf(allCommands(program));
    const unknown = skillFiles.flatMap((file) =>
      [...readDoc(file).matchAll(/`(--[a-z-]+)`/g)]
        .filter((match) => !flags.has(match[1]))
        .map((match) => `${file}: ${match[1]}`),
    );

    expect(unknown).toEqual([]);
  });

  it('cada herramienta de `arcli mcp` nombrada existe', () => {
    const tools = new Set(MCP_TOOLS.map((tool) => tool.name));
    const unknown = skillFiles.flatMap((file) =>
      // `ws_…` son los servicios de ARCA, no herramientas.
      [...readDoc(file).matchAll(/`((?!ws_)[a-z]+(?:_[a-z]+)+)`/g)]
        .map((match) => match[1] ?? '')
        .filter((name) => !tools.has(name))
        .map((name) => `${file}: ${name}`),
    );

    expect(unknown).toEqual([]);
  });
});
