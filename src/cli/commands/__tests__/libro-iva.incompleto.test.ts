import { describe, expect, it, vi } from 'vitest';

import { quoteShellArgument } from '../../../lib/shell/shell-argument';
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
 * Tests de `arcli libro-iva` (Libro IVA Digital de ventas) cuando el mes no está entero: no escribe nada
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

/**
 * La carpeta del test como va en el comando sugerido, en la shell de esta plataforma: en Windows (PowerShell), una ruta
 * con `\\` va entre comillas simples; en macOS y Linux, una de `/tmp/…` va tal cual.
 */
const pastedFolder = () => quoteShellArgument(outFolder(), process.platform);

/** El error de un mes incompleto, con stdout vacío y nada escrito en la carpeta. */
async function incomplete(...args: string[]) {
  const error = jsonError<VatBookIncompleteDetails>(await libroIva('--periodo', '11/2026', '--json', ...args));

  expect(error.codigo).toBe('VAT_BOOK_INCOMPLETE');
  expect(writtenEntries()).toEqual([]);

  return error.detalles;
}

describe('arcli libro-iva: huecos', () => {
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

  it('la sugerencia vuelve a correr el mismo libro: el mes, la carpeta y el entorno si no es el de la config', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)], 'testing');

    const error = jsonError(await libroIva('--periodo', '11/2026', '--testing', '--json'));

    expect(error.sugerencia).toContain(`arcli libro-iva --periodo 11/2026 --carpeta ${pastedFolder()} --testing`);
  });

  it('la sugerencia conserva --reemplazar y lleva la carpeta como ruta absoluta', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)]);
    const previous = process.cwd();

    process.chdir(outFolder());

    try {
      const error = jsonError(
        await run(['libro-iva', '--carpeta', '.', '--periodo', '11/2026', '--reemplazar', '--json']),
      );

      expect(error.sugerencia).toContain(`arcli libro-iva --periodo 11/2026 --carpeta ${pastedFolder()} --reemplazar`);
    } finally {
      process.chdir(previous);
    }
  });

  it('en texto: exit 1, el comando a la vista y ningún archivo', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)]);

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('arcli consultar fa 102 --pv 3');
    expect(writtenEntries()).toEqual([]);
  });

  it('el comando sugerido va al entorno del libro: con --testing y la config en producción, lleva --testing', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)], 'testing');

    const detalles = await incomplete('--testing');

    expect(detalles.huecos[0]?.comando).toMatch(/^arcli consultar fa 102 --pv 3\b.*--testing/);
  });
});

describe('arcli libro-iva: varios seguidos que ningún comando trae juntos', () => {
  const IMPORT = 'arcli comprobantes importar emitidos.csv';
  const LONG = { desde: 101, hasta: 143, puntoVenta: 3, tipo: 1 } as const;
  const october = () => voucher({ fecha: '2026-10-20', numero: 59, tipo: 1 });
  const december = () => voucher({ fecha: '2026-12-05', numero: 150, tipo: 1 });

  it('un hueco en el medio: importar, de qué número a qué número', async () => {
    await seed([...facturasA(101, 143), ...neighbors(LONG)]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([]);
    expect(detalles.huecos).toEqual([{ comando: IMPORT, desde: 102, hasta: 142, puntoVenta: 3, tipo: 1 }]);
    expect(seen(await libroIva('--periodo', '11/2026'))).toContain(
      `facturas A 102 a 142 del pv 3: \`${IMPORT}\`. Bajá de Mis Comprobantes un archivo que incluya del 102 al 142`,
    );
  });

  it.each([
    [
      'antes del primero',
      'inicio',
      () => [october(), ...facturasA(101, 102, 103), ...neighbors(FA_101_A_103, 'anterior')],
      '60 al 100',
      'arcli consultar fa 100 --pv 3',
    ],
    [
      'después del último',
      'fin',
      () => [...facturasA(101, 102, 103), december(), ...neighbors(FA_101_A_103, 'siguiente')],
      '104 al 149',
      'arcli ultimos fa --pv 3',
    ],
    ['con el mes vacío', 'mes', () => [october(), december()], '60 al 149', 'arcli ultimos fa --pv 3'],
  ] as const)(
    '%s, con uno guardado del otro lado: el texto manda a importar y dice cuáles',
    async (_name, lado, records, span, comando) => {
      await seed(records());

      expect((await incomplete()).bordes).toEqual([{ comando, lado, puntoVenta: 3, tipo: 1 }]);

      const text = seen(await libroIva('--periodo', '11/2026'));

      expect(text).toContain(`\`${IMPORT}\`. Bajá de Mis Comprobantes un archivo que incluya del ${span}`);
      expect(text).toContain(lado === 'inicio' ? 'antes de lo guardado' : 'después de lo guardado');
    },
  );

  it('en testing, los comandos de siempre: no hay archivo', async () => {
    await seed([october(), ...facturasA(101, 143), ...neighbors(LONG, 'anterior')], 'testing');

    const detalles = await incomplete('--testing');

    expect(detalles.huecos.map(({ comando }) => comando)).toEqual(['arcli consultar fa <número> --pv 3 --testing']);
    expect(detalles.bordes.map(({ comando }) => comando)).toEqual(['arcli consultar fa 100 --pv 3 --testing']);
  });

  it('en la E, de a uno: el archivo no trae las que están en moneda extranjera', async () => {
    await seed([
      ...[5, 47].map((numero) => exportVoucher({ fecha: '2026-11-10', numero, puntoVenta: 4, tipo: 19 })),
      ...neighbors({ desde: 5, hasta: 47, puntoVenta: 4, tipo: 19 }),
    ]);

    expect((await incomplete()).huecos.map(({ comando }) => comando)).toEqual(['arcli consultar fe <número> --pv 4']);
  });
});

describe('arcli libro-iva: los bordes del mes', () => {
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

  it('falta el siguiente al último y no hay últimos números: arcli ultimos, y desde cuándo sirve (después del 10/12)', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: expect.stringMatching(/^arcli ultimos fa --pv 3\b/), lado: 'fin' }),
    ]);
    expect(detalles.ultimosDespuesDel).toBe('2026-12-10');
  });

  it('en texto, el borde sin confirmar dice desde qué día sirve correr arcli ultimos', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('arcli ultimos fa --pv 3');
    expect(seen(result)).toMatch(/1[01]\/12(\/2026)?/);
  });

  it('ARCA dijo el último (arcli ultimos) pasada la ventana de fechas: el fin está confirmado y escribe', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);
    await seedLastNumber({ numero: 102, puntoVenta: 3, tipo: 1 }, '2026-12-11T15:00:00.000Z');

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.comprobantes.cantidad).toBe(2);
    expect(linesOf(writtenFile(CBTE_FILE))).toHaveLength(2);
  });

  it('consultadoEl es UTC: a las 02:00Z del 11/12 en la Argentina es todavía 10/12, dentro de la ventana, y no alcanza', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...FA_101_A_103, hasta: 102 }, 'siguiente')]);
    await seedLastNumber({ numero: 102, puntoVenta: 3, tipo: 1 }, '2026-12-11T02:00:00.000Z');

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([expect.objectContaining({ lado: 'fin', puntoVenta: 3, tipo: 1 })]);
  });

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

    // No es un hueco. Los bordes sí faltan: la 19 (28/10) y la 23 (2/12) están a menos de lo que WSFEX deja cruzar.
    const detalles = jsonError<VatBookIncompleteDetails>(result).detalles;

    expect(detalles.huecos).toEqual([]);
    expect(detalles.bordes.map(({ lado }) => lado)).toEqual(['inicio', 'fin']);
    expect(detalles.revisado).toEqual([{ puntoVenta: 4, tipo: 19 }]);
  });

  // La numeración desordenada de la E no es un hueco ni frena el libro: sale con un aviso que nombra la serie.
  it('numeración que no sigue las fechas: escribe el libro con un aviso que nombra la serie', async () => {
    // Los vecinos, lejos del mes: la 19 del 15/10 y la 23 del 12/12 confirman los bordes.
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 19, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-30', numero: 21, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-12', numero: 23, puntoVenta: 4, tipo: 19 }),
    ]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.comprobantes.cantidad).toBe(2);
    expect(book.avisos.filter((aviso) => /no sigue a las fechas/.test(aviso) && /pv 4\b/.test(aviso))).toEqual([
      expect.stringContaining('facturas de exportación E'),
    ]);
    expect(seen(await libroIva('--periodo', '11/2026', '--reemplazar'))).toMatch(/no sigue a las fechas/);
  });

  it('la E: el siguiente con fecha cerca del fin del mes no confirma el fin (WSFEX deja fechar antes que el anterior)', async () => {
    // fe 31 (28/11) y fe 32 (2/12) guardadas; una fe 33 enviada después de la 32 pudo quedar con fecha del 30/11.
    await seed([
      exportVoucher({ fecha: '2026-10-10', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: 'arcli ultimos fe --pv 4', lado: 'fin', puntoVenta: 4, tipo: 19 }),
    ]);
  });

  it('la E: el anterior con fecha cerca del comienzo del mes no confirma el inicio', async () => {
    // fe 30 (29/10) y fe 31 (3/11); una fe 29 enviada antes de la 30 pudo quedar con fecha del 1/11.
    await seed([
      exportVoucher({ fecha: '2026-10-29', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: 'arcli consultar fe 29 --pv 4', lado: 'inicio', puntoVenta: 4, tipo: 19 }),
    ]);
  });

  it('la E: el inicio camina los anteriores guardados hasta uno lejos del mes', async () => {
    // La 30 (29/10) está cerca del mes, pero la 29 (15/10) ya está guardada y lejos: no hay nada que pedir.
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 29, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-29', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);

    expect(json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json')).comprobantes.cantidad).toBe(1);
  });

  it('la E: si en la cadena de anteriores falta uno, pide ese', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-01', numero: 27, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-25', numero: 29, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-29', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: 'arcli consultar fe 28 --pv 4', lado: 'inicio', puntoVenta: 4, tipo: 19 }),
    ]);
  });

  it('la E: el fin camina los siguientes guardados hasta uno lejos del mes', async () => {
    // La 32 (2/12) está cerca, pero la 33 (15/12) ya está guardada: el fin está confirmado.
    await seed([
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 33, puntoVenta: 4, tipo: 19 }),
    ]);
    await seedLastNumber({ numero: 33, puntoVenta: 4, tipo: 19 }, '2026-12-15T15:00:00.000Z');

    const detalles = await incomplete();

    // Falta el inicio (no hay anteriores guardados), no el fin.
    expect(detalles.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
  });

  it('la E: ARCA dijo un último mayor que el del mes, y del medio están todos guardados: el fin está confirmado', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-10', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);
    await seedLastNumber({ numero: 32, puntoVenta: 4, tipo: 19 }, '2026-12-15T15:00:00.000Z');

    expect(json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json')).comprobantes.cantidad).toBe(1);
  });

  it('la E: ARCA dijo un último más allá de lo guardado: pide traer los que faltan', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-10', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);
    await seedLastNumber({ numero: 35, puntoVenta: 4, tipo: 19 }, '2026-12-15T15:00:00.000Z');

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({
        comando: 'arcli ultimos fe --pv 4 --cantidad 4',
        lado: 'fin',
        puntoVenta: 4,
        tipo: 19,
      }),
    ]);
  });

  it('la E sin comprobantes en el mes: también mira el inicio, y un número que falta lo pide', async () => {
    // La 30 (29/10) está cerca del mes y falta la 29: pudo ser de noviembre aunque esté entre la 28 (15/10) y la 30.
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 28, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-29', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 31, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: 'arcli consultar fe 29 --pv 4', lado: 'mes', puntoVenta: 4, tipo: 19 }),
    ]);
  });

  it('la E: ARCA dijo un último menor que lo guardado (homologación reiniciada): pide arcli ultimos', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-10', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);
    await seedLastNumber({ numero: 5, puntoVenta: 4, tipo: 19 }, '2026-12-15T15:00:00.000Z');

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual([
      expect.objectContaining({ comando: 'arcli ultimos fe --pv 4', lado: 'fin', puntoVenta: 4, tipo: 19 }),
    ]);
  });

  it('la E: un último de ARCA consultado dentro de la ventana no corta la búsqueda de los siguientes guardados', async () => {
    // ARCA dijo la 32 el 1/12 (todavía se podía fechar en noviembre); la 33 (15/12) está guardada y cierra el fin.
    await seed([
      exportVoucher({ fecha: '2026-10-10', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-28', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-02', numero: 32, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 33, puntoVenta: 4, tipo: 19 }),
    ]);
    await seedLastNumber({ numero: 32, puntoVenta: 4, tipo: 19 }, '2026-12-01T15:00:00.000Z');

    expect(json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json')).comprobantes.cantidad).toBe(1);
  });

  it('la E: un número viejo de antes del reinicio de la homologación no cierra el inicio', async () => {
    // La 1 y la 2 son de marzo de 2025; la 500 (1/10) muestra que la numeración volvió a empezar.
    await seed([
      exportVoucher({ fecha: '2025-03-10', numero: 1, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2025-03-12', numero: 2, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-01', numero: 500, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-20', numero: 3, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-22', numero: 4, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.bordes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ comando: 'arcli consultar fe 2 --pv 4', lado: 'inicio', puntoVenta: 4, tipo: 19 }),
      ]),
    );
  });

  it('en texto, "desde el …" va solo con arcli ultimos, no con un consultar', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 28, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-29', numero: 30, puntoVenta: 4, tipo: 19 }),
    ]);

    const text = seen(await libroIva('--periodo', '11/2026'));

    expect(text).toContain('arcli consultar fe 29 --pv 4');
    expect(text).not.toMatch(/arcli consultar fe 29 --pv 4`, desde el/);
    expect(text.match(/no hay ninguno guardado del mes/g)).toHaveLength(1);
  });

  it('la E sin comprobantes en el mes, con la cadena entera lejos del mes: sin movimiento', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 28, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-15', numero: 29, puntoVenta: 4, tipo: 19 }),
    ]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.archivos).toEqual([]);
    expect(book.avisos.some((aviso) => /sin movimiento/i.test(aviso))).toBe(true);
  });

  it('la E: con los vecinos lejos del mes, los bordes están confirmados', async () => {
    await seed([
      exportVoucher({ fecha: '2026-10-20', numero: 30, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-11', numero: 32, puntoVenta: 4, tipo: 19 }),
    ]);

    expect(json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json')).comprobantes.cantidad).toBe(1);
  });

  it('numeración desordenada con un número que de verdad falta: ese sigue siendo un hueco', async () => {
    // fe 21 es de octubre, pero la 23 no está en ningún lado.
    await seed([
      exportVoucher({ fecha: '2026-10-15', numero: 19, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-10-30', numero: 21, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-11-09', numero: 24, puntoVenta: 4, tipo: 19 }),
      exportVoucher({ fecha: '2026-12-12', numero: 25, puntoVenta: 4, tipo: 19 }),
    ]);

    const detalles = await incomplete();

    expect(detalles.huecos).toEqual([expect.objectContaining({ desde: 23, hasta: 23, puntoVenta: 4, tipo: 19 })]);
    expect(detalles.bordes).toEqual([]);
  });
});

/** Una B a un pasaporte, y sus vecinos: con ellos, el mes está entero. */
const toPassport = (overrides: Parameters<typeof voucher>[0] = {}) =>
  voucher({
    fecha: '2026-11-03',
    numero: 201,
    receptorNumeroDocumento: '123456',
    receptorTipoDocumento: 94,
    tipo: 6,
    ...overrides,
  });
const aroundPassport = () => neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 });

describe('arcli libro-iva: sin el detalle o que no se puede escribir', () => {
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

  it('un documento del receptor fuera de 80/86/94/96/99 queda afuera con su motivo, y no escribe', async () => {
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

  // Tablas del Sistema del Libro IVA Digital, "2. Tipo de Documento": 94, PASAPORTE.
  it('una B a un pasaporte sale con 94 y su número, y el libro se arma', async () => {
    await seed([toPassport({ receptorNombre: 'Persona Ficticia' }), ...aroundPassport()]);

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

    const lines = linesOf(writtenFile(CBTE_FILE));

    expect(lines).toHaveLength(1);
    // Campos 6 a 8 (posiciones 57 a 108): tipo, número y nombre.
    expect(lines[0]?.slice(56, 108)).toBe(`94${'123456'.padStart(20, '0')}${'Persona Ficticia'.padEnd(30)}`);
  });

  it('un pasaporte sin nombre no toma el del cliente con un DNI igual, ni sugiere tocar ese cliente', async () => {
    await seed([without(toPassport(), 'receptorNombre'), ...aroundPassport()]);
    await seedClient({ ...companyClient(), numeroDocumento: '123456', tipoDocumento: 96 });

    expect((await incomplete()).noRepresentables).toEqual([
      { motivo: 'sin-nombre', numero: 201, puntoVenta: 3, tipo: 6 },
    ]);
  });

  // `clientes agregar` no tiene argumentos: el documento va con `--cuit` (`--cuil` o `--dni` en el test de abajo).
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
    expect(result.stderr).toContain(`arcli clientes agregar --cuit ${CLIENT_CUIT} --nombre \\"<nombre>\\"`);
    expect(writtenEntries()).toEqual([]);
  });

  it.each([
    [86, '20111111112', 'arcli clientes agregar --cuil 20111111112 --nombre "<nombre>"'],
    [96, '12345678', 'arcli clientes agregar --dni 12345678 --nombre "<nombre>"'],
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

  it('sin el nombre del receptor y con el cliente guardado sin nombre: sugiere clientes editar', async () => {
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
    await seedClient(without(companyClient(), 'nombre'));

    const detalles = await incomplete();

    expect(detalles.noRepresentables).toEqual([
      {
        comando: `arcli clientes editar ${CLIENT_CUIT} --nombre "<nombre>"`,
        motivo: 'sin-nombre',
        numero: 101,
        puntoVenta: 3,
        tipo: 1,
      },
    ]);
  });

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

describe('arcli libro-iva: el nombre del receptor y el comando que lo arregla', () => {
  /** La A 101 del pv 3 al CUIT del cliente de prueba. */
  const toClient = (overrides: Parameters<typeof voucher>[0] = {}) =>
    voucher({
      fecha: '2026-11-03',
      fuente: 'arca',
      numero: 101,
      receptorNumeroDocumento: CLIENT_CUIT,
      receptorTipoDocumento: 80,
      tipo: 1,
      ...overrides,
    });
  /** Sus vecinos: con ellos, el mes está entero. */
  const around = () => neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 });

  it('el nombre guardado en el comprobante manda sobre el del cliente en clientes.db', async () => {
    await seed([toClient({ receptorNombre: 'ACME S.A.' }), ...around()]);
    await seedClient(companyClient());

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);
    expect(linesOf(writtenFile(CBTE_FILE))[0]?.slice(78, 108)).toBe('ACME S.A.'.padEnd(30));
  });

  it('el mes entero con uno sin nombre: en detalles, solo ese, sin huecos, bordes ni nada más', async () => {
    await seed([without(toClient(), 'receptorNombre'), ...around()]);

    const detalles = await incomplete();

    expect(detalles).toMatchObject({ bordes: [], huecos: [], sinDetalle: [], sinRevisar: [] });
    expect(detalles.noRepresentables).toHaveLength(1);
  });

  it('una A y una B con el mismo número, la B sin nombre: el comando usa el documento de la B', async () => {
    const facturaB = without(
      voucher({
        fecha: '2026-11-04',
        numero: 101,
        receptorNumeroDocumento: '12345678',
        receptorTipoDocumento: 96,
        tipo: 6,
      }),
      'receptorNombre',
    );

    await seed([toClient(), ...around(), facturaB, ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 6 })]);

    expect((await incomplete()).noRepresentables).toEqual([
      {
        comando: 'arcli clientes agregar --dni 12345678 --nombre "<nombre>"',
        motivo: 'sin-nombre',
        numero: 101,
        puntoVenta: 3,
        tipo: 6,
      },
    ]);
  });

  it('con tributos y sin nombre, con el cliente guardado sin nombre: no sugiere un comando de clientes', async () => {
    const withTaxes = toClient({
      totalCentavos: 1_245_000,
      tributos: [{ importeCentavos: 35_000, tributoId: 2 }],
      tributosCentavos: 35_000,
    });

    await seed([without(withTaxes, 'receptorNombre'), ...around()]);
    await seedClient(without(companyClient(), 'nombre'));

    expect((await incomplete()).noRepresentables).toEqual([
      { motivo: 'con-tributos', numero: 101, puntoVenta: 3, tipo: 1 },
    ]);
  });
});

describe('arcli libro-iva: lo que se revisó y lo que no se ve', () => {
  it('con un tipo y punto de venta solo, genera igual y avisa que lo de otros tipos o puntos de venta hay que traerlo antes', async () => {
    await seed([...facturasA(101, 102, 103), ...neighbors(FA_101_A_103)]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.revisado).toEqual([{ puntoVenta: 3, tipo: 1 }]);
    expect(
      book.avisos.some(
        (aviso) => /otro tipo o punto de venta/i.test(aviso) && aviso.includes('arcli comprobantes importar'),
      ),
    ).toBe(true);
  });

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
