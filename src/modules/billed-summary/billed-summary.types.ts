import type { FacturaA } from '../catalog/voucher-values';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { MonotributoCategoryLetter, MonotributoTable } from '../monotributo/monotributo';
import type { MonotributoDueDate } from '../monotributo/monotributo.dates';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';
import type { VoucherDateRange, VoucherSeries } from '../vouchers/voucher-series';

/** Lo que mira ARCA en una recategorización: 12 meses que terminan con un semestre calendario. */
export interface SummaryPeriod extends VoucherDateRange {
  /** El último día de los 12 meses; `hasta` es hasta dónde se sumó (hoy, si el período sigue abierto). */
  readonly cierre: string;
}

/** Lo que se le pregunta a ARCA. Cada consulta puede fallar: una que falla deja el resumen incompleto. */
export interface SummaryArca {
  /** Los de exportación (WSFEX). */
  readonly exportPointsOfSale: () => Promise<readonly number[]>;
  readonly lastNumber: (series: VoucherSeries) => Promise<number>;
  /** Los puntos de venta de web service: los de la web de ARCA no están. */
  readonly pointsOfSale: () => Promise<readonly number[]>;
}

/**
 * Lo que dijo la persona de lo que no emitió con ARCLI en esta computadora, que ARCLI no puede ver: `todo-importado`,
 * que no falta nada; `falta-importar`, que sí; `sin-preguntar`, que no contestó o no había a quién preguntarle.
 */
export type ImportConfirmation = 'falta-importar' | 'sin-preguntar' | 'todo-importado';

/** Lo que dice el padrón del CUIT. `desde` (`yyyymm`) es desde cuándo rige la categoría. */
export type MonotributoStatus =
  | { readonly kind: 'desconocida'; readonly detalle?: string }
  | { readonly condicion: 'responsable-inscripto' | 'sujeto-exento'; readonly kind: 'no-monotributista' }
  | { readonly desde?: string; readonly kind: 'monotributista'; readonly letter: MonotributoCategoryLetter };

/** Por qué no está comprobado que estén todos. Son parte del `--json`. */
type SummaryGapReason =
  'consulta-fallida' | 'numeracion' | 'sin-confirmar' | 'sin-cotizacion' | 'sin-total' | 'testing';

/** Algo que falta o que no se pudo comprobar, con el comando que lo arregla. */
export interface SummaryGap {
  readonly comando: string;
  readonly desde?: number;
  /** Lo que contestó ARCA, si falló una consulta, o algo que hay que saber para traerlo. */
  readonly detalle?: string;
  /** Sin él, con `desde`: no se sabe hasta cuál. */
  readonly hasta?: number;
  readonly motivo: SummaryGapReason;
  /** Con `consulta-fallida` y sin `tipo`, el punto de venta entero. */
  readonly puntoVenta?: number;
  /** Con `consulta-fallida` y sin `puntoVenta`, la 19: falló la lista de los de exportación. */
  readonly tipo?: number;
}

/** El tope contra el que se mide. Solo existe si se comprobó que no falta ningún comprobante. */
export interface SummaryLimit {
  readonly categoria: MonotributoCategoryLetter;
  /** `config`: `monotributo.tope`. */
  readonly origen: 'categoria' | 'config';
  /** Con 2 decimales, para abajo: 100 es que se llegó. */
  readonly porcentaje: number;
  /** Negativo: por cuánto se pasó. */
  readonly restoCentavos: number;
  readonly topeCentavos: number;
}

/** Lo que se estima para el cierre del período si se sigue facturando igual. */
interface SummaryEstimate {
  /** La que correspondería por lo facturado; sin ella, el total pasa la más alta. */
  readonly categoria?: MonotributoCategoryLetter;
  /** Cuántos meses completos se promediaron. */
  readonly meses: number;
  /** Por mes. Con más notas de crédito que facturas, negativo. */
  readonly promedioCentavos: number;
  readonly totalCentavos: number;
}

/**
 * En qué mes (`yyyymm`) se pasaría el tope. Solo existe con `limite` y en el período en curso. `ya-pasado`: el mes no se
 * estima; `pocos-meses` y `recien-inscripto`: no se estima nada. El resultado es parte del `--json`.
 */
export type SummaryProjection =
  | ({ readonly mesDelTope: string; readonly resultado: 'se-pasa' } & SummaryEstimate)
  | ({ readonly resultado: 'no-se-pasa' | 'ya-pasado' } & SummaryEstimate)
  | { readonly meses: number; readonly resultado: 'pocos-meses' }
  | { readonly resultado: 'recien-inscripto' };

/**
 * Lo facturado contra las mismas fechas de un año antes (`periodo`), o por qué no se compara. No dice nada del tope ni de
 * si el resumen está completo. `motivo` es parte del `--json`.
 */
export type SummaryComparison = { readonly periodo: VoucherDateRange } & (
  | {
      /** Los que tienen comprobantes en el período y ninguno guardado de antes. Sin él, hay E que no dicen el país. */
      readonly clientesNuevos?: number;
      /** Negativo: se facturó menos. */
      readonly diferenciaCentavos: number;
      /** Con 2 decimales y el signo de la diferencia. Sin él, el total de antes no es más que 0. */
      readonly porcentaje?: number;
      /** Lo de un año antes. */
      readonly totalCentavos: number;
    }
  | {
      /** Lo que falta del tramo de antes; con `incompleto`, nada: están en los del resumen. */
      readonly faltantes: readonly SummaryGap[];
      readonly motivo: 'anterior-incompleto' | 'anterior-sin-comprobantes' | 'incompleto';
    }
);

/** Al que más se le facturó en el período. */
export interface BestClient {
  /** En la E, el ID impositivo o el CUIT del país. */
  readonly documento?: number | string;
  readonly nombre?: string;
  /** Qué parte del total es, con 2 decimales. */
  readonly porcentaje?: number;
  /** El código de ARCA; en la E no hay. */
  readonly tipoDocumento?: number;
  readonly totalCentavos: number;
}

interface SummaryAmount {
  readonly cantidad: number;
  readonly totalCentavos: number;
}

/** Los últimos 12 meses corridos, si se comprobaron y están cerca del tope de la categoría más alta. */
export interface ExclusionRisk extends SummaryAmount, VoucherDateRange {
  readonly categoria: MonotributoCategoryLetter;
  readonly topeCentavos: number;
}

export interface BilledSummary extends SummaryAmount {
  readonly anterior: boolean;
  /** La categoría empezó dentro del período (`yyyymm`): puede tener que proyectar lo facturado a 12 meses. */
  readonly categoriaDesde?: string;
  /** En los meses del trámite, el período que ya cerró, que es el que cuenta, y cómo verlo. */
  readonly cerrado?: { readonly comando: string } & VoucherDateRange;
  readonly comparacion: SummaryComparison;
  readonly completo: boolean;
  /** Los vencimientos del monotributo que se avisan hoy. */
  readonly dueDates: readonly MonotributoDueDate[];
  readonly environment: ArcliEnvironment;
  readonly exclusion?: ExclusionRisk;
  readonly faltantes: readonly SummaryGap[];
  readonly limite?: SummaryLimit;
  /** Solo si está completo y se sabe de quién es cada E: si no, puede ser otro. */
  readonly mejorCliente?: BestClient;
  readonly periodo: SummaryPeriod;
  /** Los fechados después de hoy, dentro del período: no están en el total, pero gastan tope. */
  readonly posteriores: SummaryAmount;
  readonly proyeccion?: SummaryProjection;
  /** Lo que dijo el padrón, si se consultó. */
  readonly status?: MonotributoStatus;
  /** Los avisos de la tabla de categorías que se usó. */
  readonly tableNotices: readonly string[];
}

export interface BilledSummaryInput {
  readonly anterior: boolean;
  /** No se usa en testing. */
  readonly arca: SummaryArca;
  /** El entorno que llevan los comandos sugeridos cuando no es el de la config. */
  readonly commandEnvironment?: ArcliEnvironment;
  /** `monotributo.tope`, en pesos. */
  readonly configuredLimit?: number;
  readonly confirmation: ImportConfirmation;
  /** Los vencimientos que se avisan hoy; con lo que dijo el padrón, si se supo. */
  readonly dueDates: (isMonotributista: boolean | undefined) => readonly MonotributoDueDate[];
  readonly environment: ArcliEnvironment;
  readonly facturaA?: FacturaA;
  /** El cliente guardado con ese documento, para nombrar al que se guardó sin nombre. */
  readonly findClient: (numeroDocumento: string) => Promise<{ readonly nombre?: string } | undefined>;
  /** La tabla de categorías: se pide solo si se va a mostrar un tope. */
  readonly loadTable: () => Promise<{ readonly notices: readonly string[]; readonly table: MonotributoTable }>;
  readonly now: Date;
  /** Lo que dice el padrón. No se usa en testing. */
  readonly status: () => Promise<MonotributoStatus>;
  readonly store: Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod'>;
}
