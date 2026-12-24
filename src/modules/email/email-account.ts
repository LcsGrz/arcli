import { errorText } from '../../lib/files/file-error';
import type { LocalFiles } from '../../lib/files/local-files';
import { normalizeEmail } from '../../lib/identity/email';
import { shortenPath } from '../../lib/paths/mask-path';
import { EMAIL_PASSWORD_SECRET, secretPermissionWarning } from '../../lib/security/secret-permissions';
import type { ArcliConfig } from '../config/config.schemas';
import type { ConfigPublicKey } from '../config/config-key-table';

import { EmailError } from './email.errors';
import type { EmailAccount } from './email.types';
import {
  DEFAULT_EMAIL_PORT,
  isGmailServer,
  isMicrosoftServer,
  MICROSOFT_SERVER_NOTICE,
  parseGmailAppPassword,
  TLS_EMAIL_PORT,
} from './email-provider';

type EmailConfig = Pick<ArcliConfig, 'email'>;

/** El archivo de la contraseña, sin lo que tiene adentro. */
interface PasswordFileStatus {
  readonly exists: boolean;
  readonly path: string;
  /** `mode & 0o777`; sin definir en Windows o si no existe. */
  readonly permissions?: number;
}

/** Cómo está la configuración del email, sin conectarse a ningún lado y sin la contraseña. */
export interface EmailStatus {
  readonly missing: readonly ConfigPublicKey[];
  /** Lo que hay que mirar aunque se pueda mandar: permisos del archivo, el servidor de Microsoft. */
  readonly notices: readonly string[];
  readonly passwordFile?: PasswordFileStatus;
  readonly port: number;
  /** Por qué no sirve el archivo de la contraseña. */
  readonly problem?: string;
  readonly ready: boolean;
  readonly sender?: string;
  readonly server?: string;
  readonly state: 'incompleto' | 'listo' | 'sin-configurar';
  readonly user?: string;
}

/** Todo menos 465, que ya nace cifrado, pasa a cifrado con STARTTLS: sin cifrar no se manda nada. */
export const usesDirectTls = (port: number): boolean => port === TLS_EMAIL_PORT;

/** Lo que tiene el archivo, sin el salto del final ni el BOM que le pone el Bloc de notas (`trim` saca los dos). En Gmail, sin los espacios con que Google muestra la contraseña de aplicación. */
function readPassword(files: LocalFiles, path: string, server: string): string {
  const password = files.readText(path).trim();

  return (isGmailServer(server) ? parseGmailAppPassword(password) : undefined) ?? password;
}

function describePasswordFileProblem(files: LocalFiles, path: string): string | undefined {
  const fix = 'Volvé a escribirla con `arcli email configurar`.';

  if (!files.exists(path)) {
    return `No se encontró el archivo de la contraseña del email (${shortenPath(path)}). ${fix}`;
  }

  try {
    return readPassword(files, path, '') ? undefined : `El archivo de la contraseña del email está vacío. ${fix}`;
  } catch (error) {
    return `No se pudo leer el archivo de la contraseña del email: ${errorText(error)}`;
  }
}

export function buildEmailStatus({ email = {} }: EmailConfig, files: LocalFiles): EmailStatus {
  const { claveArchivo, servidor, usuario } = email;
  const sender = email.remitente ?? normalizeEmail(usuario ?? '');
  const missing: ConfigPublicKey[] = [
    ...(servidor ? [] : (['email.servidor'] as const)),
    ...(usuario ? [] : (['email.usuario'] as const)),
    ...(claveArchivo ? [] : (['email.claveArchivo'] as const)),
    // Sin usuario ya falta ese: el remitente sale de ahí.
    ...(usuario && !sender ? (['email.remitente'] as const) : []),
  ];
  const problem = claveArchivo ? describePasswordFileProblem(files, claveArchivo) : undefined;
  const permissionWarning = claveArchivo && secretPermissionWarning(files, claveArchivo, EMAIL_PASSWORD_SECRET);
  const ready = missing.length === 0 && !problem;

  return {
    missing,
    notices: [
      ...(permissionWarning ? [permissionWarning] : []),
      ...(servidor && isMicrosoftServer(servidor) ? [MICROSOFT_SERVER_NOTICE] : []),
    ],
    ...(claveArchivo
      ? {
          passwordFile: {
            exists: files.exists(claveArchivo),
            path: claveArchivo,
            permissions: files.permissions?.(claveArchivo),
          },
        }
      : {}),
    port: email.puerto ?? DEFAULT_EMAIL_PORT,
    problem,
    ready,
    sender,
    server: servidor,
    state: ready ? 'listo' : servidor || usuario || claveArchivo ? 'incompleto' : 'sin-configurar',
    user: usuario,
  };
}

const list = (keys: readonly string[]): string => keys.map((key) => `\`${key}\``).join(', ');

/** Lo que falta para mandar, en una oración; `undefined` si no falta nada. */
export function describeEmailGap(status: EmailStatus): string | undefined {
  return status.missing.length > 0 ? `Para mandar emails falta configurar ${list(status.missing)}.` : status.problem;
}

/** La cuenta con su contraseña, recién leída. Si falta algo, `EMAIL_NOT_CONFIGURED` dice qué. */
export function loadEmailAccount(config: EmailConfig, files: LocalFiles): EmailAccount {
  const status = buildEmailStatus(config, files);
  const { passwordFile, port, sender, server, user } = status;

  if (!status.ready || !passwordFile || !sender || !server || !user) {
    throw new EmailError('EMAIL_NOT_CONFIGURED', describeEmailGap(status) ?? 'El email no está configurado.', {
      details: status.missing.length > 0 ? { faltan: status.missing } : undefined,
      suggestion: 'Configuralo con `arcli email configurar`. Con `arcli email estado` ves cómo está.',
    });
  }

  return { password: readPassword(files, passwordFile.path, server), port, sender, server, user };
}
