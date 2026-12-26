import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import type { LocalDataStatus } from '../local-data/local-data-status';
import { listMissingIssuerKeys } from '../pdf/pdf-issuer';

import type { ArcliConfig, ArcliEnvironment } from './config.schemas';
import type { IssuerFilesScan } from './remove-issuer';

type ByEnvironment = Readonly<Record<ArcliEnvironment, number | null>>;

/** Cuánto hay guardado de un CUIT; `null`, si esa base no se pudo leer. */
export interface IssuerSavedData {
  readonly certificados: number;
  readonly claves: number;
  readonly clientes: number | null;
  readonly comprobantes: ByEnvironment;
  readonly items: number | null;
  readonly pendientes: ByEnvironment;
  readonly recibidos: ByEnvironment;
}

export function summarizeSavedData({ databases }: LocalDataStatus, { files }: IssuerFilesScan): IssuerSavedData {
  const recordsOf = (base: LocalDataStatus['databases'][number]['base'], environment: ArcliEnvironment | null) => {
    const database = databases.find((candidate) => candidate.base === base && candidate.environment === environment);

    return database ? database.records : 0;
  };
  const both = (base: LocalDataStatus['databases'][number]['base']): ByEnvironment => ({
    produccion: recordsOf(base, 'produccion'),
    testing: recordsOf(base, 'testing'),
  });
  const clients = databases.find(({ base }) => base === 'clientes');
  const count = (extension: string) => files.filter((path) => path.endsWith(extension)).length;

  return {
    certificados: count('.crt'),
    claves: count('.key'),
    clientes: recordsOf('clientes', null),
    comprobantes: both('comprobantes'),
    items: clients?.records === null ? null : (clients?.items ?? 0),
    pendientes: both('pendientes'),
    recibidos: both('recibidos'),
  };
}

/** Si hay algo más que una config recién creada. Lo que no se pudo leer cuenta: algo hay. */
export function hasSavedData({ certificados, claves, ...data }: IssuerSavedData): boolean {
  const counts = [
    certificados,
    claves,
    ...Object.values(data).flatMap((value) =>
      value !== null && typeof value === 'object' ? [value.produccion, value.testing] : [value],
    ),
  ];

  return counts.some((value) => value !== 0);
}

/** Algo que falta para facturar con un CUIT y el comando que lo carga. */
export interface MissingSetting {
  readonly comando: string;
  readonly dato: 'certificado' | 'datos-del-pdf' | 'entorno' | 'punto-de-venta';
}

/** Lo que falta para facturar de verdad, en el orden en que conviene cargarlo. Los comandos llevan `--emisor` si `issuer` va. */
export function missingToInvoice(config: ArcliConfig, issuer: string | undefined): MissingSetting[] {
  const pdfKeys = listMissingIssuerKeys(config);
  const missing: ReadonlyArray<MissingSetting & { readonly falta: boolean }> = [
    {
      comando: 'arcli certificado generar --produccion',
      dato: 'certificado',
      falta: !config.cert.produccion || !config.key.produccion,
    },
    {
      comando: 'arcli config establecer puntoVenta <número>',
      dato: 'punto-de-venta',
      falta: config.puntoVentaPorDefecto === undefined,
    },
    {
      comando: `arcli config establecer ${pdfKeys[0]} <valor>`,
      dato: 'datos-del-pdf',
      falta: pdfKeys.length > 0,
    },
    {
      comando: 'arcli config establecer entorno produccion',
      dato: 'entorno',
      falta: config.entornoPorDefecto === 'testing',
    },
  ];

  return missing.flatMap(({ comando, dato, falta }) =>
    falta ? [{ comando: withIssuerFlag(comando, issuer), dato }] : [],
  );
}

/** Los archivos que nombra la config y no están en las carpetas de ARCLI: son de la persona y no se borran. */
export function credentialPaths({ cert, email, exportacion, key }: ArcliConfig): string[] {
  return [cert, key, exportacion?.cert, exportacion?.key]
    .flatMap((pair) => [pair?.produccion, pair?.testing])
    .concat(email?.claveArchivo)
    .filter((path) => path !== undefined);
}
