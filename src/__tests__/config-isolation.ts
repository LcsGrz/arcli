import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

/** Si `path` queda dentro de `root` (o es `root`). Compara rutas, no prefijos: `/tmp/a-b` no está dentro de `/tmp/a`. */
export function isInsideDirectory(root: string, path: string): boolean {
  const fromRoot = relative(resolve(root), resolve(path));

  return fromRoot === '' || (!fromRoot.startsWith('..') && !isAbsolute(fromRoot));
}

/**
 * Lanza un error si alguna de las rutas queda fuera de `root`. El setup de los tests lo usa con la carpeta temporal
 * y las rutas de config y tickets resueltas: si un cambio (o un pool de vitest que no aplica el entorno) las manda a
 * la carpeta real, la suite falla antes de que un test la escriba (TEST-14).
 */
export function assertConfigIsolated(root: string, paths: Readonly<Record<string, string>>): void {
  const outside = Object.entries(paths).filter(([, path]) => !isInsideDirectory(root, path));

  if (outside.length > 0) {
    const list = outside.map(([name, path]) => `${name}: ${path}`).join(', ');

    throw new Error(
      `Los tests no pueden usar la config real: ${list} no está dentro de la carpeta temporal ${root}. Revisá ARCLI_CONFIG_DIR en src/__tests__/setup.ts.`,
    );
  }
}

/** Apunta la carpeta del usuario a `home`: de ahí sale la de datos de siempre, también en los procesos hijos. */
export function useTemporaryHome(home: string): void {
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = join(home, 'AppData', 'Roaming');
  process.env.XDG_CONFIG_HOME = join(home, '.config');
}

/**
 * Lanza un error si apareció la carpeta de datos de siempre dentro de `home`, el HOME temporal de los tests: algo (en
 * general un proceso hijo) abrió datos sin `ARCLI_CONFIG_DIR`, y con el HOME de quien corre la suite usaba la real.
 */
export function assertUsualDirectoryUnused(home: string): void {
  // La de macOS, la de Windows y la de Linux, como las arma `env-paths`.
  const used = [
    join(home, 'Library', 'Preferences', 'arcli'),
    join(home, 'AppData', 'Roaming', 'arcli'),
    join(home, '.config', 'arcli'),
  ].filter((path) => existsSync(path));

  if (used.length > 0) {
    throw new Error(
      `Un test usó la carpeta de datos de siempre (${used.join(', ')}): pasale ARCLI_CONFIG_DIR a lo que abre datos.`,
    );
  }
}
