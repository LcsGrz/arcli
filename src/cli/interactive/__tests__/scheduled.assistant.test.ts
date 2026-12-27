import { writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { stripAnsi, visibleWidth } from '../../../ui';
import { rows } from '../../commands/__tests__/pendientes.fixture';
import { FC } from '../../commands/__tests__/pendientes.reintentar.fixture';
import { addOtherIssuer, OTHER_CUIT, programada } from '../../commands/__tests__/programadas.fixture';
import { selectIssuer } from '../../config-service';

import { ENTER, ESCAPE, lines, press } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  choose,
  inMenu,
  leave,
  offers,
  openAssistant,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
} from './pending-menu.fixture';

/*
 * "Programados" en el asistente, en una pantalla de verdad: la lista de todos los CUIT, verlos, cancelarlos y activar o
 * desactivar que salgan solos. El sistema operativo está en memoria: no se instala nada. Hoy es el 18/11/2026.
 */

vi.mock('../../../modules/update-check/update-check.service', async (original) => ({
  ...(await original<typeof import('../../../modules/update-check/update-check.service')>()),
  checkForUpdate: vi.fn(),
}));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ARCLI }));
vi.mock('../../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));
vi.mock('../../../services/process/notifier', () => ({ notify: vi.fn() }));

const ARCLI = { cliPath: '/opt/arcli/dist/cli/index.js', nodePath: '/opt/node' };

usePendingAssistant();

// eslint-disable-next-line no-control-regex -- las secuencias con las que la terminal mueve el cursor
const CURSOR_MOVE = /\u001B\[(?:\?25[hl]|\d*[ABGK])/;

let system: FakeTaskSystem;

beforeEach(() => {
  // Lo que una corrida anterior eligió con "Cambiar de CUIT" no pasa a la que sigue.
  selectIssuer(undefined);
  system = createFakeTaskSystem();
  Object.values(ARCLI).forEach((path) => system.programs.add(path));
  vi.mocked(openTaskSystem).mockReturnValue(system);
});

/** Para mirar las pantallas a mano: con `ARCLI_CAPTURAS`, las deja en ese archivo. */
const capture = (name: string) => {
  if (process.env.ARCLI_CAPTURAS) {
    writeFileSync(`${process.env.ARCLI_CAPTURAS}/${name}.txt`, lines().join('\n'));
  }
};

async function schedule(): Promise<void> {
  await programada(FC, '20/11/2026');
  await addOtherIssuer();
  await programada(FC, '25/11/2026', '--emisor', OTHER_CUIT, '--repetir', 'mensual');
}

/** La factura como se ve en "¿Emitimos?": desde su último recuadro hasta las opciones. */
const invoiceShown = () => seenText().slice(seenText().lastIndexOf('FACTURA C')).replaceAll(/\s+/g, ' ');

describe('"Programados"', () => {
  it('va después de lo de emitir, marcado como nuevo, y el menú arranca en emitir', async () => {
    await schedule();
    await openAssistant({ rows: 60 });
    await inMenu();

    const shown = lines();
    const at = (option: RegExp) => shown.findIndex((line) => option.test(line));

    expect(shown[at(/Emitir factura/)]).toMatch(/^❯/);
    expect(at(/Programados \(nuevo\)/)).toBeGreaterThan(at(/Cargar un archivo/));
    expect(aboveMenu()).toEqual([]);
    await leave();
  });

  it('después de "Cambiar de CUIT" sigue listando los de todos, y el comando para emitirlos no lleva CUIT', async () => {
    await schedule();
    await openAssistant({ columns: 80, rows: 60 });
    await choose(/^Cambiar de CUIT/, /estudio/);
    await inMenu();
    await choose(/^Programados/);
    await asked();

    expect(await offers(/20\/11\/2026/)).toBe(true);
    expect(await offers(/25\/11\/2026/)).toBe(true);
    expect(seenText().replaceAll(/\s+/g, ' ')).toContain('arcli programadas correr');
    await leave();
  });

  it('sin ninguno y sin la tarea, el menú no tiene el botón', async () => {
    await openAssistant();

    expect(await offers(/^Programados/)).toBe(false);
    await leave();
  });

  it.each([80, 40])('lista los de los dos CUIT, muestra uno y lo cancela, a %i columnas', async (columns) => {
    await schedule();
    await openAssistant({ columns, rows: 60 });
    capture(`menu-${columns}`);
    await choose(/^Programados/);
    await asked();
    capture(`lista-${columns}`);

    expect(seenText()).toContain('20/11/2026');
    expect(seenText()).toContain('25/11/2026');
    expect(seenText().replaceAll(/\s/g, '')).toContain('estudio');

    await choose(/25\/11\/2026/);
    await asked();
    capture(`ver-${columns}`);
    await choose(/Cancelarlo/);
    await asked();
    capture(`cancelar-${columns}`);
    expect(shownText()).toContain('no sale ninguno');
    await choose(/Sí, cancelarlo/);
    await until(() => expect(seenText()).toContain('Se canceló'));
    await asked();

    expect(await offers(/25\/11\/2026/)).toBe(false);
    expect(await offers(/20\/11\/2026/)).toBe(true);
    await leave();
  });

  it('con "No" y con Esc no cancela', async () => {
    await schedule();
    await openAssistant();
    await choose(/^Programados/, /20\/11\/2026/, /Cancelarlo/);
    await asked();
    await press(ENTER);
    await asked();

    expect(await offers(/20\/11\/2026/)).toBe(true);
    await choose(/20\/11\/2026/, /Cancelarlo/);
    await asked();
    await press(ESCAPE);
    await asked();
    expect(await offers(/20\/11\/2026/)).toBe(true);
    await leave();
  });

  it('activa y desactiva que salgan solos, y con la tarea activa el botón sigue sin ninguno', async () => {
    await schedule();
    await openAssistant({ columns: 80 });
    await choose(/^Programados/, /^.*Que salgan solos/);
    await asked();
    capture('activar-80');
    await choose(/Sí, que salgan solos/);
    await until(() => expect(seenText()).toContain('salen solos'));
    await asked();
    expect(system.loaded).toBe(true);

    expect(await offers(/Que no salgan solos/)).toBe(true);
    await press(ENTER);
    await until(() => expect(seenText()).toContain('ya no salen solos'));
    await asked();
    expect(system.loaded).toBe(false);
    await leave();
  });

  it('con la tarea activa y sin ninguno, dice cómo se programa', async () => {
    const { activateScheduledTask } = await import('../../commands/scheduled-task.action');

    await activateScheduledTask(true, true);
    await openAssistant({ columns: 80 });
    await choose(/^Programados/);
    await asked();
    capture('vacia-80');

    expect(seenText().replaceAll(/\s+/g, ' ')).toContain('No, programar para otro día');
    await backToMenu();
    await inMenu();
    await leave();
  });
});

describe('programar al final de una factura', () => {
  it.each([80, 40])('pide el día, si se repite y confirma, con Esc que vuelve, a %i columnas', async (columns) => {
    await openAssistant({ columns, rows: 60 });
    await choose(/^Emitir factura$/, /^Factura C$/, /^Consumidor final$/, /^Servicios$/);
    await asked();
    await press(...'1000', ENTER);
    await asked();
    await press(ENTER);
    await asked();
    capture(`emitimos-${columns}`);

    const before = invoiceShown();

    await choose(/programar para otro día/);
    await asked();
    capture(`dia-${columns}`);
    await press(...'+5', ENTER);
    await asked();
    capture(`repite-${columns}`);
    await choose(/^Todos los meses$/);
    await asked();
    capture(`email-${columns}`);
    await choose(/^✕ No$/);
    await asked();
    capture(`confirmar-${columns}`);
    expect(shownText().replaceAll(/\s+/g, ' ')).toContain('¿Lo programamos');

    await press(ESCAPE, ESCAPE, ESCAPE, ESCAPE);
    await asked();
    expect(shownText().replaceAll(/\s+/g, ' ')).toContain('¿Emitimos');
    // La del día programado se mostró en el medio: la de hoy vuelve igual que estaba.
    expect(invoiceShown()).toBe(before);
    expect(rows()).toEqual([]);

    await choose(/programar para otro día/);
    await asked();
    await press(...'+5', ENTER);
    await asked();
    await choose(/^Solo una vez$/);
    await choose(/^✕ No$/);
    await choose(/Sí, programarlo/);
    await until(() => expect(seenText()).toContain('Quedó programado'));
    await asked();
    capture(`guardado-${columns}`);
    // La primera vez, si sale solo.
    await choose(/No, lo corro yo/);
    await inMenu();

    expect(rows().map(({ estado }) => estado)).toEqual(['programado']);
    expect(await offers(/^Programados/)).toBe(true);
    expect(sentByAssistant()).toEqual([]);
    // Lo que se escribe entero (paneles y avisos), sin los redibujos de las preguntas. El comando para copiar va en una
    // sola línea a propósito, y las respuestas contestadas las escribe la librería de preguntas: las parte la terminal.
    const tooWide = vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .filter((chunk) => !CURSOR_MOVE.test(chunk))
      .flatMap((chunk) => stripAnsi(chunk).split('\n'))
      .filter((line) => visibleWidth(line.trimEnd()) > columns && !line.includes('arcli ') && !line.startsWith('✔ '));

    expect(tooWide).toEqual([]);
    await leave();
  });

  it('si falla algo después de guardarlo, dice que quedó programado y no vuelve a preguntar', async () => {
    await openAssistant({ columns: 80, rows: 60 });
    await choose(/^Emitir factura$/, /^Factura C$/, /^Consumidor final$/, /^Servicios$/);
    await asked();
    await press(...'1000', ENTER);
    await asked();
    await press(ENTER);
    await choose(/programar para otro día/);
    await asked();
    await press(...'+5', ENTER);
    await choose(/^Solo una vez$/, /^✕ No$/, /Sí, programarlo/);
    await asked();
    vi.spyOn(system, 'write').mockImplementation(() => {
      throw new Error('disco lleno');
    });
    await choose(/No, lo corro yo/);
    await inMenu();

    expect(seenText().replaceAll(/\s+/g, ' ')).toContain('Quedó programado igual');
    expect(rows()).toHaveLength(1);
    await leave();
  });
});

describe('"Editar"', () => {
  it.each([80, 40])('lista cada dato con su valor, a %i columnas', async (columns) => {
    await programada(FC, '20/11/2026', '--repetir', 'mensual');
    await openAssistant({ columns, rows: 60 });
    await choose(/^Programados/);
    await asked();
    await choose(/20\/11\/2026/);
    await asked();
    capture(`acciones-${columns}`);
    await choose(/Editar/);
    await asked();
    capture(`editar-${columns}`);

    const shown = seenText().replaceAll(/\s+/g, ' ');

    for (const row of ['Sale el', 'Se repite', 'Monto', 'Receptor', 'Email', 'Listo']) {
      expect(shown).toContain(row);
    }

    expect(Math.max(...lines().map(visibleWidth))).toBeLessThanOrEqual(columns);
    await leave();
  });
});
