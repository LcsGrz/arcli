/**
 * Una consulta que se hace una vez: los pedidos simultaneos la comparten y los siguientes toman su respuesta. Un error no
 * se guarda: el pedido siguiente vuelve a consultar.
 */
export function onceUntilFailure<T>(query: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;

  return () => {
    pending ??= query().catch((error: unknown) => {
      pending = undefined;

      throw error;
    });

    return pending;
  };
}
