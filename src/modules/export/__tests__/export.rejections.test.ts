import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { POINT_OF_SALE_GUIDE_URL, TROUBLESHOOTING_URL } from '../../../lib/links';
import { headingSlugs } from '../../../testing/heading-slugs';
import { findArcaRejections } from '../../billing/arca-rejections';
import { EXPORT_REJECTIONS } from '../export.rejections';

const TROUBLESHOOTING = readFileSync(join(process.cwd(), 'docs', 'troubleshooting.md'), 'utf8');

/** La seccion de la tabla de la E, hasta el titulo siguiente. */
const E_SECTION = TROUBLESHOOTING.split('### Rechazos de la Factura E por código')[1]?.split(/^#{2,3} /m)[0] ?? '';

const UNRELATED_MESSAGE = 'Mensaje de ARCA con otra redacción';

describe('tabla de rechazos de la E', () => {
  it('cada código tiene su fila en la tabla de la E de docs/troubleshooting.md', () => {
    expect(E_SECTION).not.toBe('');

    for (const code of EXPORT_REJECTIONS.flatMap((rejection) => rejection.codes)) {
      expect(E_SECTION, `falta el código ${code}`).toContain(`\`${code}\``);
    }
  });

  it('cada link a troubleshooting apunta a un título que existe', () => {
    const slugs = headingSlugs(TROUBLESHOOTING);

    for (const guide of EXPORT_REJECTIONS.flatMap((rejection) => rejection.guide ?? [])) {
      if (guide === POINT_OF_SALE_GUIDE_URL) {
        continue;
      }

      const [, anchor] = guide.split(`${TROUBLESHOOTING_URL}#`);

      expect(slugs, `no existe #${anchor}`).toContain(anchor);
    }
  });

  it('no repite códigos entre filas', () => {
    const codes = EXPORT_REJECTIONS.flatMap((rejection) => rejection.codes);

    expect(new Set(codes).size).toBe(codes.length);
  });

  it('cada código encuentra su fila con un texto que no matchea', () => {
    for (const rejection of EXPORT_REJECTIONS) {
      for (const code of rejection.codes) {
        expect(findArcaRejections([code], UNRELATED_MESSAGE, EXPORT_REJECTIONS), `código ${code}`).toEqual([rejection]);
      }
    }
  });

  it('solo las filas con `retry` proponen emitir de nuevo: con CAE no se muestran', () => {
    for (const { retry, todo } of EXPORT_REJECTIONS) {
      expect(/volv[eé] a (?:emitir|intentar)|reintent|emití(?!s)|^Usá /i.test(todo), todo).toBe(retry === true);
    }
  });

  it('el punto de venta propio, el del asociado y la secuencia no se pisan', () => {
    const codesOf = (message: string) =>
      findArcaRejections([], [message], EXPORT_REJECTIONS).map((rejection) => rejection.codes);

    expect(codesOf('El punto de venta no es valido')).toEqual([[1510]]);
    expect(codesOf('El punto de venta del comprobante asociado no es valido')).toEqual([[1749, 2048]]);
    expect(codesOf('El numero no es correlativo para el punto de venta')).toEqual([[1535]]);
    // Cada patron se prueba contra cada mensaje: el del asociado no tapa el del punto de venta propio.
    expect(
      findArcaRejections([], ['El punto de venta no es valido', 'Comprobante asociado inexistente'], EXPORT_REJECTIONS),
    ).toHaveLength(1);
  });
});
