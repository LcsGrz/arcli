/**
 * Lo que el núcleo lee de los archivos que indica quien usa el CLI (certificados, claves, logo). El núcleo
 * no importa `node:fs`: lo recibe como dependencia y la app pasa el adaptador de `src/services/files`.
 */
export interface LocalFiles {
  exists(path: string): boolean;
  /**
   * Los permisos POSIX (`mode & 0o777`) de un archivo común. Sin definir en Windows, donde no aplican, si la ruta no
   * es un archivo o si no se puede leer: quien pregunta no avisa.
   */
  permissions?(path: string): number | undefined;
  /** El contenido tal cual. Si no se puede leer, tira el error del sistema con la ruta del archivo. */
  readBytes(path: string): Uint8Array;
  /** El contenido en UTF-8. Si no se puede leer, tira el error del sistema con la ruta del archivo. */
  readText(path: string): string;
}
