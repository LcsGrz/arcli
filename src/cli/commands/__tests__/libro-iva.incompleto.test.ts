import { describe, expect, it, vi } from 'vitest';

import { CLIENT_CUIT, companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { VatBookIncompleteDetails } from '../../../modules/vat-book/vat-book';
import type { VatBookJson } from '../../../modules/vat-book/vat-book.presenter';

import {
  CBTE_FILE,
  exportVoucher,
  facturasA,
  json,
  jsonError,
  libroIva,
  linesOf,
  neighbors,
  outFolder,
  run,
  seed,
  seedClient,
  seedLastNumber,
  seen,
  useVatBookCommand,
  voucher,
  without,
  writtenEntries,
  writtenFile,
} from './libro-iva.fixture';

/**
 * Tests primero de `arcli libro-iva` (Libro IVA Digital de ventas, PR 3) cuando el mes no está entero: no escribe nada
 * (se mira la carpeta) y dice todo lo que falta junto, cada grupo con el comando que lo completa, en el texto y en
 * `detalles` de `VAT_BOOK_INCOMPLETE`. Contra SQLite de verdad: los reemplazados y `consultadoEl` (UTC) pasan por el
 * adaptador. La parte pura (cada regla de bordes y huecos) está en vat-book.completeness.test.ts.
 */

vi.mock('../../../services/arca/arca-client.factory', async () => {
  const { arcaCalls: calls } = await import('./libro-iva.fixture');

  return {
    ArcaClientFactory: class {
      public create(): never {
        calls.count += 1;

        throw new Error('El Libro IVA no va a ARCA.');
      }
    },
  };
});

useVatBookCommand();

const FA_101_A_103 = { desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 } as const;

/** El error de un mes incompleto, con stdout vacío y nada escrito en la carpeta. */
async function incomplete(...args: string[]) {
  const error = jsonError<VatBookIncompleteDetails>(await libroIva('--periodo', '11/2026', '--json', ...args));

  expect(error.codigo).toBe('VAT_BOOK_INCOMPLETE');
  expect(writtenEntries()).toEqual([]);

  return error.detalles;
}

describe('arcli libro-iva: huecos', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('un número que falta en el medio: no escribe y dice el comando que lo trae', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)]);

    const detalles = await incomplete();

    expect(detalles).toMatchObject({
      bordes: [],
      huecos: [
        {
          comando: expect.stringMatching(/^arcli consultar fa 102 --pv 3\b/),
          desde: 102,
          hasta: 102,
          puntoVenta: 3,
          tipo: 1,
        },
      ],
      noRepresentables: [],
      periodo: '2026-11',
      sinDetalle: [],
    });
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('en texto: exit 1, el comando a la vista y ningún archivo', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)]);

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('arcli consultar fa 102 --pv 3');
    expect(writtenEntries()).toEqual([]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('el comando sugerido va al entorno del libro: con --testing y la config en producción, lleva --testing', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)], 'testing');

    const detalles = await incomplete('--testing');

    expect(detalles.huecos[0]?.comando).toMatch(/^arcli consultar fa 102 --pv 3\b.*--testing/);
  });
});

describe('arcli libro-iva: los bordes del mes', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('falta el anterior al primero: puede haber del mes antes, con el consultar del anterior', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'anterior')]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({
        comando: expect.stringMatching(/^arcli consultar fa 100 --pv 3\b/),
        lado: 'inicio',
        puntoVenta: 3,
        tipo: 1,
      }),
    ]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('falta el siguiente al último y no hay últimos números: arcli ultimos, y desde cuándo sirve (después del 10/12)', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: expect.stringMatching(/^arcli ultimos fa --pv 3\b/), lado: 'fin' }),
    ]);
    expect(detalles.ultimosDespuesDel).toBe('2026-12-10');
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('en texto, el borde sin confirmar dice desde qué día sirve correr arcli ultimos', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('arcli ultimos fa --pv 3');
    expect(seen(result)).toMatch(/1[01]\/12(\/2026)?/);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('ARCA dijo el último (arcli ultimos) pasada la ventana de fechas: el fin está confirmado y escribe', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);
    await seedLastNumber({ numero: 102, puntoVenta: 3, tipo: 1 }, '2026-12-11T15:00:00.000Z');

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.comprobantes.cantidad).toBe(2);
    expect(linesOf(writtenFile(CBTE_FILE))).toHaveLength(2);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('consultadoEl es UTC: a las 02:00Z del 11/12 en la Argentina es todavía 10/12, dentro de la ventana, y no alcanza', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);
    await seedLastNumber({ numero: 102, puntoVenta: 3, tipo: 1 }, '2026-12-11T02:00:00.000Z');

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([expect.objectContaining({ lado: 'fin', puntoVenta: 3, tipo: 1 })]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('un tipo y punto de venta conocido sin comprobantes en el mes y sin nada que lo confirme: "mes", con arcli ultimos', async () => {
    await seed([voucher({ fecha: '2026-10-20', numero: 50, tipo: 6 })]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({
        comando: expect.stringMatching(/^arcli ultimos fb --pv 3\b/),
        lado: 'mes',
        puntoVenta: 3,
        tipo: 6,
      }),
    ]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('numeración que no sigue las fechas (una E fechada antes que la anterior): no es un hueco del mes', async () => {
    // fe 21 se emitió el 2/11 con fecha 30/10 (WSFEX deja fechar hasta 5 días antes): es de octubre, no falta en
    // noviembre. Con el anterior del mes mayor que el primero, el borde no se puede leer como siempre.
    await seed([
      exportVoucher({ fecha: '2026-10-28', numero: 19, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-30', numero: 21, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 23, puntoVenta: 4, tipo: 19 }),
    ]);

    const result = await libroIva('--periodo', '11/2026', '--json');
    const text = `${result.stdout}${result.stderr}`;

    // El 21 está guardado (en octubre): pedir que se consulte no lo arregla nunca.
    expect(text).not.toMatch(/arcli consultar fe 21\b/);

    if (result.code === 0) {
      // Si lo da por entero, entran la 20 y la 22, y nada más.
      expect(linesOf(writtenFile(CBTE_FILE)).map((line) => line.slice(8, 36))).toEqual([
        `01900004${'20'.padStart(20, '0')}`,
        `01900004${'22'.padStart(20, '0')}`,
      ]);
    } else {
      const detalles = jsonError<VatBookIncompleteDetails>(result).detalles;

      expect(detalles.huecos.filter(({ tipo }) => tipo === 19)).toEqual([]);
      expect(detalles.revisado).toEqual([{ puntoVenta: 4, tipo: 19 }]);
    }
  });

  // Decisión del PM del 8/12 (a confirmar con Lucas): la numeración desordenada no es un hueco ni frena el libro; sale
  // con un aviso que nombra la serie.
  it('numeración que no sigue las fechas: escribe el libro con un aviso que nombra la serie', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-28', numero: 19, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-30', numero: 21, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 23, puntoVenta: 4, tipo: 19 }),
    ]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.comprobantes.cantidad).toBe(2);
    expect(book.avisos.filter((aviso) => /no sigue a las fechas/.test(aviso) && /pv 4\b/.test(aviso))).toEqual([
      expect.stringContaining('facturas de exportación E'),
    ]);
    expect(seen(await libroIva('--periodo', '11/2026', '--reemplazar'))).toMatch(/no sigue a las fechas/);
  });

  it('numeración desordenada con un número que de verdad falta: ese sigue siendo un hueco', async () => {
    // fe 21 es de octubre, pero la 23 no está en ningún lado.
    await seed([
      exportVoucher({ fecha: '2026-10-28', numero: 19, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-30', numero: 21, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-09', numero: 24, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 25, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.huecos).toEqual([expect.objectContaining({ desde: 23, hasta: 23, puntoVenta: 4, tipo: 19 })]);
    expect(detalles.bordes).toEqual([]);
  });
});

describe('arcli libro-iva: sin el detalle o que no se puede escribir', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('sin el detalle completo: el consultar --arca que lo completa', async () => {
    await seed([
      voucher({ fecha: '2026-11-02', numero: 101, tipo: 1 }),
      voucher({ detalleCompleto: false, fecha: '2026-11-03', numero: 102, tipo: 1 }),
      voucher({ fecha: '2026-11-04', numero: 103, tipo: 1 }),
      ...neighbors(FA_101_A_103),
    ]);

    const detalles = await incomplete();

    expect(detalles.sinDetalle).toEqual([
      expect.objectContaining({
        comando: expect.stringMatching(/^arcli consultar fa 102 --pv 3 --arca\b/),
        numero: 102,
        puntoVenta: 3,
        tipo: 1,
      }),
    ]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('un documento del receptor fuera de 80/86/96/99 queda afuera con su motivo, y no escribe (decisión del 8/12)', async () => {
    await seed([
      // CDI (87): todavía no se probó en el Portal.
      voucher({
        fecha: '2026-11-03',
        numero: 201,
        receptorNombre: 'Persona Ficticia',
        receptorNumeroDocumento: '20111111112',
        receptorTipoDocumento: 87,
        tipo: 6,
      }),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.noRepresentables).toEqual([
      expect.objectContaining({ motivo: 'documento-fuera-de-tabla', numero: 201, puntoVenta: 3, tipo: 6 }),
    ]);
  });

  // Tests primero (Libro IVA, PR 3). La aserción del comando se corrigió con el ok del PM (9/12): `clientes agregar`
  // no tiene argumentos, el documento va con `--cuit` (`--cuil` o `--dni` en el test de abajo).
  it('sin el nombre del receptor ni el cliente en clientes.db: no se puede escribir, y sugiere arcli clientes agregar', async () => {
    const withoutName = without(
      voucher({
        fecha: '2026-11-03',
        fuente: 'arca',
        numero: 101,
        receptorNumeroDocumento: CLIENT_CUIT,
        receptorTipoDocumento: 80,
        tipo: 1,
      }),
      'receptorNombre',
    );

    await seed([withoutName, ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 })]);

    const result = await libroIva('--periodo', '11/2026', '--json');
    const error = jsonError<VatBookIncompleteDetails>(result);

    expect(error.codigo).toBe('VAT_BOOK_INCOMPLETE');
    expect(error.detalles.noRepresentables).toEqual([
      expect.objectContaining({ motivo: 'sin-nombre', numero: 101, puntoVenta: 3, tipo: 1 }),
    ]);
    expect(result.stderr).toContain(`arcli clientes agregar --cuit ${CLIENT_CUIT}`);
    expect(writtenEntries()).toEqual([]);
  });

  it.each([
    [86, '20111111112', 'arcli clientes agregar --cuil 20111111112'],
    [96, '12345678', 'arcli clientes agregar --dni 12345678'],
  ])(
    'sin el nombre del receptor (documento %i): el comando de clientes agregar que se puede pegar, en el texto y en detalles',
    async (receptorTipoDocumento, receptorNumeroDocumento, command) => {
      const withoutName = without(
        voucher({ fecha: '2026-11-03', fuente: 'arca', numero: 101, receptorNumeroDocumento, receptorTipoDocumento }),
        'receptorNombre',
      );

      await seed([withoutName, ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 })]);

      const detalles = await incomplete();

      expect(detalles.noRepresentables).toEqual([
        { comando: command, motivo: 'sin-nombre', numero: 101, puntoVenta: 3, tipo: 1 },
      ]);
      expect(seen(await libroIva('--periodo', '11/2026'))).toContain(command);
    },
  );

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('sin el nombre del receptor pero con el cliente en clientes.db: lo toma de ahí y escribe', async () => {
    const withoutName = without(
      voucher({
        fecha: '2026-11-03',
        fuente: 'arca',
        numero: 101,
        receptorNumeroDocumento: CLIENT_CUIT,
        receptorTipoDocumento: 80,
        tipo: 1,
      }),
      'receptorNombre',
    );

    await seed([withoutName, ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 })]);
    await seedClient(companyClient());

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

    const [line] = linesOf(writtenFile(CBTE_FILE));

    // Campo 8 (posiciones 79 a 108): la razón social del cliente, en Latin-1.
    expect(line?.slice(78, 108)).toBe('Distribuidora Ñandú SRL'.padEnd(30));
  });
});

describe('arcli libro-iva: lo que se revisó y lo que no se ve (decisión del 8/12)', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('con un tipo y punto de venta solo, genera igual y avisa que lo de otros tipos o puntos de venta hay que traerlo antes', async () => {
    await seed([...facturasA(101, 102, 103), ...neighbors(FA_101_A_103)]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.revisado).toEqual([{ puntoVenta: 3, tipo: 1 }]);
    expect(
      book.avisos.some((aviso) => /otro tipo o punto de venta/i.test(aviso) && aviso.includes('arcli ultimos')),
    ).toBe(true);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('el error también dice qué se revisó, y el texto avisa lo que no se ve', async () => {
    await seed([
      ...facturasA(101, 102, 103),
      ...neighbors(FA_101_A_103),
      voucher({ fecha: '2026-10-20', numero: 50, tipo: 6 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.revisado).toEqual(
      expect.arrayContaining([
        { puntoVenta: 3, tipo: 1 },
        { puntoVenta: 3, tipo: 6 },
      ]),
    );
    expect(detalles.revisado).toHaveLength(2);

    const text = seen(await libroIva('--periodo', '11/2026'));

    expect(text).toMatch(/otro tipo o punto de venta/i);
  });
});

describe('arcli libro-iva: los reemplazados (SQLite)', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('un número que ARCA reusó (homologación reiniciada): entra solo el vigente', async () => {
    await seed([
      voucher({ cae: '86000000000101', fecha: '2026-11-02', numero: 101, receptorNombre: 'Viejo SA', tipo: 1 }),
      voucher({ cae: '86000000000102', fecha: '2026-11-04', numero: 101, receptorNombre: 'Nuevo SA', tipo: 1 }),
      ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 }),
    ]);

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

    const lines = linesOf(writtenFile(CBTE_FILE));

    expect(lines).toHaveLength(1);
    expect(lines[0]?.slice(78, 108).trimEnd()).toBe('Nuevo SA');
  });
});

describe('arcli libro-iva: todo junto', () => {
  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('dice todos los problemas de una vez, agrupados, no el primero', async () => {
    await seed([
      // fa 101 y 103 (falta la 102), sin el anterior; fb 201 sin el detalle; nca 15 con un CDI.
      ...facturasA(101, 103),
      ...neighbors(FA_101_A_103, 'anterior'),
      voucher({ detalleCompleto: false, fecha: '2026-11-05', numero: 201, tipo: 6 }),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 }),
      voucher({ fecha: '2026-11-06', numero: 15, receptorTipoDocumento: 87, tipo: 3 }),
      ...neighbors({ desde: 15, hasta: 15, puntoVenta: 3, tipo: 3 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.huecos).toEqual([expect.objectContaining({ desde: 102, hasta: 102, tipo: 1 })]);
    expect(detalles.bordes).toEqual([expect.objectContaining({ lado: 'inicio', tipo: 1 })]);
    expect(detalles.sinDetalle).toEqual([expect.objectContaining({ numero: 201, tipo: 6 })]);
    expect(detalles.noRepresentables).toEqual([
      expect.objectContaining({ motivo: 'documento-fuera-de-tabla', numero: 15, tipo: 3 }),
    ]);
  });

  // Tests primero (Libro IVA, PR 3): pasa a it() al implementarlo.
  it('a 40 columnas, sin color y en ASCII: la lista entra y sin caracteres de dibujo', async () => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103, 'siguiente')]);

    const result = await run(['libro-iva', '--carpeta', outFolder(), '--periodo', '11/2026'], { columns: 40 });
    const lines = `${result.stdout}\n${result.stderr}`.split('\n');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('arcli consultar fa 102 --pv 3');
    expect(lines.filter((line) => line.length > 40)).toEqual([]);
    expect(`${result.stdout}${result.stderr}`).not.toMatch(/[─-╿•✓-✖⚠]/);
    expect(`${result.stdout}${result.stderr}`).not.toContain('\u001B');
  });
});
