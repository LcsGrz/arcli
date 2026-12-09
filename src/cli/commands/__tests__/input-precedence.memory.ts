/**
 * El `--cargar` de las propiedades de precedencia, sin pasar por el disco. Cientos de corridas por test escribían cada
 * una su archivo: con el disco ocupado por otros procesos (varios agentes o el runner de CI), cada escritura llegó a
 * tardar 25 ms y la propiedad se pasaba del tiempo (7,4 s de 7,7 s escribiendo, 8/12). Lo que se prueba ahí es la
 * precedencia, no la lectura: leer `--cargar` de verdad lo siguen probando los tests de ejemplo.
 *
 * Sin imports: lo usa el `vi.mock` de `read-json-file` de cada archivo de tests, antes de que cargue lo demás.
 */
export const jsonInMemory = new Map<string, string>();

/** Una ruta que no existe en el disco: si el mock no está, `readJsonFile` falla en vez de leer otro archivo. */
export const IN_MEMORY_PATH = '<en memoria>/comprobante.json';

/**
 * Para `vi.mock('../../../services/files/read-json-file', ...)`: lee de `jsonInMemory` la ruta en memoria y el resto,
 * del disco como siempre.
 */
export async function readJsonFileWithMemory(
  importOriginal: () => Promise<typeof import('../../../services/files/read-json-file')>,
): Promise<typeof import('../../../services/files/read-json-file')> {
  const actual = await importOriginal();

  return {
    ...actual,
    readJsonFile: <T>(path: string): T => {
      const text = jsonInMemory.get(path);

      return text === undefined ? actual.readJsonFile<T>(path) : (JSON.parse(text) as T);
    },
  };
}
