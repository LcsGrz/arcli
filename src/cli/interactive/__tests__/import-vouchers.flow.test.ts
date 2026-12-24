import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { quoteShellArgument } from '../../../lib/shell/shell-argument';
import { issuedCsv, receivedCsv } from '../../../testing/issued-csv';
import { removeFolder } from '../../../testing/remove-folder';
import { visibleWidth } from '../../../ui';
import {
  arcaHas,
  arcaInformsPoints,
  csvFile,
  invoiceC,
  saved,
  vouchersFile,
} from '../../commands/__tests__/comprobantes.importar.fixture';
import { arca, arcaIsDown, usePendingCommands, writeConfig } from '../../commands/__tests__/pendientes.fixture';

import {
  closeScreen,
  CTRL_C,
  ENTER,
  ESCAPE,
  history,
  lines,
  openScreen,
  press,
  resize,
  screen,
  start,
} from './assistant-screen';
import { resetSpinners, spinnerTexts } from './fake-ora';
import { asked, choose, inMenu, offers, seenText, shownText, until } from './pending-menu.fixture';

/**
 * "Importar de ARCA" (Consultas > Mis comprobantes): el asistente entero en una pantalla de verdad, con teclas, SQLite y
 * el ARCA falso. Todos los datos son ficticios.
 */
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));

usePendingCommands();
// El asistente entero, con SQLite y teclas.
vi.setConfig({ testTimeout: 40_000 });

const IMPORT = /Importar de ARCA/;
const KIND_QUESTION = /¿Qué comprobantes querés consultar\?/;
// Abierta: la ya respondida ("✔") dice lo mismo.
const FILE_QUESTION = /^\? ¿Qué archivo importamos\?/m;
const CONFIRM = /¿Los importamos\?/;
const AFTER = /¿Y ahora\?/;
const GUIDE = 'https://arcli.com.ar/mas/consultas/#importar-lo-que-facturaste-en-la-web-de-arca';
const ARCA_TEXT = /entrá a la web de arca con tu clave fiscal/i;

let home = '';

beforeEach(() => {
  writeConfig({ entornoPorDefecto: 'produccion' });
  resetSpinners();
  // El campo de la ruta sugiere lo de la carpeta personal: acá, una vacía.
  home = mkdtempSync(join(tmpdir(), 'arcli-importar-home-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});

afterEach(async () => {
  await closeScreen();
  await removeFolder(home);
});

async function open(size: { columns?: number; rows?: number } = {}, environment?: 'testing'): Promise<void> {
  openScreen({ showsStderr: true });
  resize(size.columns ?? 80, size.rows ?? 24);
  start(environment === 'testing' ? { testing: true } : undefined);
  await inMenu();
}

const shows = (pattern: RegExp | string) =>
  until(() =>
    typeof pattern === 'string'
      ? expect(shownText(), screen()).toContain(pattern)
      : // Las preguntas abiertas se buscan por línea, en la pantalla tal cual.
        expect(pattern.multiline ? screen() : shownText(), screen()).toMatch(pattern),
  );

/** Hasta la lista de tipos de Mis comprobantes. */
async function toMyVouchers(): Promise<void> {
  await choose(/^Consultas/);
  await choose(/^Mis comprobantes/);
  await shows(KIND_QUESTION);
}

/** Hasta el campo de la ruta. */
async function toImport(): Promise<void> {
  await toMyVouchers();
  await choose(IMPORT);
  await shows(FILE_QUESTION);
}

async function typePath(path: string): Promise<void> {
  await until(() => expect(screen()).toMatch(FILE_QUESTION));
  await press(path, ENTER);
}

/** Hasta la pregunta de confirmar, con ese archivo. */
async function toConfirm(path: string): Promise<void> {
  await toImport();
  await typePath(path);
  await shows(CONFIRM);
}

/** Con el resultado a la vista, Enter vuelve a Mis comprobantes. */
async function backToKinds(): Promise<void> {
  await shows(AFTER);
  await press(ENTER);
  await shows(KIND_QUESTION);
}

/** Confirma, y con el resultado visto vuelve a Mis comprobantes. */
async function importAndReturn(): Promise<void> {
  await choose(/Sí, importar/);
  await backToKinds();
}

/** Dos Facturas C que ARCA tiene. */
function twoInvoices() {
  const vouchers = [invoiceC(12, { fecha: '2026-09-30' }), invoiceC(13, { fecha: '2026-10-31' })];

  arcaInformsPoints(3);
  vouchers.forEach((voucher) => arcaHas(voucher));

  return vouchers;
}

/** La lista de Mis comprobantes vuelve a ocupar la pantalla: lo anterior queda arriba, en el historial. */
const said = (message: string) => until(() => expect(seenText()).toContain(message));

const nothingImported = async () => expect((await saved()).size).toBe(0);

/** En Windows, la ruta va entre comillas. */
const equivalent = (path: string) => `arcli comprobantes importar ${quoteShellArgument(path, process.platform)}`;

describe('dónde está (criterio 1)', () => {
  it('en producción, Mis comprobantes ofrece importar, a la vista sin desplazar', async () => {
    await open();
    await toMyVouchers();

    expect(shownText()).toMatch(IMPORT);
    // Lo marcado al abrir sigue siendo el primer tipo: Enter no cambia.
    expect(screen()).toMatch(/^❯ Factura A/m);
    expect(shownText()).not.toContain('Cargar un archivo');
  });

  it('en testing no aparece: esos comprobantes son de producción', async () => {
    await open({}, 'testing');
    await toMyVouchers();

    expect(await offers(IMPORT)).toBe(false);
  });

  it('se encuentra escribiendo en la lista', async () => {
    await open();
    await toMyVouchers();
    await press('importar');

    await until(() => expect(screen()).toMatch(/^❯ .*Importar de ARCA/m));
  });
});

describe('cómo bajar el archivo (criterio 2)', () => {
  it('lo explica en pocos pasos, con la guía y sin nombrar botones', async () => {
    await open();
    await toImport();

    const text = shownText();

    expect(text).toMatch(ARCA_TEXT);
    expect(text).toContain('Mis Comprobantes');
    expect(text).toContain('Emitidos');
    expect(text).toMatch(/período/);
    expect(text).toContain('Hasta 365 días por archivo');
    expect(text).toContain('CSV');
    expect(text).toContain('ZIP');
    expect(lines().join('')).toContain(GUIDE);
  });

  it('Esc vuelve a la lista de Mis comprobantes, sin guardar nada', async () => {
    await open();
    await toImport();
    await press(ESCAPE);

    await shows(KIND_QUESTION);
    await nothingImported();
  });
});

describe('un archivo que no es (criterio 3)', () => {
  const other = 'Fecha;Importe\n01/10/2026;10\n';

  it.each([
    ['ZIP o Excel', () => csvFile('PK\u0003\u0004resto', 'emitidos.zip'), /Es un ZIP o un Excel/],
    [
      'recibidos',
      () => csvFile(receivedCsv([invoiceC(1)]).toString(), 'recibidos.csv'),
      /Los recibidos se importan con/,
    ],
    ['vacío', () => csvFile('', 'vacio.csv'), /El archivo está vacío/],
    ['otro CSV', () => csvFile(other, 'otro.csv'), /No es el CSV de comprobantes emitidos/],
    ['que no existe', () => join(home, 'no-esta.csv'), /no-esta\.csv/],
    ['una carpeta', () => home, /carpeta/],
  ])('%s: muestra el error y deja elegir otro', async (_name, file, error) => {
    const [first] = twoInvoices();

    await open();
    await toImport();
    await typePath(file());
    await shows(error);
    await shows(FILE_QUESTION);
    await typePath(csvFile(issuedCsv([first!]).toString()));
    await shows(CONFIRM);
    await nothingImported();
  });
});

describe('antes de guardar (criterio 4)', () => {
  it('muestra los números, el período y los avisos, y pregunta una vez', async () => {
    const vouchers = twoInvoices();

    await open();
    await toConfirm(csvFile(vouchers));

    const text = seenText();

    expect(text).toMatch(/Nuevos 2/);
    expect(text).toMatch(/Se completan 0/);
    expect(text).toMatch(/Ya estaban 0/);
    expect(text).toMatch(/No se importan 0/);
    expect(text).toMatch(/30\/09\/2026 a 31\/10\/2026/);
    expect(screen()).toMatch(/^❯ .*No, dejarlo/m);
    await nothingImported();
  });

  it.each([
    ['No', ENTER],
    ['Esc', ESCAPE],
  ])('con %s no guarda nada, lo dice y vuelve a Mis comprobantes', async (_name, key) => {
    const vouchers = twoInvoices();

    await open();
    await toConfirm(csvFile(vouchers));
    await press(key);

    await said('No se importó nada.');
    await shows(KIND_QUESTION);
    await nothingImported();
  });

  it('con Ctrl+C no guarda nada, lo dice y vuelve al menú', async () => {
    const vouchers = twoInvoices();

    await open();
    await toConfirm(csvFile(vouchers));
    await press(CTRL_C);

    await inMenu();
    expect(seenText()).toContain('No se importó nada.');
    await nothingImported();
  });
});

describe('de quién es (criterio 5)', () => {
  it('de otro CUIT, no importa, lo explica sin mandar a escribir un comando y deja elegir otro', async () => {
    const [voucher] = twoInvoices();

    arcaHas(voucher!, { CodAutorizacion: '86499999999999' });
    arcaHas(invoiceC(13), { CodAutorizacion: '86499999999998' });

    await open();
    await toImport();
    await typePath(csvFile([voucher!]));
    await shows(/El archivo no es del CUIT 20-11111111-2/);
    await shows(FILE_QUESTION);

    expect(seenText()).toContain('No se importó nada.');
    expect(seenText()).toContain('Configuración > Modificar configuración');
    expect(seenText()).not.toContain('arcli config establecer');
    await nothingImported();
  });

  it('si no se puede comprobar, el CUIT queda a la vista antes de confirmar', async () => {
    const vouchers = twoInvoices();

    arcaIsDown(['FECompConsultar', 'FEParamGetPtosVenta']);
    await open();
    await toConfirm(csvFile(vouchers));

    expect(seenText()).toMatch(/no pudimos comprobar que sea del CUIT 20-11111111-2/);
    expect(seenText()).toMatch(/CUIT 20-11111111-2/);
    await nothingImported();
  });
});

describe('al terminar (criterio 6)', () => {
  it('muestra el resumen y los que no entraron, y vuelve a Mis comprobantes, donde ya se ven', async () => {
    const vouchers = twoInvoices();
    const path = csvFile([...vouchers, invoiceC(14, { moneda: 'USD', cotizacion: '1400' })]);

    await open();
    await toConfirm(path);
    await choose(/Sí, importar/);
    await shows(AFTER);

    // Sin desplazar, lo que no entró y por qué.
    expect(shownText()).toContain('En moneda extranjera');
    await backToKinds();

    const text = seenText();

    expect(text).toContain('IMPORTADO');
    expect(text).toMatch(/Nuevos 2/);
    expect(text).toMatch(/No importados 1/);
    expect(text).toContain('En moneda extranjera');
    expect(text).toContain('Comprobantes de un período');
    expect(text).not.toContain('Los ves con `arcli comprobantes`');
    expect((await saved()).size).toBe(2);
  });

  it('lo importado se ve en lo guardado en esta computadora', async () => {
    const vouchers = twoInvoices();

    await open();
    await toConfirm(csvFile(vouchers));
    await importAndReturn();
    await press(ESCAPE);
    await choose(/^Comprobantes de un período/, /^Este año/);

    await said('00003-00000013');
  });
});

describe('sin nada nuevo (criterio 7)', () => {
  it('lo dice y no pregunta', async () => {
    const vouchers = twoInvoices();
    const path = csvFile(vouchers);

    await open();
    await toConfirm(path);
    await importAndReturn();
    await choose(IMPORT);
    await typePath(path);
    await said('No hay nada nuevo para guardar.');
    await backToKinds();

    // La primera vez sí preguntó; la segunda no.
    expect(seenText().match(/¿Los importamos\?/g)).toHaveLength(1);
    expect(seenText()).toMatch(/Ya estaban 2/);
  });
});

describe('la base (criterio 8)', () => {
  it('tomada por otro ARCLI: el spinner lo dice', async () => {
    const vouchers = twoInvoices();
    const path = csvFile(vouchers);

    await open();
    await toConfirm(path);
    await importAndReturn();

    const holder = new DatabaseSync(vouchersFile());
    // El spinner va por stderr, y solo en una terminal.
    const stderr = ['isTTY', 'columns'] as const;
    const before = stderr.map((key) => Object.getOwnPropertyDescriptor(process.stderr, key));

    Object.defineProperties(process.stderr, {
      columns: { configurable: true, value: 80, writable: true },
      isTTY: { configurable: true, value: true, writable: true },
    });

    holder.exec('BEGIN EXCLUSIVE');

    try {
      await choose(IMPORT);
      await typePath(path);
      await until(() => expect(spinnerTexts().join('\n')).toMatch(/Esperando la base de esta computadora/));
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
      stderr.forEach((key, index) => {
        const original = before[index];

        if (original) Object.defineProperty(process.stderr, key, original);
        else delete (process.stderr as unknown as Record<string, unknown>)[key];
      });
    }

    await backToKinds();
  });

  it('dañada: el error de siempre, sin empezar otra y sin romper el asistente', async () => {
    const vouchers = twoInvoices();

    mkdirSync(dirname(vouchersFile()), { recursive: true });
    writeFileSync(vouchersFile(), 'esto no es una base de datos');
    const before = readFileSync(vouchersFile());

    await open();
    await toImport();
    await typePath(csvFile(vouchers));
    await shows(/datos restaurar/);
    await choose(/Volver a Consultas/);
    await asked();

    expect(shownText()).toContain('¿Qué querés consultar?');
    expect(readFileSync(vouchersFile())).toEqual(before);
  });
});

describe('el comando equivalente (criterio 9)', () => {
  it('lo muestra al terminar, con la ruta elegida', async () => {
    const vouchers = twoInvoices();
    const path = csvFile(vouchers);

    await open({ columns: 200, rows: 45 });
    await toConfirm(path);
    await importAndReturn();

    expect(seenText()).toContain('Esto equivale a:');
    expect(history().join('\n')).toContain(equivalent(path));
  });

  it('respeta la config que lo oculta', async () => {
    const vouchers = twoInvoices();

    writeConfig({ asistente: { comandoEquivalente: false } });
    await open();
    await toConfirm(csvFile(vouchers));
    await importAndReturn();

    expect(seenText()).not.toContain('Esto equivale a:');
  });
});

describe('80x24 (criterio 10)', () => {
  it('ninguna línea se pasa del ancho y la pregunta queda a la vista con los números', async () => {
    const vouchers = twoInvoices();

    await open();
    await toImport();
    // Los pasos, la guía y el campo entran juntos.
    expect(shownText()).toMatch(ARCA_TEXT);
    await typePath(csvFile(vouchers));
    await shows(CONFIRM);

    expect(shownText()).toMatch(/Nuevos 2/);
    await importAndReturn();
    expect(Math.max(...history().map((line) => visibleWidth(line)))).toBeLessThanOrEqual(80);
    expect(arca().blocked).toEqual([]);
  });
});
