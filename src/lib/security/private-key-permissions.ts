import type { LocalFiles } from '../files/local-files';
import { formatShellCommand } from '../shell/shell-argument';

/** Los permisos de grupo y otros: con alguno, la clave la puede leer (o cambiar) otro usuario de la computadora. */
const GROUP_AND_OTHERS = 0o077;

/**
 * El aviso de una clave privada que no es solo del dueño, con el `chmod 600` para arreglarlo. Lo usan `config revisar`
 * y `config establecer key.*`, con el mismo texto. Sin aviso si los archivos no dicen permisos (Windows, una carpeta,
 * una ruta que no existe): eso lo dicen las otras validaciones.
 */
export function privateKeyPermissionWarning(files: LocalFiles, keyPath: string): string | undefined {
  const mode = files.permissions?.(keyPath);

  if (mode === undefined || (mode & GROUP_AND_OTHERS) === 0) {
    return undefined;
  }

  // Solo hay permisos fuera de Windows, y ahí bash, zsh y fish leen igual las comillas de `formatShellCommand`.
  const command = formatShellCommand(['chmod', '600', keyPath], 'linux');

  return `Otros usuarios de esta computadora pueden leer la clave privada (permisos ${mode.toString(8).padStart(3, '0')}). Dejala solo para vos con \`${command}\`.`;
}
