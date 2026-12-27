import { writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { rows } from '../../commands/__tests__/pendientes.fixture';
import { FC } from '../../commands/__tests__/pendientes.reintentar.fixture';
import { addOtherIssuer, OTHER_CUIT, programada } from '../../commands/__tests__/programadas.fixture';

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

let system: FakeTaskSystem;

beforeEach(() => {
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

describe('"Programados"', () => {
  it('sin ninguno y sin la tarea, el menú no tiene el botón', async () => {
    await openAssistant();

    expect(aboveMenu()).not.toContain('Programados');
    await leave();
  });

  it.each([80, 40])('lista los de los dos CUIT, muestra uno y lo cancela, a %i columnas', async (columns) => {
    await schedule();
    await openAssistant({ columns, rows: 60 });
    capture(`menu-${columns}`);
    await choose(/^Programados$/);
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
    await choose(/^Programados$/, /20\/11\/2026/, /Cancelarlo/);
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
    await choose(/^Programados$/, /^.*Que salgan solos/);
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
    await choose(/^Programados$/);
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
    await choose(/programar para otro día/);
    await asked();
    capture(`dia-${columns}`);
    await press(...'+5', ENTER);
    await asked();
    capture(`repite-${columns}`);
    await choose(/^Todos los meses$/);
    await asked();
    capture(`confirmar-${columns}`);
    expect(shownText().replaceAll(/\s+/g, ' ')).toContain('¿Lo programamos');

    await press(ESCAPE, ESCAPE, ESCAPE);
    await asked();
    expect(shownText().replaceAll(/\s+/g, ' ')).toContain('¿Emitimos');
    expect(rows()).toEqual([]);

    await choose(/programar para otro día/);
    await asked();
    await press(...'+5', ENTER);
    await asked();
    await choose(/^Solo una vez$/);
    await choose(/Sí, programarlo/);
    await until(() => expect(seenText()).toContain('Quedó programado'));
    await asked();
    capture(`guardado-${columns}`);
    // La primera vez, si sale solo.
    await choose(/No, lo corro yo/);
    await inMenu();

    expect(rows().map(({ estado }) => estado)).toEqual(['programado']);
    expect(aboveMenu()).toContain('Programados');
    expect(sentByAssistant()).toEqual([]);
    await leave();
  });
});
