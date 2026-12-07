/**
 * Una consulta que se hace una vez: los pedidos simultaneos la comparten y los siguientes toman su respuesta. Un error no
 * se guarda: el pedido siguiente vuelve a consultar. Salvo los que `keepsFailure` acepta: esos los reciben tambien los
 * pedidos siguientes, sin volver a consultar.
 */
export function onceUntilFailure<T>(
  query: () => Promise<T>,
  keepsFailure: (error: unknown) => boolean = () => false,
): () => Promise<T> {
  let pending: Promise<T> | undefined;

  return () => {
    pending ??= query().catch((error: unknown) => {
      if (!keepsFailure(error)) {
        pending = undefined;
      }

      throw error;
    });

    return pending;
  };
}
