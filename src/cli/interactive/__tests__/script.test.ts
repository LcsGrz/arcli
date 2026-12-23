import { describe, expect, it } from 'vitest';

import { createScript } from './script';

/** El control de los guiones: sin él, un flujo que deja de hacer una pregunta pasa igual. */
describe('un guion con respuestas sin usar hace fallar su test', () => {
  it.fails('si no se preguntó', async () => {
    const script = createScript([
      [/Monto/, '100'],
      [/Fecha/, ''],
    ]);

    await script.askTextStep('Monto:');
  });

  it.fails('si se preguntó otra cosa y el flujo atajó el error', async () => {
    const script = createScript([[/Monto/, '100']]);

    await script.askTextStep('Fecha:').catch(() => undefined);
  });

  it('con todas usadas, no', async () => {
    const script = createScript([[/Monto/, '100']]);

    expect(await script.askTextStep('Monto:')).toBe('100');
  });
});
