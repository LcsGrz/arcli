import { LocalDataError, type LocalDataErrorReason } from '../modules/local-data/local-data-error';
import { newestVoucherFirst, RECEIVER_DOCUMENT_TYPES } from '../modules/vouchers/voucher-receivers';
import type {
  ArcliDataCorrection,
  LastNumber,
  PeriodBoundary,
  ReceiverVoucher,
  SaveOutcome,
  StoredVoucherRecord,
  VoucherReceiver,
  VoucherRecord,
  VoucherRecordStore,
} from '../modules/vouchers/voucher-record-store';

/**
 * Bases de comprobantes falsas para los tests de LIBRO-1 (guardar al emitir): anotan lo que se guarda y contestan lo que
 * el test pide, sin SQLite. Las lecturas no se usan al emitir: si alguien las llama, el test falla.
 */

export interface FakeVoucherRecordStore extends VoucherRecordStore {
  /** Lo que recibió `correctArcliData`, en orden. */
  readonly corrections: Array<{ readonly cae: string; readonly correction: ArcliDataCorrection }>;
  /** Los vínculos de `linkClient` (`--guardar-cliente`, CLIENTES-1 PR 5), por CAE. */
  readonly links: Map<string, string>;
  /** Lo que recibió `save`, en orden, aunque haya fallado. */
  readonly saved: VoucherRecord[];
}

const notWhileEmitting = async (): Promise<never> => {
  throw new Error('Al emitir no se lee la base: este test no lo espera.');
};

/** Una base en memoria. `save` contesta `saved`, salvo que el test pase otra respuesta (por posición, desde 0). */
export function fakeVoucherRecordStore(
  answer: (record: VoucherRecord, position: number) => Promise<SaveOutcome> | SaveOutcome = () => ({ kind: 'saved' }),
): FakeVoucherRecordStore {
  const saved: VoucherRecord[] = [];
  const links = new Map<string, string>();
  const corrections: FakeVoucherRecordStore['corrections'] = [];

  return {
    // Anota lo que llega; corrige si ese CAE se mandó a guardar.
    async correctArcliData(cae, correction) {
      corrections.push({ cae, correction });

      return { corrected: saved.some((record) => record.cae === cae) };
    },
    corrections,
    findByCae: notWhileEmitting,
    findByNumber: notWhileEmitting,
    findByNumbers: notWhileEmitting,
    findByPeriod: notWhileEmitting,
    findPeriodBoundaries: notWhileEmitting,
    findByReceiver: notWhileEmitting,
    listReceivers: notWhileEmitting,
    // Como el adaptador: solo un CAE que se mandó a guardar y que todavía no tiene cliente.
    async linkClient(cae, clienteId) {
      const stored = saved.find((record) => record.cae === cae);

      if (!stored || stored.clienteId !== undefined || links.has(cae)) {
        return { linked: false };
      }

      links.set(cae, clienteId);

      return { linked: true };
    },
    lastNumbers: notWhileEmitting,
    links,
    readPeriod: notWhileEmitting,
    recordLastNumber: notWhileEmitting,
    async save(record) {
      saved.push(record);

      return answer(record, saved.length - 1);
    },
    saveAll: notWhileEmitting,
    saved,
  };
}

/** Una base en memoria para las consultas (LIBRO-1 PR 3): anota qué se llamó y qué se guardó. */
export interface MemoryVoucherRecordStore extends VoucherRecordStore {
  /** Los métodos llamados, en orden, también los que fallaron. */
  readonly calls: string[];
  /** Los vínculos de `linkClient` que quedaron, por CAE. */
  readonly links: Map<string, string>;
  /** Lo que recibieron `save` y `saveAll`, en orden, si no fallaron. */
  readonly saved: VoucherRecord[];
}

/**
 * Una base en memoria con `records` guardados, que contesta las lecturas como el adaptador (los de otro tipo o punto de
 * venta no vienen). `faults` hace fallar esas operaciones con ese error (`LocalDataError` para las de la base).
 */
export function memoryVoucherRecordStore(
  records: readonly StoredVoucherRecord[] = [],
  faults: Partial<Record<keyof VoucherRecordStore, Error>> = {},
  lastNumbers: readonly LastNumber[] = [],
): MemoryVoucherRecordStore {
  const calls: string[] = [];
  const saved: VoucherRecord[] = [];
  const links = new Map<string, string>();
  const run = async <T>(method: keyof VoucherRecordStore, value: () => T): Promise<T> => {
    calls.push(method);

    if (faults[method]) {
      throw faults[method];
    }

    return value();
  };

  return {
    calls,
    // Lo corregido no se anota: lo que ve cada test es `calls`.
    correctArcliData: (cae) =>
      run('correctArcliData', () => ({ corrected: [...records, ...saved].some((record) => record.cae === cae) })),
    findByCae: (value) => run('findByCae', () => records.find((record) => record.cae === value)),
    findByNumber: (number) =>
      run('findByNumber', () =>
        records.find(
          (record) =>
            record.tipo === number.tipo && record.puntoVenta === number.puntoVenta && record.numero === number.numero,
        ),
      ),
    findByNumbers: (type, pointOfSale, numbers) =>
      run('findByNumbers', () =>
        records.filter(
          (record) => record.tipo === type && record.puntoVenta === pointOfSale && numbers.includes(record.numero),
        ),
      ),
    // Como el adaptador, salvo que acá no hay reemplazados ni se valida el período.
    findByPeriod: (desde, hasta) => run('findByPeriod', () => periodRecords(records, desde, hasta)),
    findPeriodBoundaries: (desde, hasta) => run('findPeriodBoundaries', () => periodBoundaries(records, desde, hasta)),
    findByReceiver: (numeroDocumento, limit, clienteId) =>
      run('findByReceiver', () =>
        records
          .filter(
            (record) =>
              (numeroDocumento !== undefined && record.receptorNumeroDocumento === numeroDocumento) ||
              (clienteId !== undefined && record.clienteId === clienteId),
          )
          .toSorted((a, b) => b.fecha.localeCompare(a.fecha) || b.numero - a.numero)
          .slice(0, limit),
      ),
    listReceivers: () => run('listReceivers', () => receivers(records)),
    // Como el adaptador: solo si ese CAE está y todavía no tiene cliente. Lo vinculado se anota en `links`.
    linkClient: (cae, clienteId) =>
      run('linkClient', () => {
        const stored = [...records, ...saved].find((record) => record.cae === cae);

        if (!stored || stored.clienteId !== undefined || links.has(cae)) {
          return { linked: false };
        }

        links.set(cae, clienteId);

        return { linked: true };
      }),
    // `recordLastNumber` no anota nada: lo que haya en `ultimos_numeros` lo pasa el test.
    lastNumbers: () => run('lastNumbers', () => lastNumbers),
    readPeriod: (desde, hasta) =>
      run('readPeriod', () => ({
        boundaries: periodBoundaries(records, desde, hasta),
        lastNumbers,
        records: periodRecords(records, desde, hasta),
      })),
    links,
    recordLastNumber: () => run('recordLastNumber', () => ({})),
    save: (record) =>
      run('save', () => {
        saved.push(record);

        return { kind: 'saved' } as const;
      }),
    saveAll: (list) =>
      run('saveAll', () => {
        saved.push(...list);

        return list.map(() => ({ kind: 'saved' }) as const);
      }),
    saved,
  };
}

/** Los de `findByPeriod`, como el adaptador. */
function periodRecords(records: readonly StoredVoucherRecord[], desde: string, hasta: string): StoredVoucherRecord[] {
  return records
    .filter((record) => record.fecha >= desde && record.fecha <= hasta)
    .toSorted((a, b) => a.tipo - b.tipo || a.puntoVenta - b.puntoVenta || a.numero - b.numero);
}

/** Los vecinos de `findPeriodBoundaries`, como el adaptador: uno por tipo y punto de venta, ordenados. */
function periodBoundaries(records: readonly StoredVoucherRecord[], desde: string, hasta: string): PeriodBoundary[] {
  const groups = Map.groupBy(records, (record) => `${record.tipo}-${record.puntoVenta}`);

  return [...groups.values()]
    .map((group): PeriodBoundary => {
      const [{ puntoVenta, tipo }] = group as [StoredVoucherRecord];
      const neighbor = (found: StoredVoucherRecord | undefined) =>
        found === undefined ? undefined : { fecha: found.fecha, numero: found.numero };
      const previous = neighbor(
        group.filter((record) => record.fecha < desde).toSorted((a, b) => b.numero - a.numero)[0],
      );
      const next = neighbor(group.filter((record) => record.fecha > hasta).toSorted((a, b) => a.numero - b.numero)[0]);

      return { puntoVenta, tipo, ...(previous && { previous }), ...(next && { next }) };
    })
    .toSorted((a, b) => a.tipo - b.tipo || a.puntoVenta - b.puntoVenta);
}

/** Los de `listReceivers`, como el adaptador. */
function receivers(records: readonly StoredVoucherRecord[]): VoucherReceiver[] {
  const groups = Map.groupBy(
    records.filter((record) => receiverKey(record) !== undefined),
    (record) => receiverKey(record) as string,
  );
  const newestFirst = newestVoucherFirst;

  return [...groups.entries()]
    .map(([key, group]) => {
      const [last] = group.toSorted(newestFirst) as [StoredVoucherRecord];
      const ultimo: ReceiverVoucher = Object.fromEntries(
        RECEIVER_VOUCHER_FIELDS.filter((field) => last[field] !== undefined).map((field) => [field, last[field]]),
      ) as unknown as ReceiverVoucher;

      return {
        key,
        receiver: {
          cantidad: group.length,
          clienteIds: [...new Set(group.flatMap((record) => (record.clienteId ? [record.clienteId] : [])))],
          ultimo,
        },
      };
    })
    .toSorted(
      (a, b) =>
        b.receiver.cantidad - a.receiver.cantidad ||
        newestFirst(a.receiver.ultimo as StoredVoucherRecord, b.receiver.ultimo as StoredVoucherRecord) ||
        (a.key < b.key ? -1 : 1),
    )
    .map(({ receiver }) => receiver);
}

const RECEIVER_VOUCHER_FIELDS = [
  'cae',
  'fecha',
  'numero',
  'puntoVenta',
  'receptorCondicionIva',
  'receptorCuitPais',
  'receptorDomicilio',
  'receptorIdImpositivo',
  'receptorNombre',
  'receptorNumeroDocumento',
  'receptorPais',
  'receptorTipoDocumento',
  'servicio',
  'tipo',
] as const satisfies ReadonlyArray<keyof ReceiverVoucher>;

/** Los tipos de documento que acepta la base de clientes, como `RECEIVERS_SQL`. */
const CLIENT_DOCUMENT_TYPES: ReadonlySet<number> = new Set(RECEIVER_DOCUMENT_TYPES);

/** Quién es el receptor, como `RECEIVERS_SQL` del adaptador (`lower`, `upper` y `trim` de SQLite: solo ASCII y espacios). */
function receiverKey(record: StoredVoucherRecord): string | undefined {
  const document = record.receptorNumeroDocumento;

  if (document !== undefined) {
    return document === '0' || !CLIENT_DOCUMENT_TYPES.has(record.receptorTipoDocumento ?? 0)
      ? undefined
      : `documento:${document}`;
  }

  if (record.receptorPais === undefined || record.receptorNombre === undefined) {
    return undefined;
  }

  if (record.receptorIdImpositivo !== undefined) {
    const id = record.receptorIdImpositivo.replace(/[ -]/g, '').replace(/[a-z]/g, (letter) => letter.toUpperCase());

    return `exterior:${record.receptorPais}:id:${id}`;
  }

  const name = record.receptorNombre.replace(/^ +| +$/g, '').replace(/[A-Z]/g, (letter) => letter.toLowerCase());

  return `exterior:${record.receptorPais}:nombre:${name}:${record.receptorCuitPais ?? ''}`;
}

/** Lo guardado de un registro (de `recordFromIssuedVoucher` o de la E), como lo devuelve la base. */
export function storedRecord(record: VoucherRecord | undefined, savedAt: string): StoredVoucherRecord {
  if (!record) {
    throw new Error('El comprobante de prueba no se guardaría: le falta el CAE o es CAEA.');
  }

  // Lo traído de ARCA no tiene `documentos` (la base tampoco los devuelve).
  return { ...record, savedAt };
}

/** Una base que no se puede usar: cada `save` falla con esa razón, como el adaptador. */
export function failingVoucherRecordStore(reason: LocalDataErrorReason): FakeVoucherRecordStore {
  return fakeVoucherRecordStore(() => {
    throw new LocalDataError(reason, `base falsa: ${reason}`);
  });
}

/** Todas las razones de `LocalDataError`, en el orden del tipo. */
export const LOCAL_DATA_REASONS: readonly LocalDataErrorReason[] = [
  'damaged',
  'disk-full',
  'locked',
  'mismatch',
  'newer-version',
  'path-too-long',
  'read-only',
  'unavailable',
];

/** Las que no se arreglan en la misma corrida: después de la primera, el lote no vuelve a intentar (diseño 2.1.4). */
export const LASTING_REASONS: readonly LocalDataErrorReason[] = LOCAL_DATA_REASONS.filter(
  (reason) => reason !== 'damaged',
);

/** El `motivo` de `guardadoLocal` en el `--json` de la emisión (decisión P1). */
export const JSON_REASONS: Readonly<Record<LocalDataErrorReason, string>> = {
  damaged: 'danada',
  'disk-full': 'disco-lleno',
  locked: 'base-tomada',
  mismatch: 'otra-base',
  'newer-version': 'version-nueva',
  'path-too-long': 'ruta-larga',
  'read-only': 'solo-lectura',
  unavailable: 'no-disponible',
};
