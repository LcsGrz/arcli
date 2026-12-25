import type { ArcaServices } from '../../arca/services/index.js';
import type { QueryOptions, WriteOptions } from '../../arca/services/operation.js';
import { ArcaError, isNotAuthorizedCuit } from '../../arca/transport/errors.js';
import { fromArcaDate } from '../validation/dates.js';

import type { Prepared } from './mapping.js';
import type { Motivo, Resultado, ResultadoLote } from './types.js';

/** ARCA falló por adentro: no dice si emitió (500 aplicación, 501 base de datos, 502 transacción activa). */
export const INTERNAL_ERRORS: ReadonlySet<number> = new Set([500, 501, 502]);

export type Wsfe = Pick<ArcaServices['wsfe'], 'FECAESolicitar' | 'FECompTotXRequest' | 'FECompUltimoAutorizado'>;
type Answer = NonNullable<Awaited<ReturnType<Wsfe['FECAESolicitar']>>['FECAESolicitarResult']>;
type AnswerDetail = NonNullable<Answer['FeDetResp']>['FECAEDetResponse'][number];

export function toMotivos(
  rows: readonly { readonly Code?: number | undefined; readonly Msg?: string | undefined }[] = [],
): readonly Motivo[] {
  return rows.map(({ Code = 0, Msg = '' }) => ({ codigo: Code, mensaje: Msg }));
}

/** Una consulta que ARCA contestó con un error. */
export function assertNoErrors(motivos: readonly Motivo[]): void {
  if (motivos.length > 0) {
    const detail = motivos.map(({ codigo, mensaje }) => `${codigo} ${mensaje}`).join('; ');

    if (motivos.some(({ mensaje }) => isNotAuthorizedCuit(mensaje))) {
      throw new ArcaError(
        'CUIT_NO_AUTORIZADO',
        `Ese CUIT no autorizó a este certificado a usar el servicio en su nombre. ARCA contestó: ${detail}`,
        { enviado: true },
      );
    }

    throw new ArcaError('ERROR_ARCA', `ARCA contestó con un error: ${detail}`, { enviado: true });
  }
}

export const toArcaError = (error: unknown, enviado: boolean): ArcaError =>
  error instanceof ArcaError
    ? error
    : new ArcaError('ERROR_INESPERADO', 'Falló algo que no es de ARCA: está en `cause`.', { causa: error, enviado });

/** Antes de emitir solo hubo consultas: en su error, `enviado` diría que el comprobante pudo salir. */
export async function beforeIssuing<T>(query: Promise<T>): Promise<T> {
  try {
    return await query;
  } catch (reason) {
    const error = toArcaError(reason, false);

    if (!error.enviado) {
      throw error;
    }

    throw new ArcaError(error.codigo, error.message, {
      causa: error.cause,
      enviado: false,
      estadoHttp: error.estadoHttp,
      ...(error.falla ? { falla: error.falla } : {}),
    });
  }
}

/** La última emisión de cada cola, en todo el programa: dos a la vez pedirían el mismo número. */
const queues = new Map<string, Promise<unknown>>();

/** Cuántas emisiones quedaron en duda en cada cola. */
const doubts = new Map<string, number>();

export function markDoubt(key: string): void {
  doubts.set(key, (doubts.get(key) ?? 0) + 1);
}

/**
 * Lo que ya esperaba cuando una anterior quedó en duda no sale: tomaría el mismo número si aquella no llegó, y al
 * consultarlo parecería que sí. La persona que la pidió todavía no tuvo cómo saberlo.
 */
export async function inQueue<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const seen = doubts.get(key);
  const guarded = async (): Promise<T> => {
    if (doubts.get(key) !== seen) {
      throw new ArcaError(
        'ANTERIOR_DUDOSO',
        'No se mandó: una emisión anterior de la misma cola quedó en duda. Consultala antes de seguir.',
        { enviado: false },
      );
    }

    return task();
  };
  const current = previous.then(guarded, guarded);

  queues.set(key, current);

  try {
    return await current;
  } finally {
    if (queues.get(key) === current) {
      queues.delete(key);
    }
  }
}

export async function lastNumber(
  wsfe: Pick<Wsfe, 'FECompUltimoAutorizado'>,
  PtoVta: number,
  CbteTipo: number,
  options: QueryOptions = {},
): Promise<number> {
  const { FECompUltimoAutorizadoResult: result } = await wsfe.FECompUltimoAutorizado({ CbteTipo, PtoVta }, options);

  assertNoErrors(toMotivos(result?.Errors?.Err));

  if (result?.CbteNro === undefined) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA no dijo cuál es el último número.', { enviado: true });
  }

  return result.CbteNro;
}

/**
 * Se emitió si y solo si hay CAE. Es un rechazo si ARCA lo dice, o si no hay resultado y sí un error que no es interno.
 * Todo lo demás es dudoso.
 */
function readOutcome(
  detail: AnswerDetail | undefined,
  answer: Answer | undefined,
):
  | {
      readonly cae: string;
      readonly estado: 'aprobado';
      readonly observaciones: readonly Motivo[];
      readonly vencimientoCae?: string;
    }
  | { readonly error: ArcaError; readonly estado: 'dudoso' }
  | { readonly estado: 'rechazado'; readonly motivos: readonly Motivo[] } {
  const observations = toMotivos(detail?.Observaciones?.Obs);
  const errors = toMotivos(answer?.Errors?.Err);
  const result = detail?.Resultado?.trim() || answer?.FeCabResp?.Resultado?.trim() || undefined;
  const cae = /[1-9]/.test(detail?.CAE ?? '') ? detail?.CAE?.trim() : undefined;
  const isRejection = errors.some(({ codigo }) => codigo !== 0 && !INTERNAL_ERRORS.has(codigo));

  if (cae === undefined && (result === 'R' || (result === undefined && isRejection))) {
    return { estado: 'rechazado', motivos: [...errors, ...observations] };
  }

  if (cae !== undefined && result !== 'R') {
    const expiration = fromArcaDate(detail?.CAEFchVto);

    return {
      cae,
      estado: 'aprobado',
      observaciones: [...errors, ...observations],
      ...(expiration === undefined ? {} : { vencimientoCae: expiration }),
    };
  }

  const reasons = errors.map(({ codigo, mensaje }) => ` ${codigo} ${mensaje}`).join(';');

  return {
    error: new ArcaError(
      'RESPUESTA_ILEGIBLE',
      `ARCA contestó sin decir si emitió el comprobante.${reasons ? ` Errores:${reasons}.` : ''}`,
      { enviado: true },
    ),
    estado: 'dudoso',
  };
}

/** Para repetir uno en duda con su número, y para guardar el número antes de mandarlo. */
export interface Attempt<Request> {
  readonly beforeSending?: (request: Request) => Promise<void>;
  readonly request?: Request | undefined;
}

/** Manda juntos comprobantes del mismo punto de venta y tipo, con los números que siguen. No reintenta nada. */
async function send(
  wsfe: Wsfe,
  key: string,
  vouchers: readonly [Prepared, ...Prepared[]],
  options: WriteOptions,
  { beforeSending, request }: Attempt<number> = {},
): Promise<readonly Resultado[]> {
  const { puntoVenta, tipo } = vouchers[0].comprobante;
  const last = request === undefined ? await beforeIssuing(lastNumber(wsfe, puntoVenta, tipo)) : request - 1;

  if (beforeSending) await beforeIssuing(beforeSending(last + 1));

  const numbered = vouchers.map(({ comprobante, detail, importes }, index) => {
    const numero = last + 1 + index;

    return { base: { comprobante: { ...comprobante, numero }, importes, numero }, detail };
  });
  let answer: Answer | undefined;

  try {
    ({ FECAESolicitarResult: answer } = await wsfe.FECAESolicitar(
      {
        FeCAEReq: {
          FeCabReq: { CantReg: numbered.length, CbteTipo: tipo, PtoVta: puntoVenta },
          FeDetReq: {
            FECAEDetRequest: numbered.map(({ base, detail }) => ({
              ...detail,
              CbteDesde: base.numero,
              CbteHasta: base.numero,
            })),
          },
        },
      },
      options,
    ));
  } catch (error) {
    // Uno que no es del SDK no dice si salió: se toma por dudoso.
    const known = toArcaError(error, true);

    if (!known.enviado) {
      throw known;
    }

    markDoubt(key);

    return numbered.map(({ base }) => ({ ...base, error: known, estado: 'dudoso' }));
  }

  const details = answer?.FeDetResp?.FECAEDetResponse ?? [];

  const results = numbered.map(({ base }): Resultado => ({
    ...base,
    ...readOutcome(
      details.find(({ CbteDesde }) => CbteDesde === base.numero),
      answer,
    ),
  }));

  if (results.some(({ estado }) => estado === 'dudoso')) {
    markDoubt(key);
  }

  return results;
}

/** `owner` separa las colas de cada CUIT y entorno. */
const queueKey = (owner: string, { comprobante }: Prepared): string =>
  `${owner}|${comprobante.puntoVenta}|${comprobante.tipo}`;

export async function issue(
  wsfe: Wsfe,
  owner: string,
  voucher: Prepared,
  options: WriteOptions,
  attempt?: Attempt<number>,
): Promise<Resultado> {
  const key = queueKey(owner, voucher);
  const [result] = await inQueue(key, async () => send(wsfe, key, [voucher], options, attempt));

  if (!result) {
    throw new Error('Falta el resultado de la emisión.');
  }

  return result;
}

async function maximumPerRequest(wsfe: Wsfe): Promise<number> {
  const { FECompTotXRequestResult: result } = await wsfe.FECompTotXRequest();

  assertNoErrors(toMotivos(result?.Errors?.Err));

  if (!result?.RegXReq || result.RegXReq < 1) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA no dijo cuántos comprobantes acepta por pedido.', {
      enviado: true,
    });
  }

  return result.RegXReq;
}

/**
 * Los resultados, en el orden en que vinieron. Lo que corta un pedido, corta los que faltan de ese punto de venta y
 * tipo: seguir después de uno dudoso podría repetir números, y perder lo ya emitido por un error sería peor.
 */
export async function issueBatch(
  wsfe: Wsfe,
  owner: string,
  vouchers: readonly Prepared[],
  options: WriteOptions,
): Promise<readonly ResultadoLote[]> {
  const maximum = vouchers.length > 1 ? await beforeIssuing(maximumPerRequest(wsfe)) : 1;
  const groups = Map.groupBy(vouchers.entries(), ([, voucher]) => queueKey(owner, voucher));
  const results = new Map<number, ResultadoLote>();

  await Promise.all(
    [...groups].map(async ([key, group]) => {
      let stopped: ArcaError | undefined;

      try {
        await inQueue(key, async () => {
          for (let start = 0; start < group.length && !stopped; start += maximum) {
            const [first, ...rest] = group.slice(start, start + maximum);

            if (!first) {
              break;
            }

            const sent = await send(wsfe, key, [first[1], ...rest.map(([, voucher]) => voucher)], options);

            [first, ...rest].forEach(([index], position) => {
              const result = sent[position];

              if (result) results.set(index, result);
              if (result?.estado === 'dudoso') stopped = result.error;
            });
          }
        });
      } catch (error) {
        // Nunca sale de acá: se llevaría lo que ya se emitió, de esta serie y de las demás.
        stopped = toArcaError(error, false);
      }

      for (const [index] of group) {
        if (stopped && !results.has(index)) {
          results.set(index, { error: notSent(stopped), estado: 'sin enviar' });
        }
      }
    }),
  );

  return vouchers.map((_voucher, index) => {
    const result = results.get(index);

    if (!result) {
      throw new Error('Falta el resultado de un comprobante del lote.');
    }

    return result;
  });
}

/** El mismo error, visto desde uno que no salió. */
function notSent(error: ArcaError): ArcaError {
  return error.enviado
    ? new ArcaError(error.codigo, `No se mandó, porque uno anterior quedó en duda: ${error.message}`, {
        causa: error,
        enviado: false,
      })
    : error;
}
