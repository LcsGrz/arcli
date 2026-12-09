import { describe, expect, it } from 'vitest';

import type { VatBookIncompleteDetails } from '../vat-book';
import { vatBookIncompleteError } from '../vat-book.presenter';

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
      platform,
      reemplazar: true,
    });

    expect(error.suggestion).toBe(
      `Corré esos comandos y volvé a \`arcli libro-iva --periodo 11/2026 ${expected} --reemplazar --testing\`.`,
    );
  });

  it('sin --carpeta ni --reemplazar, el comando lleva solo el mes', () => {
    expect(vatBookIncompleteError(DETAILS, { platform: 'win32' }).suggestion).toBe(
      'Corré esos comandos y volvé a `arcli libro-iva --periodo 11/2026`.',
    );
  });
});
