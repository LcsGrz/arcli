import { homedir } from 'node:os';
import { basename, dirname, sep } from 'node:path';

/**
 * La ruta sin la carpeta del usuario, para que no quede en capturas ni logs: `.../<carpeta>/<archivo>`. Con `depth`
 * se muestran mas tramos, por ejemplo `.../arcli/certificados/<CUIT>` con 3.
 */
export function maskPath(filePath: string, depth = 2): string {
  const normalizedPath = filePath.trim();

  if (!normalizedPath) {
    return filePath;
  }

  const segments: string[] = [];
  let current = normalizedPath;

  while (segments.length < depth) {
    const segment = basename(current);
    const parent = dirname(current);

    if (!segment || segment === '.' || parent === current) {
      break;
    }

    segments.unshift(segment);
    current = parent;
  }

  return segments.length === 0 ? normalizedPath : `.../${segments.join('/')}`;
}

/**
 * Como `maskPath`, pero desde la carpeta `arcli` si la ruta esta adentro (`.../arcli/certificados/<CUIT>/x.crt`,
 * `.../arcli/tickets`): asi todas las rutas de arcli se leen igual. Fuera de esa carpeta, `maskPath`.
 */
export function shortenPath(filePath: string): string {
  const segments = filePath.trim().split(/[\\/]+/);
  const arcliIndex = segments.lastIndexOf('arcli');

  return arcliIndex > 0 ? `.../${segments.slice(arcliIndex).join('/')}` : maskPath(filePath);
}

/** La ruta entera, para poder abrirla, con la carpeta del usuario como `~`. */
export function tildePath(filePath: string, home = homedir()): string {
  return filePath.startsWith(`${home}${sep}`) ? `~${filePath.slice(home.length)}` : filePath;
}
