import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcaHas, csvFile, emitted, invoiceC, saved } from '../../commands/__tests__/comprobantes.importar.fixture';
import { usePendingCommands, writeConfig } from '../../commands/__tests__/pendientes.fixture';
import { arcaSays, save, seedCategoriesTable } from '../../commands/__tests__/resumen.fixture';

import { closeScreen, ENTER, openScreen, press, resize, screen, start } from './assistant-screen';
import { asked, choose, inMenu, shownText, until } from './pending-menu.fixture';

/**
 * Consultas en una pantalla de 80x24: el asistente entero, con teclas, SQLite y el ARCA falso. Lo que importa tiene que
 * verse, no quedar arriba del menú.
 */

vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));

usePendingCommands();
vi.setConfig({ testTimeout: 40_000 });

const SUMMARY = /^Cuánto te queda del tope/;
const BACK_TO_QUERIES = /Volver a Consultas/;

beforeEach(() => {
  writeConfig({ entornoPorDefecto: 'produccion' });
  seedCategoriesTable();
});

afterEach(async () => {
  await closeScreen();
});

async function openQueries(): Promise<void> {
  openScreen({ showsStderr: true });
  resize(80, 24);
  start();
  await inMenu();
  await choose(/^Consultas/);
  await asked();
}

const shows = (pattern: RegExp) => until(() => expect(shownText(), screen()).toMatch(pattern));

/** El resultado o el error está a la vista, y Enter vuelve a Consultas. */
async function seesAndReturns(pattern: RegExp): Promise<void> {
  await shows(/¿Y ahora\?.*Volver a Consultas/);
  await shows(pattern);
  await choose(BACK_TO_QUERIES);
  await shows(/¿Qué querés consultar\?/);
}

describe('80x24', () => {
  it('un error en Consultas se ve antes de volver al menú', async () => {
    writeConfig({ emisor: { condicionIva: 'responsable-monotributo' } });
    await openQueries();
    await choose(/^Libro IVA/);

    await seesAndReturns(/monotributo/i);
  });

  it('un resultado que vuelve directo al menú se ve antes', async () => {
    await openQueries();
    await choose(/^Estado de ARCA/);

    await seesAndReturns(/ESTADO DE ARCA|Servidores|Punto de venta/i);
  });

  /** Consultas > el resumen, diciendo que falta importar algo. */
  async function openIncomplete(): Promise<void> {
    await openQueries();
    await choose(SUMMARY, /Sí, también por fuera/, /No, o no estoy seguro/);
  }

  const importFile = async (path: string) => {
    await choose(/Importar de ARCA/);
    await shows(/¿Qué archivo importamos\?/);
    await press(path, ENTER);
  };

  const first = invoiceC(1, { fecha: '2026-03-10', total: 100_000_000 });
  const second = invoiceC(2, { fecha: '2026-10-05', total: 100_000_000 });

  it('el total queda a la vista en la pregunta del resumen', async () => {
    await save(emitted(first), emitted(second));
    arcaSays({ 11: 2 });
    await openIncomplete();

    await shows(/Total parcial: \$ 2\.000\.000\. ¿Y ahora\?/);
  });

  it('importar de verdad guarda, vuelve a preguntar y calcula de nuevo', async () => {
    const third = invoiceC(3, { fecha: '2026-10-20', total: 500_000_00 });

    await save(emitted(first), emitted(second));
    [first, second, third].forEach((voucher) => arcaHas(voucher));
    arcaSays({ 11: 3 });
    await openIncomplete();
    await importFile(csvFile([third]));
    await choose(/Sí, importar/, /Volver al resumen/);
    await choose(/Sí, también por fuera/, /Sí, están todos/);

    await shows(/Te quedan \$ [\d.,]+\. ¿Y ahora\?/);
    expect((await saved()).size).toBe(3);
  });

  it('sin nada nuevo para guardar, al volver pregunta y calcula de nuevo', async () => {
    await save(emitted(first), emitted(second));
    [first, second].forEach((voucher) => arcaHas(voucher));
    arcaSays({ 11: 2 });
    await openIncomplete();
    await importFile(csvFile([first, second]));
    await shows(/nada nuevo/);
    await choose(/Volver al resumen/);
    await choose(/Sí, también por fuera/, /Sí, están todos/);

    await shows(/Te quedan \$ [\d.,]+\. ¿Y ahora\?/);
  });
});
