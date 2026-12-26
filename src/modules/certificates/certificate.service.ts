import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { fileErrorReason } from '../../lib/files/file-error';
import { maskPath, shortenPath } from '../../lib/paths/mask-path';
import {
  type ArcaCertificateInfo,
  certificateMatchesKey,
  normalizeCertificatePem,
  readArcaCertificate,
} from '../../lib/security/arca-certificate';
import { computeCertificateExpiry } from '../../lib/security/certificate';
import { createCertificateRequest } from '../../lib/security/certificate-request';
import type { Clock } from '../../lib/time/clock';
import { type ArcliConfig, type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';

import { type CertificateFiles, type CertificateStore, resolveCertificateFiles } from './certificate-store';

/** Lo que el servicio necesita de la config: leerla y guardar las rutas como `arcli config establecer`. */
export interface CertificateConfigPort {
  /** Varios cambios en una sola escritura, como `ConfigService.changeValues`: se guardan todos o ninguno. */
  changeValues(changes: {
    readonly remove: readonly string[];
    readonly set: ReadonlyArray<readonly [key: string, value: string]>;
  }): void;
  getConfig(): ArcliConfig;
  /** Si el CUIT de la config no se puede cambiar, porque hay o hubo varios (`ConfigService.hasFixedCuit`). */
  hasFixedCuit(): boolean;
}

export interface CertificateServiceOptions {
  readonly certificatesRoot: string;
  /** Para el vencimiento, al importar. */
  readonly clock: Clock;
  readonly config: CertificateConfigPort;
  /** Los archivos de los certificados: la app pasa el adaptador sobre el disco. */
  readonly store: CertificateStore;
}

export interface GenerateCertificateOptions {
  readonly alias?: string;
  readonly environment: ArcliEnvironment;
  /** Descartar un pedido pendiente y armar otro. */
  readonly replace?: boolean;
}

export interface GeneratedCertificateRequest {
  readonly alias: string;
  readonly csrPem: string;
  readonly cuit: string;
  readonly environment: ArcliEnvironment;
  /** Ya habia un certificado que se puede usar: se sigue facturando con el hasta importar el nuevo. */
  readonly hasActiveCertificate: boolean;
  readonly keyPath: string;
  readonly requestPath: string;
}

export interface ImportCertificateOptions {
  /** Contenido del `.crt`, del archivo o pegado. */
  readonly content: string;
  /** Si el emisor no es una autoridad de ARCA conocida; si lo es, tiene que coincidir. */
  readonly environment?: ArcliEnvironment;
  /** Pisar el certificado que ya estaba configurado para ese entorno. */
  readonly replace?: boolean;
}

export interface ImportedCertificate {
  readonly alias?: string;
  readonly certificatePath: string;
  readonly cuit: string;
  readonly environment: ArcliEnvironment;
  readonly expiresAt: Date;
  readonly keyPath: string;
  /** Habia otro certificado configurado para el entorno y se reemplazo. */
  readonly replaced: boolean;
}

export interface CertificateStatus {
  readonly alias?: string;
  readonly certificatePath?: string;
  readonly environment: ArcliEnvironment;
  readonly expiresAt?: Date;
  readonly keyPath?: string;
  /** El CSR de un pedido de `generar` sin importar (ver `pendingRequest`). */
  readonly pendingRequestPath?: string;
  /** La clave del pedido pendiente existe y no se puede leer: cual y por que, con la ruta abreviada. */
  readonly pendingProblem?: string;
  /** El certificado configurado no se pudo leer (no existe o no es X.509). */
  readonly unreadable: boolean;
}

/** Un pedido de `generar` sin importar. */
export interface PendingCertificateRequest {
  /** El CSR, para volver a mostrarlo; falta si se borro o no se puede leer. */
  readonly csrPem?: string;
  /** La clave existe y no se puede leer: cual y por que. Importar con ese pedido va a fallar. */
  readonly problem?: string;
  readonly requestPath: string;
}

export const DEFAULT_CERTIFICATE_ALIAS = 'arcli';

/**
 * El error de `generar` cuando ya hay un pedido sin importar; el asistente muestra el mismo. Si su clave no se puede
 * leer, lo dice: `--reemplazar` no la arregla, hay que reponer el permiso.
 */
export function pendingRequestError(environment: ArcliEnvironment, pending: PendingCertificateRequest): AppError {
  const label = formatEnvironmentLabel(environment);

  return pending.problem
    ? certificateError(
        'CERTIFICATE_REQUEST_PENDING',
        `Ya hay un pedido de certificado de ${label} sin importar, y no se pudo leer ${pending.problem}.`,
        'Revisá que tu usuario tenga permiso para leer esa clave y su carpeta, y volvé a intentar.',
      )
    : certificateError(
        'CERTIFICATE_REQUEST_PENDING',
        `Ya hay un pedido de certificado de ${label} sin importar.`,
        `Si ya subiste el CSR a ARCA, importá el certificado con \`arcli certificado importar <archivo>\`. Para descartarlo y armar otro, sumá \`--reemplazar\`.`,
      );
}

function certificateError(code: ErrorCode, message: string, suggestion?: string): AppError {
  return new AppError(message, { code, suggestion });
}

export class CertificateService {
  private readonly certificatesRoot: string;
  private readonly clock: Clock;
  private readonly config: CertificateConfigPort;
  private readonly store: CertificateStore;

  public constructor(options: CertificateServiceOptions) {
    this.certificatesRoot = options.certificatesRoot;
    this.clock = options.clock;
    this.config = options.config;
    this.store = options.store;
  }

  /** Arma la clave y el CSR del entorno. Quedan pendientes: la clave activa sigue andando hasta importar. */
  public generate(options: GenerateCertificateOptions): GeneratedCertificateRequest {
    const config = this.config.getConfig();
    const cuit = this.requireCuit(config);
    const files = this.files(cuit, options.environment);

    // Sin `--reemplazar`, un pedido no se pisa, tampoco si su clave no se puede leer: podria ser la del CSR ya subido.
    const pending = options.replace ? undefined : this.pendingRequest(options.environment);

    if (pending) {
      throw pendingRequestError(options.environment, pending);
    }

    const hasActive = this.hasActiveCertificate(options.environment);

    const alias = options.alias?.trim() || DEFAULT_CERTIFICATE_ALIAS;
    const request = createCertificateRequest({ alias, cuit, organization: config.emisor.razonSocial });

    // Con `--reemplazar` se repone el permiso de la carpeta del CUIT; sin él, una carpeta de solo lectura frena.
    this.store.ensureFolder(files, { restoreAccess: options.replace === true });
    this.store.writePrivate(files.pendingKey, request.privateKeyPem);
    this.store.write(files.pendingRequest, request.csrPem);

    return {
      alias,
      csrPem: request.csrPem,
      cuit,
      environment: options.environment,
      hasActiveCertificate: hasActive,
      keyPath: files.pendingKey,
      requestPath: files.pendingRequest,
    };
  }

  /** Que hay configurado en el entorno y si quedo un pedido sin importar. Solo lee archivos locales. */
  public status(environment: ArcliEnvironment): CertificateStatus {
    const config = this.config.getConfig();
    const certificatePath = config.cert[environment];
    const pending = this.pendingRequest(environment);
    let info: ArcaCertificateInfo | undefined;

    try {
      info = certificatePath ? readArcaCertificate(this.store.read(certificatePath)) : undefined;
    } catch {
      info = undefined;
    }

    return {
      alias: info?.alias,
      certificatePath,
      environment,
      expiresAt: info?.expiresAt,
      keyPath: config.key[environment],
      pendingProblem: pending?.problem,
      pendingRequestPath: pending?.requestPath,
      unreadable: Boolean(certificatePath) && !info,
    };
  }

  /**
   * Hay un certificado con el que se sigue facturando mientras haya un pedido pendiente: configurado, legible, sin
   * vencer y con su clave configurada y legible.
   */
  public hasActiveCertificate(environment: ArcliEnvironment): boolean {
    const status = this.status(environment);

    if (!status.certificatePath || status.unreadable || !status.expiresAt || !status.keyPath) {
      return false;
    }

    const key = readKey(this.store, status.keyPath);

    return key.content !== undefined && !computeCertificateExpiry(status.expiresAt, this.clock.now()).isExpired;
  }

  /**
   * Si quedo un pedido sin importar. Lo decide la clave `.nueva.key`, como en `generar` e `importar`: es lo que hace
   * falta para importar el certificado; un CSR sin su clave no sirve y `generar` lo pisa. Una clave que existe y no se
   * puede leer sigue siendo un pedido, con `problem`. Solo lee archivos locales y no falla.
   */
  public pendingRequest(environment: ArcliEnvironment): PendingCertificateRequest | undefined {
    const cuit = this.config.getConfig().cuit;

    if (!cuit) {
      return undefined;
    }

    const files = this.files(cuit, environment);
    const key = readKey(this.store, files.pendingKey);

    if (key.content === undefined && !key.problem) {
      return undefined;
    }

    let csrPem: string | undefined;

    try {
      csrPem = this.store.readUnlessMissing(files.pendingRequest);
    } catch {
      // El CSR solo se muestra: si no se puede leer, el pedido sigue estando.
      csrPem = undefined;
    }

    return { csrPem, problem: key.problem, requestPath: files.pendingRequest };
  }

  /**
   * Valida el certificado (X.509, emisor de ARCA, CUIT, vencimiento y clave), lo guarda en la carpeta del CUIT y
   * configura `cert.<entorno>` y `key.<entorno>`. Nada se toca hasta que todo valida.
   */
  public import(options: ImportCertificateOptions): ImportedCertificate {
    const config = this.config.getConfig();
    const cuit = this.requireCuit(config);
    const pem = normalizeCertificatePem(options.content);

    if (!pem) {
      throw certificateError(
        'CERTIFICATE_INVALID',
        'El archivo no tiene un certificado: falta el bloque "-----BEGIN CERTIFICATE-----".',
        'Usá el .crt que bajaste de ARCA, sin abrirlo ni guardarlo con otro programa.',
      );
    }

    const info = this.readCertificate(pem);
    const environment = this.resolveEnvironment(info, options.environment);

    if (info.cuit !== cuit) {
      throw certificateError(
        'CERTIFICATE_CUIT_MISMATCH',
        `El certificado es del CUIT ${info.cuit ?? 'desconocido'} y la config usa el ${cuit}.`,
        this.config.hasFixedCuit()
          ? 'Revisá que lo hayas bajado con la clave fiscal del CUIT configurado. Si es de otro de tus CUIT, repetí el comando con su `--emisor <alias|CUIT>`; si todavía no lo tenés, sumalo antes con `arcli emisores agregar <CUIT>`.'
          : 'Revisá que lo hayas bajado con la clave fiscal del CUIT configurado, o cambiá el CUIT con `arcli config establecer cuit`.',
      );
    }

    if (info.expiresAt.getTime() <= this.clock.now().getTime()) {
      throw certificateError(
        'CERTIFICATE_EXPIRED',
        `El certificado venció el ${formatArgentineDate(info.expiresAt)}.`,
        `Generá uno nuevo con \`arcli certificado generar --${environment}\`.`,
      );
    }

    const files = this.files(cuit, environment);
    const key = this.findMatchingKey(pem, files, config, environment);
    const configuredCertificate = config.cert[environment];
    const replaced = Boolean(configuredCertificate) && configuredCertificate !== files.certificate;

    if (replaced && !options.replace) {
      throw certificateError(
        'CERTIFICATE_REPLACE_CONFIRMATION',
        `Ya hay un certificado de ${formatEnvironmentLabel(environment)} configurado: ${maskPath(configuredCertificate ?? '')}.`,
        'Para reemplazarlo, sumá `--reemplazar`.',
      );
    }

    // Volver a importar el activo no lo manda a `.anterior`: pisaría el respaldo del que de verdad era el anterior.
    const activeCertificate = this.store.readIfExists(files.certificate);
    const isActiveCertificate = activeCertificate !== undefined && normalizeCertificatePem(activeCertificate) === pem;

    this.store.ensureFolder(files);

    let keyPath = key.path;

    if (key.pending) {
      this.store.moveIfExists(files.key, files.previousKey);
      this.store.moveIfExists(files.pendingKey, files.key);
      this.store.moveIfExists(files.pendingRequest, files.request);
      keyPath = files.key;
    }

    if (!isActiveCertificate) {
      this.store.moveIfExists(files.certificate, files.previousCertificate);
      this.store.write(files.certificate, pem);
    }

    // El certificado y su clave en una sola escritura: no puede quedar uno nuevo con la clave vieja.
    this.config.changeValues({
      remove: [],
      set: [
        [`cert.${environment}`, files.certificate],
        [`key.${environment}`, keyPath],
      ],
    });

    return {
      alias: info.alias,
      certificatePath: files.certificate,
      cuit,
      environment,
      expiresAt: info.expiresAt,
      keyPath,
      replaced,
    };
  }

  private files(cuit: string, environment: ArcliEnvironment): CertificateFiles {
    return resolveCertificateFiles(this.certificatesRoot, cuit, environment);
  }

  private requireCuit(config: ArcliConfig): string {
    if (!config.cuit) {
      throw new ConfigurationError(
        'Falta el CUIT del emisor.',
        undefined,
        'Configuralo con `arcli config establecer cuit <CUIT>`: el certificado se pide para ese CUIT.',
      );
    }

    return config.cuit;
  }

  private readCertificate(pem: string): ArcaCertificateInfo {
    try {
      return readArcaCertificate(pem);
    } catch {
      throw certificateError(
        'CERTIFICATE_INVALID',
        'El archivo no es un certificado X.509 válido.',
        'Usá el .crt que bajaste de ARCA, sin abrirlo ni guardarlo con otro programa.',
      );
    }
  }

  private resolveEnvironment(info: ArcaCertificateInfo, requested?: ArcliEnvironment): ArcliEnvironment {
    if (info.environment && requested && info.environment !== requested) {
      throw new InputValidationError(
        `El certificado es de ${formatEnvironmentLabel(info.environment)} (lo firmó "${info.issuer}") y pediste ${formatEnvironmentLabel(requested)}.`,
      );
    }

    const environment = info.environment ?? requested;

    if (!environment) {
      throw certificateError(
        'CERTIFICATE_ENVIRONMENT_UNKNOWN',
        `No se reconoce quién firmó el certificado ("${info.issuer}"): ARCA usa "Computadores Test" en testing y "Computadores" en producción.`,
        'Si estás seguro de que es de ARCA, indicá el entorno con `--testing` o `--produccion`.',
      );
    }

    return environment;
  }

  /** La clave del pedido pendiente, o la ya configurada si se vuelve a importar el mismo certificado. */
  private findMatchingKey(
    pem: string,
    files: CertificateFiles,
    config: ArcliConfig,
    environment: ArcliEnvironment,
  ): { readonly path: string; readonly pending: boolean } {
    // Una pendiente que no se puede leer no frena: el certificado puede ser de la clave configurada.
    const pending = readKey(this.store, files.pendingKey);
    const pendingKey = pending.content;

    if (pendingKey && certificateMatchesKey(pem, pendingKey)) {
      return { path: files.pendingKey, pending: true };
    }

    const configuredKeyPath = config.key[environment];
    const configuredKey = configuredKeyPath ? readKey(this.store, configuredKeyPath) : undefined;

    if (configuredKeyPath && configuredKey?.content && certificateMatchesKey(pem, configuredKey.content)) {
      return { path: configuredKeyPath, pending: false };
    }

    const pendingProblem = pending.problem;
    const problem = configuredKey?.problem ?? pendingProblem;
    const downloadLatest = 'Bajá de ARCA el certificado que creaste con el último CSR de `arcli certificado generar`.';

    if (problem) {
      throw certificateError(
        'CERTIFICATE_KEY_MISMATCH',
        pendingKey
          ? `El certificado no corresponde a la clave del último pedido, y no se pudo leer ${problem}.`
          : `No se pudo leer ${problem}.`,
        [
          ...(pendingKey ? [`${downloadLatest} Si no es de ese pedido, revisá`] : ['Revisá']),
          'que tu usuario tenga permiso para leer esa clave y su carpeta, y volvé a importar el certificado.',
          // Con un pedido (o sin poder saberlo), `generar` frena: no se sugiere.
          ...(pendingKey === undefined && !pendingProblem
            ? [`Si esa clave se perdió, armá otro pedido con \`arcli certificado generar --${environment}\`.`]
            : []),
        ].join(' '),
      );
    }

    throw certificateError(
      'CERTIFICATE_KEY_MISMATCH',
      `El certificado no corresponde a ${pendingKey ? 'la clave del último pedido' : 'ninguna clave de este CUIT'}.`,
      pendingKey
        ? downloadLatest
        : `Primero armá el pedido con \`arcli certificado generar --${environment}\` y subí ese CSR a ARCA.`,
    );
  }
}

/** Una clave que no se puede leer (permisos, es una carpeta) no es una que falta: `problem` dice cual y por que. */
function readKey(store: CertificateStore, path: string): { readonly content?: string; readonly problem?: string } {
  try {
    return { content: store.readUnlessMissing(path) };
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;

    return {
      problem: `la clave privada ${shortenPath(path)}: ${fileErrorReason(code) ?? code ?? 'error desconocido'}`,
    };
  }
}
