import { afterEach, describe, expect, it, vi } from 'vitest';

import { arcaHas, invoiceC } from '../../commands/__tests__/comprobantes.importar.fixture';
import { usePendingCommands } from '../../commands/__tests__/pendientes.fixture';
import { arcaSays } from '../../commands/__tests__/resumen.fixture';

import { closeScreen, lines, openScreen, resize, screen, start } from './assistant-screen';
import { asked, choose, inMenu, until } from './pending-menu.fixture';

/**
 * Mis comprobantes en una pantalla de 80x24: el asistente entero, con teclas y el ARCA falso. Con todas las acciones del
 * comprobante, la pregunta, las opciones y la ayuda se ven juntas.
 */

vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));

usePendingCommands();
vi.setConfig({ testTimeout: 40_000 });

afterEach(async () => {
  await closeScreen();
});

describe('80x24', () => {
  it('las acciones del comprobante entran enteras', async () => {
    arcaHas(invoiceC(1));
    arcaSays({ 11: 1 });
    openScreen({ showsStderr: true });
    resize(80, 24);
    start();
    await inMenu();
    await choose(/^Consultas/, /^Mis comprobantes/, /^Factura C/, /^00003-00000001/);
    await asked();

    await until(() => {
      const shown = lines();
      const from = shown.findLastIndex((line) => line.startsWith('? ¿Qué hacemos con este comprobante?'));
      const menu = shown.slice(from).join('\n');

      expect(from, screen()).toBeGreaterThanOrEqual(0);
      expect(menu).toMatch(
        /Mandar por email.*Mandar por WhatsApp.*Generar el PDF.*Corregirla.*nota de crédito.*nota de débito.*Repetirlo.*Volver/s,
      );
      expect(menu).toMatch(/elegir/);
      expect(shown.length).toBeLessThanOrEqual(24);
    });
  });
});
