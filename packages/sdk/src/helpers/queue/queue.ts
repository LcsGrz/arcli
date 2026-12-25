import type { ArcaServices } from '../../arca/services/index.js';
import type { WriteOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { ResultadoExportacion, VentaExportacion } from '../exports/types.js';
import { toArcaError } from '../invoices/issue.js';
import type { Resultado, Venta } from '../invoices/types.js';

import { type Channel, exportChannel, type Intento, invoiceChannel } from './channels.js';
import type { GuardadoVentas } from './store.js';

type VentaDeCola = Venta | VentaExportacion;

/** No salió, y queda guardada para `reintentar`. */
interface Pendiente {
  readonly error: ArcaError;
  readonly estado: 'pendiente';
}

type ConGuardado<Result> = Result & {
  /**
   * Pasó esto con ARCA, pero no se pudo anotar en el guardado. La próxima vez se averigua consultando: no se emite de
   * nuevo.
   */
  readonly sinGuardar?: ArcaError;
};

export type ResultadoDeCola = ConGuardado<Pendiente | Resultado | ResultadoExportacion>;

export interface VentaDeLaCola {
  readonly clave: string;
  readonly estado: ResultadoDeCola['estado'];
  /** Por qué está así, si no salió bien. */
  readonly mensaje?: string;
  /** El último con el que se mandó. */
  readonly numero?: number;
  readonly venta: VentaDeCola;
}

export interface OpcionesReintento {
  /** Recibe lo que pasó en cada vuelta en la que hubo algo para reintentar. */
  readonly alTerminar?: (resultados: ReadonlyMap<string, ResultadoDeCola>) => void;
  /** Falló el guardado: los de ARCA vienen en los resultados. */
  readonly alFallar?: (error: unknown) => void;
  readonly minutos: number;
}

export interface Cola {
  /**
   * Se olvida de una venta, para resolverla a mano. Si estaba en duda y la volvés a emitir, puede salir dos veces.
   */
  readonly descartar: (clave: string) => Promise<void>;
  /**
   * Emite una venta con una clave tuya, como el número de pedido. Con la misma clave y la misma venta devuelve el mismo
   * comprobante, las veces que se llame; con otra venta falla, salvo que ARCA haya rechazado la anterior.
   */
  readonly emitir: {
    (
      clave: string,
      venta: VentaExportacion,
      opciones?: WriteOptions,
    ): Promise<ConGuardado<Pendiente | ResultadoExportacion>>;
    (clave: string, venta: Venta, opciones?: WriteOptions): Promise<ConGuardado<Pendiente | Resultado>>;
  };
  /** En el orden en que se cargaron. */
  readonly listar: () => Promise<readonly VentaDeLaCola[]>;
  /** Las que quedaron en duda o no salieron. Las rechazadas no: hay que corregirlas. */
  readonly reintentar: (opciones?: WriteOptions) => Promise<ReadonlyMap<string, ResultadoDeCola>>;
  /** Reintenta cada tanto, mientras el programa siga abierto. Devuelve cómo pararlo. */
  readonly reintentarCada: (opciones: OpcionesReintento) => () => void;
}

/** Lo que se guarda, en JSON. `resultado` va solo si está aprobada. */
interface Entry {
  readonly estado: ResultadoDeCola['estado'];
  readonly intento?: Intento | undefined;
  readonly mensaje?: string | undefined;
  readonly resultado?: Resultado | undefined;
  readonly serie: string;
  readonly venta: VentaDeCola;
}

/** Cuántas veces cambia de número en una llamada, porque otro programa le ganó el que seguía. */
const MAX_RENEWALS = 4;
const MINUTE_MS = 60_000;
const MAX_MINUTES = 24 * 60;

const unsaved = (error: unknown): ArcaError =>
  error instanceof ArcaError
    ? error
    : new ArcaError('VENTAS_SIN_GUARDAR', 'Falló el guardado de la cola: el motivo está en `cause`.', {
        causa: error,
        enviado: false,
      });

/** Igual aunque los datos vengan en otro orden. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, child: unknown) =>
    typeof child === 'object' && child !== null && !Array.isArray(child)
      ? Object.fromEntries(Object.entries(child).toSorted(([left], [right]) => (left < right ? -1 : 1)))
      : child,
  );

const isEntry = (value: unknown): value is Entry =>
  typeof value === 'object' && value !== null && 'estado' in value && 'serie' in value && 'venta' in value;

const isExport = (venta: VentaDeCola): venta is VentaExportacion => 'exporta' in venta;

export function createQueue(
  servicios: Pick<ArcaServices, 'wsfe' | 'wsfex'>,
  owner: { readonly cuit: string; readonly key: string },
  store: GuardadoVentas,
): Cola {
  const channels = { exports: exportChannel(servicios, owner), invoices: invoiceChannel(servicios, owner) };
  /** Cada canal recibe solo sus ventas: se elige con la misma pregunta. */
  const channelOf = (venta: VentaDeCola): Channel<VentaDeCola, Resultado> =>
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- lo dice el comentario
    (isExport(venta) ? channels.exports : channels.invoices) as unknown as Channel<VentaDeCola, Resultado>;
  const serieOf = (venta: VentaDeCola): string => {
    const { puntoVenta, tipo } = channelOf(venta).prepare(venta);

    return `${puntoVenta}-${tipo}`;
  };
  // El mismo guardado puede tener ventas de otro CUIT, o de testing.
  const prefix = `${owner.key}|`;

  const guarded = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      throw unsaved(error);
    }
  };
  const save = async (clave: string, entry: Entry): Promise<void> =>
    guarded(store.guardar(prefix + clave, JSON.stringify(entry)));
  const parse = (clave: string, texto: string): Entry => {
    try {
      const value: unknown = JSON.parse(texto);

      if (isEntry(value)) return value;
    } catch {
      // Se dice abajo.
    }

    throw new ArcaError('VENTAS_SIN_GUARDAR', `No se puede leer lo guardado de la venta ${clave}.`, { enviado: false });
  };
  const read = async (clave: string): Promise<Entry | undefined> => {
    const texto = await guarded(store.leer(prefix + clave));

    return texto === undefined ? undefined : parse(clave, texto);
  };
  const list = async (): Promise<ReadonlyArray<Entry & { readonly clave: string }>> =>
    (await guarded(store.listar()))
      .filter(({ clave }) => clave.startsWith(prefix))
      .map(({ clave, texto }) => ({ clave: clave.slice(prefix.length), texto }))
      .map(({ clave, texto }) => ({ ...parse(clave, texto), clave }));

  /**
   * Si ese intento ya es de otra venta de la cola. Dos iguales no se distinguen en ARCA: sin esto, las dos tomarían el
   * mismo comprobante por propio.
   */
  const isClaimed = async (clave: string, { intento, serie, venta }: Entry): Promise<boolean> =>
    (await list()).some(
      (other) =>
        other.clave !== clave &&
        other.estado === 'aprobado' &&
        isExport(other.venta) === isExport(venta) &&
        (intento?.id === undefined
          ? other.serie === serie && other.intento?.numero === intento?.numero
          : other.intento?.id === intento.id),
    );

  /** Adentro del turno. Lo que lanza, lanza antes de mandar nada. */
  async function settle(clave: string, stored: Entry, options: WriteOptions): Promise<ResultadoDeCola> {
    const { venta } = stored;
    const channel = channelOf(venta);
    let entry = stored;
    let result: Pendiente | Resultado | undefined;

    for (let renewals = 0; !result && renewals <= MAX_RENEWALS; renewals += 1) {
      const { intento } = entry;

      try {
        const seen = intento
          ? (await isClaimed(clave, entry))
            ? 'renovar'
            : await channel.check(venta, intento)
          : 'libre';
        const step =
          seen === 'libre'
            ? await channel.send(venta, options, intento, async (next) => {
                entry = { ...entry, estado: 'dudoso', intento: next };
                await save(clave, entry);
              })
            : seen;

        if (step === 'renovar') {
          entry = { ...entry, intento: undefined };
        } else {
          result = step;
        }
      } catch (reason) {
        const error = toArcaError(reason, true);
        // Si ya se había mandado, que ahora falle no dice que no haya salido.
        const doubtful = intento ?? (error.enviado ? entry.intento : undefined);

        result = doubtful ? channel.doubt(venta, doubtful, error) : { error, estado: 'pendiente' };

        if (!doubtful) entry = { ...entry, intento: undefined };
      }
    }

    result ??= {
      error: new ArcaError(
        'ERROR_ARCA',
        'Otro programa está usando el mismo punto de venta: no se consiguió un número.',
        {
          enviado: false,
        },
      ),
      estado: 'pendiente',
    };

    const message =
      result.estado === 'aprobado'
        ? undefined
        : result.estado === 'rechazado'
          ? result.motivos.map(({ codigo, mensaje }) => `${codigo} ${mensaje}`).join('; ')
          : result.error.message;

    try {
      await save(clave, {
        ...entry,
        estado: result.estado,
        mensaje: message,
        resultado: result.estado === 'aprobado' ? result : undefined,
      });
    } catch (error) {
      return { ...result, sinGuardar: toArcaError(error, false) };
    }

    return result;
  }

  const inTurn = async <T>(task: () => Promise<T>): Promise<T> => {
    let done: { readonly value: T } | undefined;

    try {
      return await store.exclusivo(async () => {
        const value = await task();

        done = { value };

        return value;
      });
    } catch (error) {
      // Falló al soltar el turno, con todo hecho: un error diría que no se mandó nada.
      if (done) return done.value;

      throw unsaved(error);
    }
  };

  const emitir = async (clave: string, venta: VentaDeCola, opciones: WriteOptions = {}): Promise<ResultadoDeCola> => {
    if (!clave) throw new ArcaError('ENTRADA_INVALIDA', 'Falta la clave de la venta.', { enviado: false });

    const serie = serieOf(venta);

    return inTurn(async () => {
      const stored = await read(clave);

      if (stored && stored.estado !== 'rechazado') {
        if (canonical(stored.venta) !== canonical(venta)) {
          throw new ArcaError('VENTA_DISTINTA', 'Esa clave ya la tiene otra venta. No se mandó nada.', {
            enviado: false,
          });
        }

        return stored.resultado ?? settle(clave, stored, opciones);
      }

      const entry: Entry = { estado: 'pendiente', serie, venta };

      await save(clave, entry);

      return settle(clave, entry, opciones);
    });
  };

  const reintentar: Cola['reintentar'] = async (opciones = {}) => {
    const results = new Map<string, ResultadoDeCola>();

    for (const { clave } of (await list()).filter(({ estado }) => estado === 'dudoso' || estado === 'pendiente')) {
      // Un turno por venta: mientras tanto otra puede salir, y esta la pudo resolver otro programa.
      const result = await inTurn(async () => {
        const entry = await read(clave);

        return entry?.estado === 'dudoso' || entry?.estado === 'pendiente' ? settle(clave, entry, opciones) : undefined;
      });

      if (result) results.set(clave, result);

      // Sin internet, las demás tampoco salen.
      if (result?.estado === 'pendiente' && result.error.codigo === 'SIN_CONEXION') break;
    }

    return results;
  };

  return {
    descartar: async (clave) => inTurn(async () => store.borrar(prefix + clave)),
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- el canal devuelve el resultado de su venta
    emitir: emitir as Cola['emitir'],
    listar: async () =>
      (await list()).map(({ clave, estado, intento, mensaje, venta }) => ({
        clave,
        estado,
        ...(mensaje === undefined ? {} : { mensaje }),
        ...(intento ? { numero: intento.numero } : {}),
        venta,
      })),
    reintentar,
    reintentarCada: ({ alFallar, alTerminar, minutos }) => {
      if (!(minutos > 0 && minutos <= MAX_MINUTES)) {
        throw new ArcaError('ENTRADA_INVALIDA', `Los minutos van de más de 0 a ${MAX_MINUTES}.`, { enviado: false });
      }

      let isRunning = false;
      const round = async (): Promise<void> => {
        if (isRunning) return;

        isRunning = true;

        try {
          const results = await reintentar();

          if (results.size > 0) alTerminar?.(results);
        } catch (error) {
          alFallar?.(error);
        } finally {
          isRunning = false;
        }
      };
      const timer = setInterval(() => void round(), minutos * MINUTE_MS);

      timer.unref();

      return () => {
        clearInterval(timer);
      };
    },
  };
}
