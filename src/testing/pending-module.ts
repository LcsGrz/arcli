import { fileURLToPath } from 'node:url';

/**
 * Para los tests primero (`it.fails`) de un módulo que todavía no existe: lo importa si está y, si no, devuelve un
 * objeto vacío. Así el test falla por su aserción ("expected undefined to be …") y no por el import, y la suite compila.
 * Cuando el módulo exista, el test pasa a importarlo con un `import` normal y deja de usar esto.
 *
 * `url` es la ruta del módulo con su extensión, relativa al test: `new URL('../clients.presenter.ts', import.meta.url)`.
 */
export async function importPending<T extends object>(url: URL): Promise<Partial<T>> {
  try {
    return (await import(/* @vite-ignore */ fileURLToPath(url))) as Partial<T>;
  } catch (error) {
    if (isMissingModule(error)) {
      return {};
    }

    throw error;
  }
}

function isMissingModule(error: unknown): boolean {
  const { code, message = '' } = error as { readonly code?: string; readonly message?: string };

  return code === 'ERR_MODULE_NOT_FOUND' || /Failed to load url|Cannot find module|does not exist/i.test(message);
}
