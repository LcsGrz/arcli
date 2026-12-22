import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { LAST_NUMBER } from '../../../testing/arca-ledger';

import { arca, arcli, errorOf, FC, FE, file, stopArca, useArcliProcesses } from './arcli-process.fixture';

/**
 * Dejar pendiente lo que no se llegó a mandar, con el `arcli` compilado y un proceso por comando: con ARCA caída de verdad
 * (nadie escucha en su puerto), uno lo deja y otro lo lista, lo descarta o lo emite. Nada sale a la red. Los
 * casos, en pending-unsent.command.test.ts.
 */
useArcliProcesses();

interface Listed {
  readonly pendientes: ReadonlyArray<Record<string, unknown> & { readonly id: string }>;
}

const list = async (): Promise<Listed['pendientes']> =>
  (JSON.parse((await arcli('pendientes', '--json')).stdout) as Listed).pendientes;

describe('con ARCA caída', () => {
  it.each([
    ['fc', FC, { tipoArca: 11, total: 1000 }],
    ['fe', FE, { receptor: 'ACME LLC', tipoArca: 19, total: 1500 }],
  ])('%s: queda pendiente, otro proceso lo muestra y otro lo descarta', async (_name, args, expected) => {
    await stopArca();

    const { code, stderr, stdout } = await arcli(...args, '--emitir', '--json', '--dejar-pendiente');
    const error = errorOf(stderr);

    expect(error).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: { pendiente: expect.any(String) } });
    expect([code, stdout]).toEqual([1, '']);

    const listed = await list();

    expect(listed).toMatchObject([
      { estado: 'sin-enviar', id: error.detalles?.pendiente, numero: null, puntoVenta: 3, ...expected },
    ]);

    expect((await arcli('pendientes', 'descartar', listed[0]?.id ?? '', '--confirmar', '--json')).code).toBe(0);
    expect(await list()).toEqual([]);
  });

  it.each([
    ['fc', FC, 'FECAESolicitar', 11],
    ['fe', FE, 'FEXAuthorize', 19],
  ])(
    '%s: cuando vuelve, `reintentar --emitir` lo emite una vez y sale de la lista',
    async (_name, args, emission, type) => {
      const ledger = arca().useLedger();

      // Caída con 503 y no apagada: al volver es el mismo servidor.
      arca().respond(() => ({ estado: 503 }));

      const left = errorOf((await arcli(...args, '--emitir', '--json', '--dejar-pendiente')).stderr);
      const id = left.detalles?.pendiente;

      expect(id).toEqual(expect.any(String));
      expect(arca().count(emission)).toBe(0);

      arca().respond(() => undefined);

      const { code, stderr, stdout } = await arcli('pendientes', 'reintentar', '--emitir', '--json');

      expect(ledger.authorizations).toMatchObject([{ number: LAST_NUMBER + 1, type }]);
      expect(arca().count(emission)).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({
        emitidos: 1,
        resultados: [{ cae: ledger.authorizations[0]?.cae, id, resultado: 'emitido' }],
        sinEmitir: 0,
      });
      expect([code, stderr]).toEqual([0, '']);
      expect(await list()).toEqual([]);
    },
  );

  it('sin el flag no queda nada', async () => {
    await stopArca();

    const { code, stderr } = await arcli(...FC, '--emitir', '--json');

    expect(code).toBe(1);
    expect(errorOf(stderr)).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: null });
    expect(await list()).toEqual([]);
  });
});

describe('ARCA se cae a mitad de un lote', () => {
  it('quedan los que faltan, en orden, y otro proceso los muestra', async () => {
    writeFileSync(
      file('lote.json'),
      JSON.stringify([1000, 2000, 3000].map((montoTotal) => ({ concepto: 'servicios', montoTotal }))),
    );
    arca().respond((operation, call) =>
      operation === 'FECompUltimoAutorizado' && call >= 2 ? { estado: 503 } : undefined,
    );

    const args = ['fc', '--cargar', file('lote.json'), '--cfinal', '--emitir', '--json', '--dejar-pendiente'];
    const { code, stderr, stdout } = await arcli(...args);
    const error = errorOf(stderr);

    expect(error).toMatchObject({ codigo: 'BATCH_EMISSION_ERROR', detalles: { procesados: 1, sinProcesar: [2, 3] } });
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject([{ cae: '75123456789012', numero: 42 }]);
    expect(arca().count('FECAESolicitar')).toBe(1);

    const listed = await list();

    expect(listed.map(({ total }) => total)).toEqual([2000, 3000]);
    expect(error.detalles?.pendientes).toEqual(listed.map(({ id }) => id));
  });
});
