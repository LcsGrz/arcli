/*
 * Tests primero del Libro IVA Digital, PR 2 (el formato): `src/lib/text/fixed-width.ts` todavía no existe. Acá está la
 * firma propuesta y un import dinámico, para que los tests compilen y queden en `it.fails` mientras tanto. Al
 * implementarlo: crear el módulo con esta firma (o cambiarla y decirlo en el PR), importarlo directo desde los tests,
 * pasar los `it.fails` a `it` y borrar este archivo.
 */

/** Campos de ancho fijo de los diseños de registro de ARCA, y su codificación. Todas tiran si el valor no entra. */
export interface FixedWidthModule {
  /** Blancos a la derecha. Tira si el texto es más largo que el ancho: cortar es decisión de quien llama. */
  alpha(value: string, width: number): string;
  /**
   * Un importe de 15 posiciones, 13 enteros y 2 decimales, sin separador. Negativo, con `-` en la primera posición.
   * Tira si no es un entero de centavos o no entra.
   */
  amount(centavos: number): string;
  /** Cada línea con CRLF (también la última), en Latin-1. Tira con un carácter fuera de Latin-1: nunca escribe `?`. */
  latin1Lines(lines: readonly string[]): Buffer;
  /** Ceros a la izquierda. Tira si no es un entero no negativo (o un texto de solo dígitos) o no entra. */
  numeric(value: number | string, width: number): string;
  /**
   * Un tipo de cambio de 10 posiciones, 4 enteros y 6 decimales, sin separador, desde el texto decimal guardado
   * (`"1452.123456"`). Tira con 10000 o más, con más de 6 decimales (no redondea) o con algo que no es un número.
   */
  rate(cotizacion: string): string;
  /**
   * El texto en Latin-1 imprimible: NFC, lo que tiene un equivalente se reemplaza (`€` → `EUR`, comillas tipográficas
   * → `"` y `'`, rayas → `-`) y lo demás se saca, también los caracteres de control. `replaced`, si cambió algo además
   * de la normalización.
   */
  toLatin1(text: string): { readonly replaced: boolean; readonly text: string };
}

/** El specifier va en una variable: TypeScript no busca el módulo y, mientras no existe, el import falla al correr. */
export async function loadFixedWidth(): Promise<FixedWidthModule> {
  const specifier = '../fixed-width';
  const loaded: unknown = await import(/* @vite-ignore */ specifier);

  return loaded as FixedWidthModule;
}
