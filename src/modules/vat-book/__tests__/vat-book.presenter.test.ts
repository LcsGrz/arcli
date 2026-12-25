import { describe, expect, it } from 'vitest';

import type { VatBookIncompleteDetails, VatBookSummary } from '../vat-book';
import { leftoverNotices, noMovementNotice, vatBookIncompleteError, vatBookWarnings } from '../vat-book.presenter';

/** Lo que falta en noviembre: una factura A del punto de venta 3. */
const DETAILS: VatBookIncompleteDetails = {
  bordes: [],
  huecos: [{ comando: 'arcli consultar fa 102 --pv 3', desde: 102, hasta: 102, puntoVenta: 3, tipo: 1 }],
  noRepresentables: [],
  periodo: '2026-11',
  revisado: [{ puntoVenta: 3, tipo: 1 }],
  sinDetalle: [],
  sinRevisar: [],
};

describe('vatBookIncompleteError: el comando para volver a generar el libro', () => {
  it.each<[NodeJS.Platform, string, string]>([
    ['darwin', '/Users/ana/Libros IVA', "--carpeta '/Users/ana/Libros IVA'"],
    ['linux', '/home/ana/libros', '--carpeta /home/ana/libros'],
    // PowerShell: una ruta con `\` va entre comillas simples, que no expanden nada.
    ['win32', 'C:\\Users\\ana\\libros', "--carpeta 'C:\\Users\\ana\\libros'"],
  ])('en %s, la carpeta se puede pegar tal cual', (platform, carpeta, expected) => {
    const error = vatBookIncompleteError(DETAILS, {
      carpeta,
      commandEnvironment: 'testing',
      entorno: 'testing',
      platform,
      reemplazar: true,
    });

    expect(error.suggestion).toBe(
      `Corré esos comandos y volvé a \`arcli libro-iva --periodo 11/2026 ${expected} --reemplazar --testing\`.`,
    );
  });

  it('sin --carpeta ni --reemplazar, el comando lleva solo el mes', () => {
    expect(vatBookIncompleteError(DETAILS, { entorno: 'produccion', platform: 'win32' }).suggestion).toBe(
      'Corré esos comandos y volvé a `arcli libro-iva --periodo 11/2026`.',
    );
  });
});

/** Un mes con el libro escrito y sin avisos: cada test cambia lo suyo. */
const SUMMARY: VatBookSummary = {
  afuera: 0,
  cambiados: [],
  cantidad: 3,
  delArchivo: 0,
  desordenadas: [],
  periodo: '2026-11',
  porTipo: [],
  revisado: [{ puntoVenta: 3, tipo: 1 }],
  sinConfirmar: [],
  totales: { exento: 0, iva: 0, neto: 0, noGravado: 0, total: 0 },
};

describe('los avisos de los comprobantes C que no van en el libro', () => {
  it.each([
    [1, '1 comprobante C'],
    [2, '2 comprobantes C'],
  ])('con %i C y el libro escrito: "Quedaron afuera %s"', (afuera, texto) => {
    expect(vatBookWarnings({ ...SUMMARY, afuera })).toContainEqual(
      expect.stringContaining(`Quedaron afuera ${texto}:`),
    );
  });

  it.each([
    [1, '1 comprobante C'],
    [2, '2 comprobantes C'],
  ])('con %i C y nada en el libro, lo dice el aviso principal y no "Quedaron afuera"', (afuera, texto) => {
    expect(noMovementNotice({ afuera, periodo: '2026-11' })).toContain(`solo hay ${texto},`);
    expect(vatBookWarnings({ ...SUMMARY, afuera, cantidad: 0 })).toEqual([]);
  });
});

describe('el aviso de la numeración desordenada', () => {
  it('nombra el mes de cada fecha del par', () => {
    const [warning] = vatBookWarnings({
      ...SUMMARY,
      desordenadas: [
        {
          dentro: { fecha: '2026-11-01', numero: 20 },
          fuera: { fecha: '2026-10-30', numero: 21 },
          puntoVenta: 4,
          tipo: 19,
        },
      ],
    });

    expect(warning).toContain('la 21 tiene fecha de octubre y la 20 de noviembre');
  });
});

describe('los avisos de lo importado', () => {
  it.each([
    [1, 'Los importes de 1 comprobante son'],
    [2, 'Los importes de 2 comprobantes son'],
  ])('cuántos entraron con los importes del archivo: %i', (delArchivo, texto) => {
    expect(vatBookWarnings({ ...SUMMARY, delArchivo })).toEqual([expect.stringContaining(texto)]);
  });

  it('lo que falta de una serie importada se importa, con el entorno; lo de otra se consulta', () => {
    const bordes = [1, 6].map((tipo) => ({
      comando: `arcli consultar ${tipo === 1 ? 'fa' : 'fb'} 100 --pv 3 --produccion`,
      lado: 'inicio' as const,
      puntoVenta: 3,
      tipo,
    }));
    const { message } = vatBookIncompleteError(
      { ...DETAILS, bordes },
      { commandEnvironment: 'produccion', entorno: 'produccion', platform: 'linux' },
      ['arcli consultar fa 100 --pv 3 --produccion'],
    );

    expect(message).toMatch(/facturas A del pv 3: .*`arcli comprobantes importar <archivo> --produccion`/);
    expect(message).toMatch(/facturas B del pv 3: .*`arcli consultar fb 100 --pv 3 --produccion`/);
  });
});

describe('la copia del libro anterior que quedó', () => {
  it('se avisa con su ruta', () => {
    expect(leftoverNotices(['/tmp/libro-iva/LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt.anterior'])).toEqual([
      'Quedó una copia del libro anterior en /tmp/libro-iva/LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt.anterior: borrala cuando no la necesites.',
    ]);
  });
});

describe('vatBookIncompleteError: cómo se lee cada problema', () => {
  const edge = (lado: 'fin' | 'inicio' | 'mes', comando: string, tipo = 1) => ({
    comando,
    lado,
    puntoVenta: 3,
    tipo,
  });
  const message = (details: Partial<VatBookIncompleteDetails>) =>
    vatBookIncompleteError({ ...DETAILS, huecos: [], ...details }, { entorno: 'produccion', platform: 'linux' })
      .message;

  it.each([
    ['inicio', 'arcli consultar fa 100 --pv 3', 'no sé si hubo del mes antes de lo guardado'],
    ['mes', 'arcli consultar fa 100 --pv 3', 'no sé si hubo del mes antes de lo guardado'],
    ['fin', 'arcli ultimos fa --pv 3', 'no sé si hubo después de lo guardado'],
    ['mes', 'arcli ultimos fa --pv 3', 'no sé si hubo después de lo guardado'],
  ] as const)('un borde %s con `%s`: "%s"', (lado, comando, texto) => {
    expect(message({ bordes: [edge(lado, comando)] })).toContain(`${texto}. \`${comando}\``);
  });

  it('con bordes de inicio y de fin, el título es el de los bordes; solo con fin, el del fin de mes', () => {
    const inicio = edge('inicio', 'arcli consultar fa 100 --pv 3');
    const fin = edge('fin', 'arcli ultimos fa --pv 3');

    expect(message({ bordes: [inicio, fin] })).toContain('\nBordes del mes sin confirmar\n');
    expect(message({ bordes: [fin] })).toContain('\nFin de mes sin confirmar\n');
  });

  it('un hueco de varios números va como rango', () => {
    expect(
      message({
        huecos: [{ comando: 'arcli ultimos fa --pv 3 --cantidad 5', desde: 102, hasta: 104, puntoVenta: 3, tipo: 1 }],
      }),
    ).toContain('1. facturas A 102 a 104 del pv 3: `arcli ultimos fa --pv 3 --cantidad 5`');
  });

  it('dos bordes del mes de la misma serie: "no hay ninguno guardado del mes" va solo en el primero', () => {
    const text = message({
      bordes: [edge('mes', 'arcli consultar fe 4 --pv 3', 19), edge('mes', 'arcli ultimos fe --pv 3', 19)],
    });

    expect(text.match(/no hay ninguno guardado del mes/g)).toHaveLength(1);
    expect(text).toContain('1. facturas de exportación E del pv 3: no hay ninguno guardado del mes y no sé si hubo');
  });
});
