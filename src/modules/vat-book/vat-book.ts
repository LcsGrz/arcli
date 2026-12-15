import { AppError } from '../../lib/errors/app-error';
import { centsInPesos, partsInPesos } from '../../lib/numbers/pesos';
import { isMonotributoIvaCondition } from '../billing/arca-codes';
import type { BillingIvaCondition } from '../billing/billing.schemas';
import { ARCA_LOCAL_CURRENCY_CODE } from '../billing/currency-codes';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { StoredVoucherRecord, VoucherNumber, VoucherRecordStore } from '../vouchers/voucher-record-store';

import {
  checkVatBookCompleteness,
  exportLookups,
  type OutOfOrderSeries,
  type PeriodVoucher,
  type VatBookCompletenessInput,
} from './vat-book.completeness';
import type { VatBookPeriod } from './vat-book.period';
import { vatBookAmounts, vatBookFiles, type VatBookUnrepresentableReason } from './vat-book.records';
import { isCreditNoteType, isVatBookVoucherType, vatBookShortcut } from './vat-book.voucher-types';

/*
 * El caso de uso del Libro IVA Digital de ventas (`arcli libro-iva`): lee el mes de la base en una sola lectura,
 * controla que esté entero, completa los nombres que faltan desde clientes.db y arma los dos archivos. No escribe nada
 * ni va a ARCA: devuelve los archivos, lo que falta o que no hay movimiento, y quien lo llama decide qué hacer.
 */

/** Un tipo (código de ARCA) y punto de venta: lo que tiene numeración propia. */
export interface VatBookSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Por qué un comprobante del mes no se puede escribir (`motivo` del `--json`), con el comando que lo arregla si hay. */
interface VatBookUnrepresentableEntry extends VoucherNumber {
  readonly comando?: string;
  readonly motivo: VatBookUnrepresentableReason;
}

/** Los `detalles` de `VAT_BOOK_INCOMPLETE`: todo lo que falta junto, cada grupo con su comando. */
export interface VatBookIncompleteDetails {
  readonly bordes: ReadonlyArray<VatBookSeries & { readonly comando: string; readonly lado: 'fin' | 'inicio' | 'mes' }>;
  readonly huecos: ReadonlyArray<
    VatBookSeries & { readonly comando: string; readonly desde: number; readonly hasta: number }
  >;
  readonly noRepresentables: readonly VatBookUnrepresentableEntry[];
  /** `AAAA-MM`. */
  readonly periodo: string;
  /** Qué tipos y puntos de venta se revisaron (también en el error). */
  readonly revisado: readonly VatBookSeries[];
  readonly sinDetalle: ReadonlyArray<VatBookSeries & { readonly comando: string; readonly numero: number }>;
  /**
   * Las series de la E que no se pudieron revisar: demasiados comprobantes seguidos cerca del mes para seguir la cadena.
   * El motivo es un código, como el de `noRepresentables`.
   */
  readonly sinRevisar: ReadonlyArray<VatBookSeries & { readonly motivo: 'demasiados-comprobantes' }>;
  /** Con un borde `fin` o `mes`: desde el día siguiente a este (`YYYY-MM-DD`), `arcli ultimos` lo confirma. */
  readonly ultimosDespuesDel?: string;
}

/** Los importes del libro, en centavos de pesos (lo extranjero, por su cotización), con las notas de crédito restando. */
interface VatBookTotals {
  readonly exento: number;
  readonly iva: number;
  readonly neto: number;
  readonly noGravado: number;
  readonly total: number;
}

/** Lo que entró al libro (o que no hubo nada), para el texto y el `--json`. */
export interface VatBookSummary {
  /** Comprobantes C del mes que no entran (un inscripto no los emite): se avisa, no frena. */
  readonly afuera: number;
  /** Un texto que se escribió distinto de como estaba guardado (Latin-1 o cortado a 30). */
  readonly cambiados: ReadonlyArray<VoucherNumber & { readonly escrito: string; readonly original: string }>;
  readonly cantidad: number;
  /** Las series con la numeración que no sigue las fechas: entran, con un aviso que muestra un par. */
  readonly desordenadas: readonly OutOfOrderSeries[];
  readonly periodo: string;
  readonly porTipo: ReadonlyArray<
    VatBookSeries & { readonly cantidad: number; readonly desde: number; readonly hasta: number }
  >;
  readonly revisado: readonly VatBookSeries[];
  readonly totales: VatBookTotals;
}

export type VatBookResult =
  | {
      readonly files: { readonly alicuotas: Buffer; readonly cbte: Buffer };
      readonly kind: 'book';
      readonly summary: VatBookSummary;
    }
  | { readonly kind: 'empty'; readonly summary: VatBookSummary }
  | { readonly details: VatBookIncompleteDetails; readonly kind: 'incomplete' };

export interface BuildVatBookInput {
  /**
   * El entorno que llevan los comandos sugeridos (`--testing`) cuando no es el de la config: así el comando pegado va a
   * la misma base que el libro. Sin indicar, sin el flag.
   */
  readonly commandEnvironment?: ArcliEnvironment;
  /**
   * El cliente guardado con ese documento (clientes.db), para los comprobantes guardados sin nombre: su nombre, o que
   * existe sin nombre (entonces se sugiere `clientes editar` y no `agregar`).
   */
  readonly findClient: (numeroDocumento: string) => Promise<{ readonly nombre?: string } | undefined>;
  /** `emisor.condicionIva` de la config, si está. */
  readonly issuerIvaCondition?: BillingIvaCondition;
  readonly period: VatBookPeriod;
  readonly store: Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod'>;
}

/** Los monotributistas están exceptuados del Libro IVA (RG 4597, art. 2 inc. d, según RG 5707/2025). */
const MONOTRIBUTO_LAW = 'RG 4597';

/**
 * Monotributo o exento: no hay libro que armar. Va antes de leer la base; el asistente lo usa antes de preguntar el mes.
 */
export function notApplicableByCondition(condition: BillingIvaCondition | undefined): AppError | undefined {
  if (condition !== undefined && isMonotributoIvaCondition(condition)) {
    return new AppError(`Si sos monotributista no presentás el Libro IVA (${MONOTRIBUTO_LAW}).`, {
      code: 'VAT_BOOK_NOT_APPLICABLE',
      suggestion:
        'Tu categoría y sus topes están en `arcli monotributo`. Si ya no sos monotributista, cambiá `emisor.condicionIva` con `arcli config establecer`.',
    });
  }

  if (condition === 'sujeto-exento') {
    return new AppError(
      'ARCLI todavía no arma el Libro IVA de los sujetos exentos: va con otro diseño de registro, sin alícuotas.',
      {
        code: 'VAT_BOOK_NOT_APPLICABLE',
        suggestion: 'En el Portal IVA, usá "Importar desde ARCA" para traer tus comprobantes electrónicos.',
      },
    );
  }

  return undefined;
}

/** Sin condición configurada y solo con comprobantes C en el mes: monotributista o exento, y en ninguno hay libro. */
function onlyCVouchersError(): AppError {
  return new AppError(
    `En el mes solo hay comprobantes C: si sos monotributista no presentás el Libro IVA (${MONOTRIBUTO_LAW}), y el de los sujetos exentos ARCLI todavía no lo arma.`,
    {
      code: 'VAT_BOOK_NOT_APPLICABLE',
      suggestion:
        'Configurá tu condición frente al IVA con `arcli config establecer emisor.condicionIva <condición>`; tu categoría del monotributo está en `arcli monotributo`.',
    },
  );
}

/**
 * El libro de un mes. Tira `VAT_BOOK_NOT_APPLICABLE` si no corresponde (monotributo, exento, o solo comprobantes C sin
 * condición configurada); lo demás lo devuelve.
 */
export async function buildVatBook(input: BuildVatBookInput): Promise<VatBookResult> {
  const byCondition = notApplicableByCondition(input.issuerIvaCondition);

  if (byCondition) {
    throw byCondition;
  }

  const { desde, hasta, periodo } = input.period;
  const read = await input.store.readPeriod(desde, hasta);
  const inBook = read.records.filter((record) => isVatBookVoucherType(record.tipo));

  if (input.issuerIvaCondition === undefined && read.records.length > 0 && inBook.length === 0) {
    throw onlyCVouchersError();
  }

  const range = { desde, hasta };
  const searched = await readOutOfPeriod(input.store, { ...read, periodo: range });
  const completeness = checkVatBookCompleteness({ ...read, ...searched, periodo: range });
  const savedWithoutName = new Set<string>();
  const named = await Promise.all(inBook.map((record) => withClientName(record, input.findClient, savedWithoutName)));
  const files = vatBookFiles(named);
  const suffix = input.commandEnvironment === undefined ? '' : ` --${input.commandEnvironment}`;
  // Las claves en orden alfabético, como el resto del `--json`.
  const withEnvironment = <T extends { readonly comando: string }>(item: T): T =>
    sortKeys({ ...item, comando: `${item.comando}${suffix}` });
  const noRepresentables =
    files.kind === 'unrepresentable'
      ? files.noRepresentables
          // Los que no tienen el detalle ya están en `sinDetalle`, con su comando.
          .filter(({ motivo }) => motivo !== 'sin-detalle')
          .map((entry) => sortKeys(unrepresentableEntry(entry, named, suffix, savedWithoutName)))
      : [];

  if (!completeness.completo || noRepresentables.length > 0) {
    return {
      details: {
        bordes: completeness.completo ? [] : completeness.bordes.map(withEnvironment),
        huecos: completeness.completo ? [] : completeness.huecos.map(withEnvironment),
        noRepresentables,
        periodo,
        revisado: completeness.revisado,
        sinDetalle: completeness.completo ? [] : completeness.sinDetalle.map(withEnvironment),
        sinRevisar: completeness.completo
          ? []
          : completeness.sinRevisar.map(({ puntoVenta, tipo }) => ({
              motivo: 'demasiados-comprobantes' as const,
              puntoVenta,
              tipo,
            })),
        ...(!completeness.completo && completeness.ultimosDespuesDel
          ? { ultimosDespuesDel: completeness.ultimosDespuesDel }
          : {}),
      },
      kind: 'incomplete',
    };
  }

  const summary: VatBookSummary = {
    afuera: read.records.length - inBook.length,
    cambiados:
      files.kind === 'files'
        ? files.avisos.map(({ escrito, numero, original, puntoVenta, tipo }) => ({
            escrito,
            numero,
            original,
            puntoVenta,
            tipo,
          }))
        : [],
    cantidad: named.length,
    desordenadas: completeness.desordenadas ?? [],
    periodo,
    porTipo: countBySeries(named),
    revisado: completeness.revisado,
    totales: totalsOf(named),
  };

  if (named.length === 0 || files.kind !== 'files') {
    return { kind: 'empty', summary };
  }

  return { files: { alicuotas: files.alicuotas, cbte: files.cbte }, kind: 'book', summary };
}

/**
 * Cuántas vueltas de búsqueda fuera del mes como mucho (de a 1000 números por cadena): una serie que no se terminó de
 * revisar va a `sinRevisar`.
 */
const MAX_LOOKUP_ROUNDS = 20;

/**
 * En la E, lo guardado fuera del mes que hace falta para cerrar el mes (`exportLookups`): las cadenas de anteriores y
 * siguientes y, en una serie desordenada, los números que faltan en el mes. Se busca de a tandas hasta que no se pide
 * nada más. Son lecturas después de `readPeriod`: si otro proceso guarda en el medio, uno con fecha del mes no cuenta
 * como de afuera y uno nuevo solo puede alargar la cadena, así que a lo sumo se pide de más.
 */
async function readOutOfPeriod(
  store: Pick<VoucherRecordStore, 'findByNumbers'>,
  input: VatBookCompletenessInput,
): Promise<Pick<VatBookCompletenessInput, 'buscados' | 'outOfPeriod' | 'sinTerminar'>> {
  const outOfPeriod: PeriodVoucher[] = [];
  const buscados: VoucherNumber[] = [];

  for (let round = 0; ; round += 1) {
    const lookups = exportLookups({ ...input, buscados, outOfPeriod });

    if (lookups.length === 0) {
      return { buscados, outOfPeriod };
    }

    if (round === MAX_LOOKUP_ROUNDS) {
      // Lo que todavía pedía no se pudo revisar: se dice así, no se pide un número que tal vez está guardado.
      return {
        buscados,
        outOfPeriod,
        sinTerminar: lookups.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo })),
      };
    }

    const found = await Promise.all(
      lookups.map(({ numeros, puntoVenta, tipo }) => store.findByNumbers(tipo, puntoVenta, numeros)),
    );

    outOfPeriod.push(...found.flat());
    buscados.push(
      ...lookups.flatMap(({ numeros, puntoVenta, tipo }) => numeros.map((numero) => ({ numero, puntoVenta, tipo }))),
    );
  }
}

/** Los guardados sin nombre (lo traído de ARCA en A y B no lo trae), con el de clientes.db si está. */
async function withClientName(
  record: StoredVoucherRecord,
  findClient: BuildVatBookInput['findClient'],
  savedWithoutName: Set<string>,
): Promise<StoredVoucherRecord> {
  const document = record.receptorNumeroDocumento;

  if (record.receptorNombre?.trim() || !document || /^0*$/.test(document)) {
    return record;
  }

  const client = await findClient(document);
  const name = client?.nombre?.trim();

  if (client && !name) {
    savedWithoutName.add(document);
  }

  return name ? { ...record, receptorNombre: name } : record;
}

/** Lo que hay que reemplazar en los comandos sugeridos: el nombre no lo sabe ARCLI. */
const NAME_PLACEHOLDER = '"<nombre>"';

/** El flag de `arcli clientes agregar` para cada tipo de documento (códigos de WSFE: 80 CUIT, 86 CUIL, 96 DNI). */
const CLIENT_DOCUMENT_FLAGS: ReadonlyMap<number, string> = new Map([
  [80, '--cuit'],
  [86, '--cuil'],
  [96, '--dni'],
]);

/** Un no representable con su comando, si hay uno que lo arregle. */
function unrepresentableEntry(
  entry: VoucherNumber & { readonly motivo: VatBookUnrepresentableReason },
  records: readonly StoredVoucherRecord[],
  suffix: string,
  savedWithoutName: ReadonlySet<string>,
): VatBookUnrepresentableEntry {
  const record = records.find(
    ({ numero, puntoVenta, tipo }) => numero === entry.numero && puntoVenta === entry.puntoVenta && tipo === entry.tipo,
  );
  const document = record?.receptorNumeroDocumento;
  const flag = CLIENT_DOCUMENT_FLAGS.get(record?.receptorTipoDocumento ?? 0);

  // clientes.db es la misma para los dos entornos: los comandos de clientes no llevan `--testing`. Sin `--nombre`,
  // `clientes agregar` lo guardaría sin nombre (fuera de producción no lo completa del padrón) y el libro lo volvería
  // a pedir.
  if (entry.motivo === 'sin-nombre' && document && savedWithoutName.has(document)) {
    return { ...entry, comando: `arcli clientes editar ${document} --nombre ${NAME_PLACEHOLDER}` };
  }

  if (entry.motivo === 'sin-nombre' && document && flag) {
    return { ...entry, comando: `arcli clientes agregar ${flag} ${document} --nombre ${NAME_PLACEHOLDER}` };
  }

  if (entry.motivo === 'sin-dato-de-cabecera') {
    return {
      ...entry,
      comando: `arcli consultar ${vatBookShortcut(entry.tipo)} ${entry.numero} --pv ${entry.puntoVenta} --arca${suffix}`,
    };
  }

  return entry;
}

/** Cada tipo y punto de venta del libro, con su primero, su último y cuántos. */
function countBySeries(records: readonly StoredVoucherRecord[]): VatBookSummary['porTipo'] {
  const groups = new Map<string, { numbers: number[]; puntoVenta: number; tipo: number }>();

  for (const { numero, puntoVenta, tipo } of records) {
    const key = `${puntoVenta}-${tipo}`;
    const group = groups.get(key) ?? { numbers: [], puntoVenta, tipo };

    group.numbers.push(numero);
    groups.set(key, group);
  }

  return [...groups.values()]
    .toSorted((left, right) => left.puntoVenta - right.puntoVenta || left.tipo - right.tipo)
    .map(({ numbers, puntoVenta, tipo }) => ({
      cantidad: numbers.length,
      desde: Math.min(...numbers),
      hasta: Math.max(...numbers),
      puntoVenta,
      tipo,
    }));
}

/**
 * Los totales en pesos, con los importes como quedan en el archivo (`vatBookAmounts`: la E suma al neto, como en el
 * Portal). Cada comprobante se pasa a pesos por su cotización: el total y el IVA, cada uno redondeado al centavo con
 * el medio para arriba (`centsInPesos`), como para compararlos con el Portal; el neto, el exento y el no gravado se
 * reparten lo que queda (`partsInPesos`), así neto + IVA + exento + no gravado da el total, comprobante por
 * comprobante. El centavo que sobra o falta va a la parte que más cerca estaba de redondear para el otro lado, y una
 * parte en 0 queda en 0: sin neto, el neto no absorbe el redondeo. Las notas de crédito restan, como en `ultimos` (en
 * el archivo van en positivo: el tipo dice que es nota).
 */
function totalsOf(records: readonly StoredVoucherRecord[]): VatBookTotals {
  const totals = { exento: 0, iva: 0, neto: 0, noGravado: 0, total: 0 };

  for (const record of records) {
    const rate = record.moneda === ARCA_LOCAL_CURRENCY_CODE ? '1' : (record.cotizacion ?? '1');
    const sign = isCreditNoteType(record.tipo) ? -1 : 1;
    const { exento, iva, neto, noGravado, total } = vatBookAmounts(record);
    const ivaInPesos = centsInPesos(iva, rate);
    const totalInPesos = centsInPesos(total, rate);
    const rest = partsInPesos({ neto, exento, noGravado }, rate, totalInPesos - ivaInPesos);

    totals.exento += sign * rest.exento;
    totals.iva += sign * ivaInPesos;
    totals.noGravado += sign * rest.noGravado;
    totals.neto += sign * rest.neto;
    totals.total += sign * totalInPesos;
  }

  return totals;
}

function sortKeys<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).toSorted(([left], [right]) => left.localeCompare(right))) as T;
}
