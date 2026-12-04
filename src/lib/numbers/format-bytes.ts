const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
const STEP = 1024;

/**
 * El tamaño de un archivo como lo lee una persona (DATOS-1, tabla de formatos de docs/design-system.md): `830 B`,
 * `56 KB`, `1,2 MB`. Base 1024, como `ls -h` y el Explorador de Windows. Por debajo de 10 de la unidad va un decimal,
 * con coma (sin `,0`); desde 10, sin decimales. Los bytes van enteros. Espera un número de bytes mayor o igual a 0.
 */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;

  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP;
    unit += 1;
  }

  if (unit === 0) {
    return `${Math.round(value)} B`;
  }

  const decimals = value < 10 ? 1 : 0;
  const rounded = Number(value.toFixed(decimals));

  // 1023,6 KB redondea a 1024 KB: se lee mejor como 1 MB.
  if (rounded >= STEP && unit < UNITS.length - 1) {
    return `1 ${UNITS[unit + 1]}`;
  }

  return `${String(rounded).replace('.', ',')} ${UNITS[unit]}`;
}
