import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { waitForArca } from '../arca-wait';

import { resetSpinners, spinnerTexts, spinning } from './fake-ora';

vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

/*
 * Revisión de mutantes de LIBRO-1 PR 3b: `waitForArca` le pasa a quien espera con qué cambiarle el texto al spinner (la
 * base tomada por otro ARCLI). Con el spinner de siempre (sin `pending`) también, sin terminal no hace nada, y adentro
 * de otra espera no se abre un segundo spinner.
 */

const original = { columns: process.stderr.columns, isTTY: process.stderr.isTTY };

beforeEach(() => {
  resetSpinners();
  // El spinner solo se muestra si stderr, donde escribe, es una terminal con ancho conocido.
  Object.assign(process.stderr, { columns: 80, isTTY: true });
});

afterEach(() => {
  Object.assign(process.stderr, original);
});

describe('waitForArca', () => {
  it('sin "pending", le cambia el texto al spinner que gira', async () => {
    await waitForArca('Buscando la factura E en ARCA...', async (_signal, setText) => {
      setText('Esperando la base...');
    });

    expect(spinnerTexts()).toEqual(['Buscando la factura E en ARCA...', 'Esperando la base...']);
  });

  it('sin terminal no hay spinner, y cambiarle el texto no hace nada', async () => {
    Object.assign(process.stderr, { isTTY: false });

    await expect(
      waitForArca('Buscando la factura E en ARCA...', async (_signal, setText) => {
        setText('Esperando la base...');

        return 42;
      }),
    ).resolves.toBe(42);
    expect(spinnerTexts()).toEqual([]);
  });

  it('adentro de otra espera no abre un segundo spinner', async () => {
    await waitForArca('Consultando ARCA...', async () => {
      await waitForArca('Buscando comprobantes...', async (_signal, setText) => {
        expect(spinning()).toEqual(['Consultando ARCA...']);
        setText('Esperando la base...');
      });
    });

    expect(spinnerTexts()).toEqual(['Consultando ARCA...']);
  });
});
