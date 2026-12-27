import type { SummaryGap } from '../billed-summary/billed-summary.types';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { EmailOutcome } from '../email/email.types';
import type { CurrencyTotal } from '../period-vouchers/period-vouchers';
import type { VatBookSummary } from '../vat-book/vat-book';
import type { VatBookPeriod } from '../vat-book/vat-book.period';
import type { LocalLookupReport } from '../vouchers/voucher-lookup';
import type { VoucherSeries } from '../vouchers/voucher-series';

/** Si están todos los números del mes, contra el último que informa ARCA ahora. */
export interface NumberingCheck {
  readonly faltantes: readonly SummaryGap[];
  /** Lo que pasó con la base al anotar los últimos números. */
  readonly local: LocalLookupReport;
  /** No se le pudo preguntar nada a ARCA, y por qué: se miró solo lo guardado. */
  readonly sinArca?: string;
}

/**
 * Lo que pasó con un archivo del cierre: `escrito`, ahora; `ya-estaba`, y es igual; `distinto`, hay uno que dice otra
 * cosa y no se tocó.
 */
export type ClosingFileState = 'distinto' | 'escrito' | 'ya-estaba';

export interface ClosingList {
  /** Con `no-escrito`, por qué. */
  readonly error?: string;
  readonly archivo: string;
  readonly cantidad: number;
  /** `sin-comprobantes`: no hay ninguno guardado del mes, y no se escribe. */
  readonly estado: ClosingFileState | 'no-escrito' | 'sin-comprobantes';
  readonly totales: readonly CurrencyTotal[];
}

export interface ClosingVoucher extends VoucherSeries {
  readonly numero: number;
}

/** Un comprobante del mes sin su PDF, y por qué. */
export interface FailedClosingPdf extends ClosingVoucher {
  readonly comando: string;
  readonly error: Pick<NonNullable<EmailOutcome['error']>, 'code' | 'message' | 'suggestion'>;
}

/** Algo para mirar en los PDF que se hicieron ahora: lo mismo suele valer para varios. */
export interface ClosingPdfNotice {
  /** El que rehace el primero. */
  readonly comando: string;
  readonly comprobantes: readonly ClosingVoucher[];
  readonly texto: string;
}

export interface ClosingPdfs {
  readonly avisos: readonly ClosingPdfNotice[];
  readonly carpeta: string;
  readonly fallidos: readonly FailedClosingPdf[];
  /** Importados que ARCA no da por web service: se bajan de su web. No son un faltante. */
  readonly enLaWeb: readonly ClosingVoucher[];
  /** Los que se pusieron ahora. */
  readonly nuevos: readonly string[];
  readonly yaEstaban: readonly string[];
}

export type ClosingVatBook =
  | {
      readonly archivos: readonly string[];
      readonly carpeta: string;
      readonly estado: ClosingFileState;
      readonly summary: VatBookSummary;
    }
  | {
      readonly estado: 'incompleto';
      /** El error de `libro-iva`, con todo lo que falta. */
      readonly motivo: string;
      /** Solo falta que pase este día (`YYYY-MM-DD`), el último en que se puede emitir con fecha del mes. */
      readonly esperaHasta?: string;
    }
  | { readonly estado: 'no-corresponde'; readonly motivo: string }
  /** No se pudo escribir (en Windows, por ejemplo, está abierto en otro programa), y por qué. */
  | { readonly error: string; readonly estado: 'no-escrito' }
  | { readonly estado: 'sin-movimiento'; readonly summary: VatBookSummary };

export interface ClosingPendings {
  readonly cantidad: number;
  /** No se pudieron leer, y por qué. */
  readonly error?: string;
  /** Los programados para ese mes que siguen esperando: ya no salen solos con esa fecha. */
  readonly programados: number;
}

/** Lo que dejó `arcli cierre` de un mes. */
export interface MonthClosing {
  readonly carpeta: string;
  /** Lo que se escribió en `--carpeta`, para repetir el comando. */
  readonly carpetaPedida?: string;
  /** El entorno que llevan los comandos sugeridos cuando no es el de la config. */
  readonly commandEnvironment?: ArcliEnvironment;
  readonly cuit: number;
  readonly entorno: ArcliEnvironment;
  /** Hasta este día (`YYYY-MM-DD`) se puede emitir con fecha del mes; sin él, ya no se puede. */
  readonly fechableHasta?: string;
  readonly libroIva: ClosingVatBook;
  readonly lista: ClosingList;
  readonly numeracion: NumberingCheck;
  readonly pdf: ClosingPdfs;
  readonly pendientes: ClosingPendings;
  readonly periodo: VatBookPeriod;
  /** Copias de lo anterior que no se pudieron borrar al reemplazar. */
  readonly restos: readonly string[];
}
