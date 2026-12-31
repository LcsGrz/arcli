import type { LocalFiles } from '../files/local-files';
import { formatShellCommand } from '../shell/shell-argument';

/** Los permisos de grupo y otros: con alguno, el secreto lo puede leer (o cambiar) otro usuario de la computadora. */
const GROUP_AND_OTHERS = 0o077;

/** Lo que guarda un archivo secreto, como se nombra en el aviso. */
export const PRIVATE_KEY_SECRET = 'la clave privada';
export const EMAIL_PASSWORD_SECRET = 'la contraseña del email';

/**
 * El aviso de un archivo secreto que no es solo del dueño, con el `chmod 600` para arreglarlo. Lo usan `config revisar`,
 * `config establecer` y `email estado`, con el mismo texto. Sin aviso si los archivos no dicen permisos (Windows, una
 * carpeta, una ruta que no existe): eso lo dicen las otras validaciones.
 */
export function secretPermissionWarning(files: LocalFiles, path: string, secret: string): string | undefined {
  const mode = files.permissions?.(path);

  if (mode === undefined || (mode & GROUP_AND_OTHERS) === 0) {
    return undefined;
  }

  // Solo hay permisos fuera de Windows, y ahí bash, zsh y fish leen igual las comillas de `formatShellCommand`.
  const command = formatShellCommand(['chmod', '600', path], 'linux');

  return `Otros usuarios de esta computadora pueden leer ${secret} (permisos ${formatPermissions(mode)}). Dejala solo para vos con \`${command}\`.`;
}

/** `600`, como en `chmod`. */
export function formatPermissions(mode: number): string {
  return mode.toString(8).padStart(3, '0');
}
