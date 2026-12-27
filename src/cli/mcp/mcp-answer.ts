import { z } from 'zod';

import { isUnreachableError } from '../../lib/errors/connection-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { issuerFlagReplacer } from '../../lib/shell/issuer-flag';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import type { ScriptResult } from '../../services/process/run-node-script';

import type { ArcliCall } from './mcp-tool';
import { text, withoutPrivateData } from './shown-fields';

/** Lo que se le contesta al programa de IA: un objeto en JSON, siempre con su entorno. */
export type McpAnswer = {
  content: Array<{ text: string; type: 'text' }>;
  isError?: true;
};

export const answer = (data: object, isError?: true): McpAnswer => ({
  content: [{ text: JSON.stringify(data, issuerFlagReplacer), type: 'text' }],
  ...(isError ? { isError } : {}),
});

/**
 * Los errores cuyo texto sale: los que pueden dar las herramientas. De uno que no está sale solo el código. En
 * `CLIENT_NOT_FOUND` y `CLIENT_ALREADY_EXISTS` la sugerencia nombra a otros clientes.
 */
const SHOWN_ERRORS: Partial<Record<ErrorCode, 'sin-sugerencia' | 'todo'>> = {
  ARCA_EXPORT_ERROR: 'todo',
  ARCA_LAST_VOUCHER_ERROR: 'todo',
  ARCA_PARAMETERS_ERROR: 'todo',
  ARCA_QUOTATION_ERROR: 'todo',
  ARCA_UNAVAILABLE: 'todo',
  ARCA_VOUCHER_QUERY_ERROR: 'todo',
  CERTIFICATE_CUIT_MISMATCH: 'todo',
  CERTIFICATE_EXPIRED: 'todo',
  CERTIFICATE_INVALID: 'todo',
  CERTIFICATE_KEY_MISMATCH: 'todo',
  CLIENT_ALREADY_EXISTS: 'sin-sugerencia',
  CLIENT_CHANGED: 'todo',
  CLIENT_NOT_FOUND: 'sin-sugerencia',
  CONFIGURATION_ERROR: 'todo',
  FCE_OBLIGATION_ERROR: 'todo',
  FCE_SERVICE_NOT_AUTHORIZED: 'todo',
  INPUT_VALIDATION_ERROR: 'todo',
  ITEM_ALREADY_EXISTS: 'todo',
  ITEM_CHANGED: 'todo',
  ITEM_NOT_FOUND: 'todo',
  LOCAL_DATA_ERROR: 'todo',
  PADRON_SERVICE_NOT_AUTHORIZED: 'todo',
  TAXPAYER_NOT_FOUND: 'todo',
  TRANSIENT_ERROR: 'todo',
  UNEXPECTED_ERROR: 'todo',
  VOUCHER_NOT_FOUND: 'todo',
  WSFEX_SERVICE_NOT_AUTHORIZED: 'todo',
  WSFE_SERVICE_NOT_AUTHORIZED: 'todo',
};

/** Dónde corre la persona un comando que se le pasa. En Windows las comillas son las de PowerShell: en `cmd`, un `&` de un nombre correría otra cosa. */
export const personTerminal = () => (process.platform === 'win32' ? 'PowerShell (no en cmd)' : 'su terminal');

const HIDDEN_ERROR = 'ARCLI no pudo contestar. El detalle se ve corriendo el comando en la terminal.';

const fieldProblems = z.array(
  z.object({ mensaje: z.string().transform(withoutPrivateData), ruta: z.array(z.string()) }),
);

const cliError = z.object({ codigo: z.string(), detalles: z.unknown().optional(), error: text, sugerencia: text });

/** Un error con el contrato de siempre: `codigo`, `error` y `sugerencia`; y `campos`, si los datos están mal. */
export function errorAnswer(error: unknown, entorno?: ArcliEnvironment, extra: object = {}): McpAnswer {
  const { data } = cliError.safeParse(error);
  const shown = data && SHOWN_ERRORS[data.codigo as ErrorCode];
  // Los del esquema del comprobante, que el texto no nombra.
  const { data: campos } = fieldProblems.safeParse(data?.detalles);

  return answer(
    {
      codigo: data?.codigo ?? ('UNEXPECTED_ERROR' satisfies ErrorCode),
      error: shown ? data.error : HIDDEN_ERROR,
      sugerencia: shown === 'todo' ? data?.sugerencia : null,
      ...(shown && campos ? { campos } : {}),
      ...(entorno ? { entorno } : {}),
      ...extra,
    },
    true,
  );
}

/**
 * Un error que pudo ser después de mandarlo, o de guardarlo. Los demás son de antes, y el de la llamada que emite sale siempre
 * como `EMISSION_UNCERTAIN`: por eso, si se cortó la conexión con otro código, tampoco se mandó.
 */
export const maybeSent = ({ codigo, error }: { readonly codigo: string; readonly error?: string | null }): boolean =>
  (['OUTPUT_WRITE_ERROR', 'UNEXPECTED_ERROR'] satisfies ErrorCode[] as string[]).includes(codigo) &&
  !isUnreachableError(new Error(error ?? ''));

/** El JSON de una salida, o `undefined`. En stderr puede venir un aviso en texto antes del error. */
export function readJson(output: string): unknown {
  const start = output.search(/^\{/m);

  try {
    return JSON.parse(output.slice(Math.max(start, 0)));
  } catch {
    return undefined;
  }
}

/** El comando que se corrió para mirar algo falló: ya trae lo que hay que contestar. */
export class CommandFailure extends Error {
  public constructor(public readonly failure: McpAnswer) {
    super('El comando falló.');
  }
}

/** Los datos que contestó el comando, solo con los campos de `shown`. Si falló, `CommandFailure`. */
export function commandData<Shown extends object>(
  { answersOnFailure, environment, shown }: ArcliCall<Shown>,
  { code, stderr, stdout }: ScriptResult,
): Shown {
  const { data } = shown.safeParse(readJson(stdout));

  if (code !== 0 && !(answersOnFailure && data)) {
    throw new CommandFailure(errorAnswer(readJson(stderr), environment));
  }

  // Una respuesta con otra forma no sale: puede traer algo que no está en la lista.
  if (!data) {
    throw new CommandFailure(errorAnswer(undefined, environment));
  }

  return data;
}

/** Lo que contestó el comando, con su entorno. */
export function commandAnswer(call: ArcliCall, result: ScriptResult): McpAnswer {
  try {
    return answer({ entorno: call.environment, ...commandData(call, result) });
  } catch (error) {
    if (error instanceof CommandFailure) {
      return error.failure;
    }

    throw error;
  }
}
