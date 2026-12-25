import { ArcaError, type ArcaErrorCode } from './errors.js';

interface EventBase {
  /** `escritura` es lo que emite, informa o acepta algo. */
  readonly clase: 'consulta' | 'escritura' | 'login';
  readonly entorno: 'produccion' | 'testing';
  /** El mismo en el inicio y el fin de un pedido. No se repite en el programa. */
  readonly id: number;
  /** La operación de ARCA, como `FECAESolicitar`. */
  readonly operacion: string;
  readonly servicio: string;
}

/** Un pedido a ARCA que empieza o termina. No lleva el pedido, la respuesta ni la credencial. */
export type ArcaEvent =
  | (EventBase & {
      readonly duracionMs: number;
      /** Si el pedido pudo llegar a ARCA: ver `ArcaError`. */
      readonly enviado: boolean;
      /** `ok` si ARCA contestó, aunque haya rechazado el comprobante: eso viene en la respuesta. */
      readonly resultado: 'ok' | 'ERROR_INESPERADO' | ArcaErrorCode;
      readonly tipo: 'fin';
    })
  | (EventBase & { readonly tipo: 'inicio' });

export type ArcaListener = (evento: ArcaEvent) => unknown;

let lastId = 0;

/** Lo que haga quien escucha no puede frenar ni romper un pedido, tampoco si falla más tarde. */
function notify(listener: ArcaListener, event: ArcaEvent): void {
  try {
    Promise.resolve(listener(event)).catch(() => undefined);
  } catch {
    // Igual que arriba.
  }
}

/** Hace el pedido avisando cuándo empieza y cómo termina. */
export async function withEvents<T>(
  listener: ArcaListener | undefined,
  details: Omit<EventBase, 'id'>,
  request: () => Promise<T>,
): Promise<T> {
  if (!listener) {
    return request();
  }

  lastId += 1;

  const base = { ...details, id: lastId };
  const start = performance.now();
  const finish = (resultado: Extract<ArcaEvent, { tipo: 'fin' }>['resultado'], enviado: boolean): void => {
    notify(listener, {
      ...base,
      duracionMs: Math.round(performance.now() - start),
      enviado,
      resultado,
      tipo: 'fin',
    });
  };

  notify(listener, { ...base, tipo: 'inicio' });

  try {
    const answer = await request();

    finish('ok', true);

    return answer;
  } catch (error) {
    // Ante un error que no es del SDK no se sabe: se avisa lo más prudente.
    finish(
      error instanceof ArcaError ? error.codigo : 'ERROR_INESPERADO',
      !(error instanceof ArcaError) || error.enviado,
    );

    throw error;
  }
}
