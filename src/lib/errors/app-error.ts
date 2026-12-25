import type { ErrorCode } from './error-codes';
import type { InputIssue } from './input-issue';

export const HELP_SUGGESTION = 'Usá `arcli ayuda` o `arcli <comando> --ayuda` para ver comandos y opciones.';

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly details?: Record<string, unknown>;
  /** Con qué sale el proceso, si no es 1. */
  public readonly exitCode?: number;
  /** Que hacer ahora; sale como "Sugerencia" en texto y `sugerencia` en JSON. */
  public readonly suggestion?: string;
  /** Algo mas para quien lo lee en la pantalla, despues de la sugerencia. No sale en el JSON. */
  public readonly screenNote?: string;

  public constructor(
    message: string,
    options: {
      cause?: unknown;
      code: ErrorCode;
      details?: Record<string, unknown>;
      exitCode?: number;
      screenNote?: string;
      suggestion?: string;
    },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = options.code;
    this.details = options.details;
    this.exitCode = options.exitCode;
    this.screenNote = options.screenNote;
    this.suggestion = options.suggestion;
  }
}

/**
 * Un error de entrada con el mensaje y la sugerencia del dominio y, en `issues`, los problemas del esquema tal como
 * salian antes en `detalles` del `--json`: el texto puede mejorar sin cambiar esa forma, que es contrato.
 */
export class InputIssuesError extends AppError {
  public readonly issues: readonly InputIssue[];

  public constructor(message: string, issues: readonly InputIssue[], suggestion?: string) {
    super(message, { code: 'INPUT_VALIDATION_ERROR', suggestion });
    this.name = 'InputIssuesError';
    this.issues = issues;
  }
}

export class ConfigurationError extends AppError {
  public constructor(message: string, details?: Record<string, unknown>, suggestion?: string) {
    super(message, {
      code: 'CONFIGURATION_ERROR',
      details,
      suggestion,
    });
    this.name = 'ConfigurationError';
  }
}

export class InputValidationError extends AppError {
  /** `cause`: la falla que impidio completar la entrada (el padron o el asociado, si ARCA no contesta). */
  public constructor(message: string, details?: Record<string, unknown>, suggestion?: string, cause?: unknown) {
    super(message, {
      cause,
      code: 'INPUT_VALIDATION_ERROR',
      details,
      suggestion,
    });
    this.name = 'InputValidationError';
  }
}
