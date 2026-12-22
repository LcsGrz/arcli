/** El error de un comando o de un flujo que ya se mostró: falta solo salir con 1, o volver al menú. */
export class ReportedError extends Error {
  public readonly exitCode = 1;

  public constructor(cause: unknown) {
    super('El error ya se mostró.', { cause });
    this.name = 'ReportedError';
  }
}
