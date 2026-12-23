import { vi } from 'vitest';

import { stripAnsi } from '../ui';

/** Lo que el test vio salir por stdout, sin colores. El test espía antes `process.stdout.write`; si no, falla. */
export function printed(): string {
  return stripAnsi(
    vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join(''),
  );
}

/** Lo mismo en una sola línea, sin los bordes de los paneles: para buscar una frase que el ancho parte en dos. */
export function printedInline(): string {
  return printed().replace(/[│┃╎╏\s]+/g, ' ');
}
