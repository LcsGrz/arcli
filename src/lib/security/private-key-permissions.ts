import type { LocalFiles } from '../files/local-files';
import { formatShellCommand } from '../shell/shell-argument';

/** Los permisos de grupo y otros: con alguno, el archivo lo puede leer (o cambiar) otro usuario de la computadora. */
const GROUP_AND_OTHERS = 0o077;

/**
 * El aviso de un archivo que no es solo del dueño (`la clave privada`, `la configuración`), con el `chmod 600` para
 * arreglarlo. Sin aviso si los archivos no dicen permisos (Windows, una carpeta, una ruta que no existe): eso lo dicen
 * las otras validaciones.
 */
export function ownerOnlyPermissionWarning(files: LocalFiles, path: string, subject: string): string | undefined {
  const mode = files.permissions?.(path);

  if (mode === undefined || (mode & GROUP_AND_OTHERS) === 0) {
    return undefined;
  }

  // Solo hay permisos fuera de Windows, y ahí bash, zsh y fish leen igual las comillas de `formatShellCommand`.
  const command = formatShellCommand(['chmod', '600', path], 'linux');

  return `Otros usuarios de esta computadora pueden leer ${subject} (permisos ${mode.toString(8).padStart(3, '0')}). Dejala solo para vos con \`${command}\`.`;
}

/** El de la clave privada. Lo usan `config revisar` y `config establecer key.*`, con el mismo texto. */
export function privateKeyPermissionWarning(files: LocalFiles, keyPath: string): string | undefined {
  return ownerOnlyPermissionWarning(files, keyPath, 'la clave privada');
}
