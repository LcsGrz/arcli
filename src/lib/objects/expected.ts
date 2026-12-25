/**
 * Un dato que no puede faltar por cómo está armado el código, aunque el tipo diga que sí. Si falta, es un error de
 * ARCLI y dice cuál es, en vez de seguir con `undefined`. No es para lo que escribe la persona ni para lo que contesta
 * ARCA: eso se valida con su mensaje.
 */
export function expected<T>(value: T, what: string): NonNullable<T> {
  if (value === undefined || value === null) {
    throw new Error(`Error interno de ARCLI: falta ${what}.`);
  }

  return value;
}
