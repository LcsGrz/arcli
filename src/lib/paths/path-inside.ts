import nodePath, { type PlatformPath } from 'node:path';

/**
 * La ruta de `path` desde `folder` si está adentro; `undefined` si está afuera (también en otra unidad de Windows) o es
 * la carpeta misma. `path` y `folder` son absolutas; en Windows no distingue mayúsculas, como el sistema.
 */
export function pathInside(folder: string, path: string, platformPath: PlatformPath = nodePath): string | undefined {
  const fromFolder = platformPath.relative(folder, path);
  const isOutside =
    fromFolder === '..' || fromFolder.startsWith(`..${platformPath.sep}`) || platformPath.isAbsolute(fromFolder);

  return fromFolder && !isOutside ? fromFolder : undefined;
}
