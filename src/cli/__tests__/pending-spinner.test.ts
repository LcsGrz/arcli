import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSpinners, spinnerTexts, spinning } from '../interactive/__tests__/fake-ora';
import { withPendingSpinner } from '../pending-spinner';

vi.mock('ora', async () => (await import('../interactive/__tests__/fake-ora')).fakeOra());

const original = { columns: process.stderr.columns, isTTY: process.stderr.isTTY };

beforeEach(() => {
  resetSpinners();
  // El spinner solo se muestra si stderr, donde escribe, es una terminal con ancho conocido.
  Object.assign(process.stderr, { columns: 80, isTTY: true });
});

afterEach(() => {
  Object.assign(process.stderr, original);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('withPendingSpinner', () => {
  it('lo que contesta enseguida no muestra spinner', async () => {
    await expect(withPendingSpinner('Buscando comprobantes...', async () => 42)).resolves.toBe(42);
    expect(spinnerTexts()).toEqual([]);
  });

  it('lo que tarda lo muestra y lo detiene al terminar', async () => {
    await withPendingSpinner('Buscando comprobantes...', async () => {
      await tick();
      expect(spinning()).toEqual(['Buscando comprobantes...']);
    });
    expect(spinning()).toEqual([]);
  });

  // LIBRO-1 PR 3b: la base tomada cambia el texto, también antes de que el spinner llegue a arrancar.
  it('un texto cambiado antes de arrancar es con el que arranca', async () => {
    await withPendingSpinner('Buscando comprobantes...', async (setText) => {
      setText('Esperando la base...');
      await tick();
    });
    expect(spinnerTexts()).toEqual(['Esperando la base...']);
  });

  it('con el spinner girando, le cambia el texto', async () => {
    await withPendingSpinner('Buscando comprobantes...', async (setText) => {
      await tick();
      setText('Esperando la base...');
    });
    expect(spinnerTexts()).toEqual(['Buscando comprobantes...', 'Esperando la base...']);
  });

  it('sin texto no hay spinner, y cambiarle el texto no hace nada', async () => {
    await withPendingSpinner(null, async (setText) => {
      setText('Esperando la base...');
      await tick();
    });
    expect(spinnerTexts()).toEqual([]);
  });
});
