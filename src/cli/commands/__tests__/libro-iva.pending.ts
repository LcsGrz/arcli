/*
 * Tests primero de `arcli libro-iva` (Libro IVA Digital de ventas, PR 3: el comando). El comando todavía no existe: acá
 * están la forma del `--json` y de los errores que esperan los tests, para que nucleo sepa qué exportar. Al implementar:
 * definir estos tipos donde van (el serializador del comando y `ERROR_CODES`), importarlos desde los tests si hace
 * falta, pasar los `it.fails` a `it` y borrar este archivo.
 *
 * Firmas propuestas del lado del núcleo (no las importa ningún test; son una sugerencia):
 *
 * - `src/modules/vat-book/vat-book.period.ts`: `parseVatBookPeriod(raw: string | undefined, now: Date): VatBookPeriod`,
 *   con `VatBookPeriod = { desde: 'YYYY-MM-DD'; hasta: 'YYYY-MM-DD'; periodo: 'YYYY-MM' }`. Acepta `MM/AAAA`, `AAAA-MM`
 *   y `AAAAMM`; sin valor, el mes anterior al de `now` en hora argentina (`monthArcaPeriod(now, 1)`). Un mes que no
 *   terminó en la Argentina, o uno mal escrito, es `InputValidationError`. Va antes de abrir la base: la de memoria no
 *   valida el período.
 * - `src/modules/vat-book/vat-book.ts`: `buildVatBook({ period, read, findClientName, issuerIvaCondition })`, con
 *   `read: (desde, hasta) => Promise<VoucherPeriod>` (`VoucherRecordStore.readPeriod`, una sola lectura) y
 *   `findClientName: (numeroDocumento) => Promise<string | undefined>` (clientes.db, P8). Devuelve
 *   `{ kind: 'book'; files: VatBookFiles; resumen }`, `{ kind: 'empty'; revisado }` o
 *   `{ kind: 'incomplete'; detalles: VatBookIncompleteDetails }`, o tira `VAT_BOOK_NOT_APPLICABLE` (monotributo, P5).
 * - `src/cli/commands/vat-book.command.ts`: `registerVatBookCommand(program)`, que escribe con
 *   `services/files` (permisos de dueño, como la base) y nada si falta algo.
 * - Códigos de error nuevos (P11), en `ERROR_CODES` y en la tabla de docs/input-output.md: `VAT_BOOK_INCOMPLETE`,
 *   `VAT_BOOK_NOT_APPLICABLE` y `VAT_BOOK_REPLACE_CONFIRMATION`.
 */

/** Un tipo (código de ARCA) y punto de venta. */
interface VatBookSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** `--json` de `arcli libro-iva` cuando escribe los archivos (P11). Los importes, en pesos con 2 decimales. */
export interface VatBookJson {
  readonly archivos: ReadonlyArray<{
    readonly bytes: number;
    readonly nombre: string;
    readonly registros: number;
    readonly ruta: string;
  }>;
  readonly avisos: readonly string[];
  readonly carpeta: string;
  readonly comprobantes: {
    readonly cantidad: number;
    readonly porTipo: ReadonlyArray<
      VatBookSeries & { readonly cantidad: number; readonly desde: number; readonly hasta: number }
    >;
  };
  readonly cuit: number | string;
  readonly entorno: 'produccion' | 'testing';
  readonly monedaDeLosImportes: 'original';
  /** `AAAA-MM`. */
  readonly periodo: string;
  /** Decisión del 8/12: siempre, qué tipos y puntos de venta se revisaron. */
  readonly revisado: readonly VatBookSeries[];
  readonly totales: {
    readonly exento: number;
    readonly iva: number;
    readonly neto: number;
    readonly noGravado: number;
    readonly total: number;
  };
}

/** Los `detalles` de `VAT_BOOK_INCOMPLETE` (P11): todo lo que falta junto, cada grupo con su comando. */
export interface VatBookIncompleteDetails {
  readonly bordes: ReadonlyArray<VatBookSeries & { readonly comando: string; readonly lado: 'fin' | 'inicio' | 'mes' }>;
  readonly huecos: ReadonlyArray<
    VatBookSeries & { readonly comando: string; readonly desde: number; readonly hasta: number }
  >;
  readonly noRepresentables: ReadonlyArray<VatBookSeries & { readonly motivo: string; readonly numero: number }>;
  /** `AAAA-MM`. */
  readonly periodo: string;
  /** Decisión del 8/12: también en el error, qué tipos y puntos de venta se revisaron. */
  readonly revisado: readonly VatBookSeries[];
  readonly sinDetalle: ReadonlyArray<VatBookSeries & { readonly comando: string; readonly numero: number }>;
  /** Con un borde `fin` o `mes`: desde el día siguiente a este (`YYYY-MM-DD`), `arcli ultimos` lo confirma. */
  readonly ultimosDespuesDel?: string;
}
