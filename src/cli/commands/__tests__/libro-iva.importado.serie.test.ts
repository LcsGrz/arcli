import { describe, expect, it, vi } from 'vitest';

import { type CsvVoucher, invoiceA } from '../../../testing/issued-csv';

import {
  expectNoticeInText,
  exportVoucher,
  facturasA,
  importIssued,
  incompleteNovember,
  neighbors,
  november,
  seed,
  seedLastNumber,
  useVatBookCommand,
  voucher,
} from './libro-iva.fixture';

/**
 * Una serie hecha en la web y traída de un archivo: ARCA no confirma su último número por web service, así que el Libro
 * IVA sale con un aviso. Con un comprobante que no vino de un archivo, con un número faltante o sin el anterior al
 * primero, frena como siempre.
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

const cae = (numero: number) => String(86_400_000_000_000 + numero);

/** Una A del pv 3 en el archivo, con importes que cierran. */
const inFile = (numero: number, fecha: string): CsvVoucher => invoiceA({ cae: cae(numero), fecha, numero });

/** La 100, de octubre, y la 101 y la 102, de noviembre: la serie entera, sin nada que confirme que la 102 es la última. */
const SERIES = [inFile(100, '2026-10-20'), inFile(101, '2026-11-03'), inFile(102, '2026-11-20')];

/** Una E del pv 4 en el archivo. */
const exportInFile = (numero: number, fecha: string): CsvVoucher => ({
  cae: cae(numero),
  fecha,
  numero,
  puntoVenta: 4,
  tipo: 19,
  total: 100_000,
});

const AFTER_WINDOW = '2026-12-15T12:00:00.000Z';

/** El aviso de una serie sin confirmar: uno solo, con la serie, hasta qué número y contra qué compararlo. */
function unconfirmedNotice(notices: readonly string[], series: RegExp, puntoVenta: number, last: number) {
  const found = notices.filter((notice) => new RegExp(`\\b0*${last}\\b`).test(notice));

  expect(found, notices.join('\n')).toHaveLength(1);
  expect(found[0]).toMatch(series);
  expect(found[0]).toMatch(new RegExp(`\\b0*${puntoVenta}\\b`));
  expect(found[0]).toContain('Mis Comprobantes');

  return found[0];
}

describe('toda importada, con el último número sin confirmar: sale con un aviso', () => {
  it.each([
    ['ARCA nunca lo informó', undefined],
    ['ARCA informó 0', 0],
  ])('%s: en el texto y en el --json', async (_name, last) => {
    await importIssued(SERIES);

    if (last !== undefined) {
      await seedLastNumber({ numero: last, puntoVenta: 3, tipo: 1 }, AFTER_WINDOW);
    }

    const { archivos, comprobantes, notices } = await november();

    expect(comprobantes.cantidad).toBe(2);
    expect(archivos).toHaveLength(2);
    await expectNoticeInText(unconfirmedNotice(notices, /facturas? A/i, 3, 102));
  });

  it('con el último del mes en dólares, que no se importa: el aviso dice que puede no estar en el libro', async () => {
    await importIssued(
      [...SERIES, { ...inFile(103, '2026-11-25'), cotizacion: '1000', moneda: 'USD' }],
      [{ motivo: 'moneda-extranjera' }],
    );

    const { comprobantes, notices } = await november();
    const notice = unconfirmedNotice(notices, /facturas A/, 3, 102);

    expect(comprobantes.cantidad).toBe(2);
    expect(notice).toContain('los que no se importaron, como los que están en moneda extranjera, no están en el libro');
    await expectNoticeInText(notice);
  });

  it('sin comprobantes en el mes: el libro de las otras series sale', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ desde: 101, hasta: 102, puntoVenta: 3, tipo: 1 })]);
    // Sin neto ni IVA, como viene una B: es de octubre, así que su detalle no hace falta.
    await importIssued([{ cae: cae(50), fecha: '2026-10-20', numero: 50, puntoVenta: 8, tipo: 6, total: 100_000 }]);

    const { comprobantes, notices } = await november();

    expect(comprobantes.porTipo).toMatchObject([{ cantidad: 2, puntoVenta: 3, tipo: 1 }]);
    await expectNoticeInText(unconfirmedNotice(notices, /facturas? B/i, 8, 50));
  });

  it('sin ningún comprobante en el mes: no hay archivos, y el aviso está', async () => {
    await importIssued([inFile(100, '2026-10-20')]);

    const { archivos, notices } = await november();

    expect(archivos).toEqual([]);
    await expectNoticeInText(unconfirmedNotice(notices, /facturas? A/i, 3, 100));
  });

  describe('la E', () => {
    it('con uno del mes que ARCA completó', async () => {
      await importIssued([exportInFile(30, '2026-10-10'), exportInFile(31, '2026-11-10')]);
      await seed([
        exportVoucher({
          cae: cae(31),
          fecha: '2026-11-10',
          fuente: 'arca',
          numero: 31,
          puntoVenta: 4,
          tipo: 19,
          totalCentavos: 100_000,
        }),
      ]);

      const { comprobantes, notices } = await november();

      expect(comprobantes.cantidad).toBe(1);
      unconfirmedNotice(notices, /exportación E/i, 4, 31);
    });

    it('sin comprobantes en el mes', async () => {
      await importIssued([exportInFile(30, '2026-10-10')]);

      unconfirmedNotice((await november()).notices, /exportación E/i, 4, 30);
    });

    it('sin comprobantes en el mes y con uno anterior que falta, frena: ese se puede traer', async () => {
      // La 30 (29/10) está cerca del mes: una 29 enviada antes pudo quedar con fecha de noviembre.
      await importIssued([exportInFile(30, '2026-10-29')]);

      expect((await incompleteNovember()).bordes).toContainEqual(
        expect.objectContaining({ comando: 'arcli consultar fe 29 --pv 4', lado: 'mes' }),
      );
    });
  });

  it('con el siguiente guardado después del mes, está confirmado: sin ese aviso', async () => {
    await importIssued([...SERIES, inFile(103, '2026-12-02')]);

    const { comprobantes, notices } = await november();

    expect(comprobantes.cantidad).toBe(2);
    // Queda solo el de los importes que salieron del archivo.
    expect(notices).toEqual([expect.stringMatching(/archivo/i)]);
    expect(notices[0]).not.toMatch(/\b0*10[23]\b/);
  });
});

describe('frena', () => {
  const END = [expect.objectContaining({ comando: 'arcli ultimos fa --pv 3', lado: 'fin', puntoVenta: 3, tipo: 1 })];

  it.each([
    ['ARCA informó uno mayor', 105, AFTER_WINDOW],
    ['ARCA informó el mismo, pero cuando todavía se podía fechar en el mes', 102, '2026-12-05T12:00:00.000Z'],
  ])('toda importada, y %s', async (_name, numero, at) => {
    await importIssued(SERIES);
    await seedLastNumber({ numero, puntoVenta: 3, tipo: 1 }, at);

    const { bordes, error } = await incompleteNovember();

    expect(bordes).toEqual(END);
    // ARCA conoce la serie: preguntarle el último lo resuelve, y no falta importar nada.
    expect(error).toContain('`arcli ultimos fa --pv 3`, desde el 11/12/2026');
  });

  it.each([
    ['uno del mes', 'emitido', 101, '2026-11-03'],
    ['uno del mes', 'arca', 101, '2026-11-03'],
    ['el anterior al mes', 'emitido', 100, '2026-10-20'],
    ['el anterior al mes', 'arca', 100, '2026-10-20'],
  ])('sin confirmar el último, con %s de fuente "%s"', async (_name, fuente, numero, fecha) => {
    await seed([voucher({ fecha, fuente, numero, tipo: 1 })]);
    await importIssued(SERIES.filter((row) => row.numero !== numero));

    expect((await incompleteNovember()).bordes).toEqual(END);
  });

  it('toda importada, con un número que falta en el medio', async () => {
    await importIssued([...SERIES, inFile(104, '2026-11-25')]);

    expect((await incompleteNovember()).huecos).toMatchObject([
      { comando: 'arcli consultar fa 103 --pv 3', desde: 103, hasta: 103, puntoVenta: 3, tipo: 1 },
    ]);
  });

  describe('toda importada, y el texto manda a importar los días que faltan', () => {
    it.each<[string, readonly CsvVoucher[], 'fin' | 'mes', string]>([
      ['comprobantes solo después del mes', [inFile(140, '2026-12-20')], 'mes', 'fa --pv 3'],
      [
        'una E con otra más adelante',
        [exportInFile(30, '2026-10-10'), exportInFile(35, '2026-12-20')],
        'mes',
        'fe --pv 4',
      ],
    ])('%s', async (_name, rows, lado, series) => {
      await importIssued(rows);

      const { bordes, error } = await incompleteNovember();

      expect(bordes).toEqual([expect.objectContaining({ comando: `arcli ultimos ${series}`, lado })]);
      expect(error).toMatch(/^1\. .*los días que faltan: `arcli comprobantes importar <archivo>`/m);
      expect(error).not.toContain('arcli ultimos');
    });
  });

  it.each<[string, readonly CsvVoucher[], 'fin' | 'mes']>([
    ['uno guardado después, que no es el siguiente', [...SERIES, inFile(140, '2026-12-20')], 'fin'],
    [
      'el mes vacío, con uno antes y otro después que no es el siguiente',
      [inFile(102, '2026-10-20'), inFile(140, '2026-12-20')],
      'mes',
    ],
  ])('toda importada, %s: manda a importar los números que faltan', async (_name, rows, lado) => {
    await importIssued(rows);

    const { bordes, error } = await incompleteNovember();

    expect(bordes).toEqual([{ comando: 'arcli ultimos fa --pv 3', lado, puntoVenta: 3, tipo: 1 }]);
    expect(error).toMatch(
      /^1\. .*no sé si hubo después de lo guardado\. `arcli comprobantes importar emitidos\.csv`\. .*un archivo que incluya del 103 al 139$/m,
    );
    expect(error).not.toContain('arcli ultimos');
  });

  it('toda importada, sin el anterior al primero', async () => {
    await importIssued(SERIES.slice(1));

    expect((await incompleteNovember()).bordes).toContainEqual(
      expect.objectContaining({ comando: 'arcli consultar fa 100 --pv 3', lado: 'inicio', puntoVenta: 3, tipo: 1 }),
    );
  });

  it('toda importada, sin el anterior al primero: dice que se importe un archivo con los días de antes', async () => {
    await importIssued(SERIES.slice(1));

    const { error } = await incompleteNovember();
    // Solo la línea de ese borde: el aviso final también habla de importar.
    const edge = error.split('\n').find((line) => /^\d+\. facturas A del pv 3: .*antes/.test(line));

    expect(edge).toMatch(/import/i);
  });
});

it('para lo hecho en Comprobantes en línea, el libro manda a importar el archivo de ARCA', async () => {
  await seed([...facturasA(101), ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 })]);

  expect((await november()).avisos.at(-1)).toMatch(/Comprobantes en línea.*`arcli comprobantes importar <archivo>`/);
});
