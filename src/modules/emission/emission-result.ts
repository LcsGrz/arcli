/** Lo que devuelve una emisión, igual en A, B, C, FCE y la E. Leer la respuesta de ARCA es de cada servicio. */

/** Por que rechazo ARCA, para guardarlo: el primer codigo y todos los motivos. */
export interface EmissionRejection {
  readonly codigo?: string;
  readonly texto: string;
}

/** La respuesta de ARCA ya leída. `Item`: la forma de sus errores y eventos, que es de cada servicio. */
export interface EmissionResponse<Item> {
  /** El numero que informo ARCA, si lo informo. Se lee al pedirlo: ver `AuthorizationAnswer`. */
  readonly arcaNumber?: number;
  readonly cae: string | null;
  readonly caeVencimiento: string | null;
  readonly errors: readonly Item[];
  readonly events: readonly Item[];
  readonly observacion: string | null;
  readonly observaciones: readonly string[];
  readonly raw: unknown;
  /** Por qué lo rechazó ARCA, para guardarlo. Solo en un rechazo. */
  readonly rejection?: EmissionRejection;
  readonly resultado: string | null;
  readonly status: 'aprobado' | 'observado' | 'previsualizacion' | 'rechazado';
  readonly suggestions: readonly string[];
}

export function createDryRunResponse(): EmissionResponse<never> {
  return {
    cae: null,
    caeVencimiento: null,
    errors: [],
    events: [],
    observacion: null,
    observaciones: [],
    raw: null,
    resultado: null,
    // Sin emision no hay resultado de ARCA: `estado` lo dice, en lugar de un "observado" que no paso.
    status: 'previsualizacion',
    suggestions: [],
  };
}

/**
 * Lo que va en `--bruto`: lo que contesto ARCA o, si no hay respuesta, por que: no se emitio, o se confirmo consultando
 * el numero.
 */
export function rawResponseOrNotice({
  dryRun,
  response,
}: {
  readonly dryRun: boolean;
  readonly response: Pick<EmissionResponse<unknown>, 'raw'>;
}): unknown {
  return (
    response.raw ?? {
      mensaje: dryRun
        ? 'Sin emisión real. Usá `--emitir` para obtener una respuesta de ARCA.'
        : 'La respuesta de ARCA a la emisión no llegó completa: el CAE sale de consultar el número.',
    }
  );
}
