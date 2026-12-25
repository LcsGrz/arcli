import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { arcli, file, useArcliProcesses } from './arcli-process.fixture';

/** Varios `arcli config establecer` a la vez: cada uno cambia su clave y ninguno pisa la de otro. */
describe('varios arcli cambiando la config a la vez', () => {
  useArcliProcesses();

  it('quedan todas las claves', async () => {
    const changes = [
      ['puntoVenta', '7'],
      ['pdf', 'siempre'],
      ['alicuota', '10.5'],
      ['filasPorLista', '20'],
    ];
    const results = await Promise.all(
      changes.map(([key = '', value = '']) => arcli('config', 'establecer', key, value)),
    );

    expect(results.map(({ code, stderr }) => ({ code, stderr }))).toEqual(changes.map(() => ({ code: 0, stderr: '' })));
    expect(JSON.parse(readFileSync(file('config.json'), 'utf8'))).toMatchObject({
      alicuotaPorDefecto: '10.5',
      filasPorLista: 20,
      pdf: 'siempre',
      puntoVentaPorDefecto: 7,
    });
  });
});
