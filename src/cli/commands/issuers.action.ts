import type { Command } from 'commander';
import { existsSync } from 'node:fs';

import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { addIssuer, checkNewIssuer } from '../../modules/config/add-issuer';
import { type ArcliConfig, type ArcliEnvironment, MISSING_CUIT_MESSAGE } from '../../modules/config/config.schemas';
import { setIssuerAlias } from '../../modules/config/issuer-alias';
import { type ConfigFiles, readRootConfig } from '../../modules/config/issuer-config-store';
import {
  hasSavedData,
  type IssuerSavedData,
  missingToInvoice,
  savedCredentialPaths,
  summarizeSavedData,
} from '../../modules/config/issuer-summary';
import {
  configuredIssuers,
  findIssuer,
  type Issuer,
  type SavedIssuers,
  UnknownIssuerError,
} from '../../modules/config/issuers';
import {
  type CopiedClients,
  formatAddedIssuerAsText,
  formatIssuerAliasAsText,
  formatIssuerAsText,
  formatIssuerRemovalAsText,
  formatIssuersAsText,
  formatRemovedIssuerAsText,
  formatUsedIssuerAsText,
  type IssuerDetail,
  keptPendingsNotice,
  keptScheduledNotice,
  type ListedIssuer,
  serializeAddedIssuer,
  serializeIssuerAlias,
  serializeIssuerDetail,
  serializeIssuers,
  serializeRemovedIssuer,
  serializeUsedIssuer,
  terminalIssuerNotice,
} from '../../modules/config/issuers.presenter';
import {
  assertNotInUse,
  filesUsedByOthers,
  type IssuerFilesScan,
  type IssuerFolders,
  type LeftFile,
  OpenPendingsError,
  removeIssuer,
  removeIssuerAndData,
} from '../../modules/config/remove-issuer';
import { useIssuer } from '../../modules/config/use-issuer';
import { BACK } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { openConfigFiles } from '../../services/files/config-files';
import { cuitsWithFolders, openIssuerFolders } from '../../services/files/issuer-folders';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput, writeTerminalRaw } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { openIssuerConfig, readIssuerConfigIfPossible } from '../config-service';
import { dataDirectory } from '../data-directory';
import { askTextStep, chooseOne } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { copyLocalClients } from '../local-clients';
import { openLocalData, readLocalData, withLocalDataWaiting } from '../local-data';
import { openLocalPendings } from '../local-records';
import { resolveOutputJson } from '../output-json';

/*
 * `arcli emisores`: los CUIT de esta instalación. No consulta ARCA. Las reglas están en src/modules/config (add-issuer,
 * use-issuer y remove-issuer) y lo que se borra, en src/services/files/issuer-folders.ts.
 */

export interface AddIssuerOptions {
  readonly alias?: string;
  readonly copiarDe?: string;
}

export interface IssuerAliasOptions {
  readonly sinAlias?: boolean;
}

export interface RemoveIssuerOptions {
  readonly conDatos?: boolean;
  readonly conservarDatos?: boolean;
}

interface IssuersContext {
  readonly configured?: SavedIssuers;
  readonly files: ConfigFiles;
  readonly folders: IssuerFolders;
  readonly json: boolean;
}

export function issuersContext(json = false): IssuersContext {
  const files = openConfigFiles(dataDirectory());

  return {
    configured: configuredIssuers(readRootConfig(files), files.root.path),
    files,
    folders: openIssuerFolders({ clock: systemClock, dataDirectory: dataDirectory() }),
    json,
  };
}

const createContext = (command: Command): IssuersContext => issuersContext(resolveOutputJson(command));

function requireConfigured({ configured }: IssuersContext): SavedIssuers {
  if (!configured) {
    throw new ConfigurationError(MISSING_CUIT_MESSAGE);
  }

  return configured;
}

/** Los que se sacaron conservando sus datos (o que se cortaron al eliminar). */
const keptCuits = ({ configured, folders }: IssuersContext): string[] =>
  cuitsWithFolders(dataDirectory()).filter(
    (cuit) => !configured?.issuers.some((issuer) => issuer.cuit === cuit) && folders.scan(cuit, []).files.length > 0,
  );

const asListed = (issuer: Issuer, inUse: string, config: ArcliConfig | undefined): ListedIssuer => ({
  ...issuer,
  inUse: issuer.cuit === inUse,
  name: config?.emisor.razonSocial,
});

/** Con la variable puesta, esta terminal puede no usar el que está en uso: si no se dice, parece que no anduvo. */
function terminalNotices({ inUse, issuers }: SavedIssuers): string[] {
  const requested = process.env.ARCLI_EMISOR?.trim();

  if (!requested) {
    return [];
  }

  try {
    return findIssuer(issuers, requested).cuit === inUse ? [] : [terminalIssuerNotice(requested)];
  } catch {
    return [terminalIssuerNotice(requested)];
  }
}

interface DescribedIssuers {
  readonly issuers: readonly ListedIssuer[];
  readonly kept: readonly string[];
  readonly notices: readonly string[];
}

/** Lo que muestra `arcli emisores`, también en el asistente. */
export function describeIssuers(context: IssuersContext): DescribedIssuers {
  const { configured } = context;
  const issuers = (configured?.issuers ?? []).map((issuer) =>
    asListed(issuer, configured?.inUse ?? '', readIssuerConfigIfPossible(issuer.cuit)),
  );

  return { issuers, kept: keptCuits(context), notices: configured ? terminalNotices(configured) : [] };
}

export function listIssuers(command: Command): void {
  const context = createContext(command);
  const { issuers, kept, notices } = describeIssuers(context);

  writeCommandOutput(context.json, {
    json: () => serializeIssuers(issuers, kept, notices),
    text: () => formatIssuersAsText(issuers, kept, notices),
  });
}

/** Los que todavía esperan su día. Una base que no se puede leer no frena sacarlo: sus datos quedan. */
const listWaiting = (cuit: string, environment: ArcliEnvironment): Promise<readonly StoredPending[]> =>
  openLocalPendings({ cuit: Number(cuit), environment })
    .store.listScheduled()
    .then(
      (scheduled) => scheduled.filter(({ estado }) => estado === 'programado'),
      () => [],
    );

async function savedDataOf(cuit: string, scan: IssuerFilesScan, json: boolean): Promise<IssuerSavedData> {
  const localData = openLocalData({ cuit }, { quiet: json });

  return summarizeSavedData(await withLocalDataWaiting(localData, () => readLocalData(localData)), scan, {
    produccion: (await listWaiting(cuit, 'produccion')).length,
    testing: (await listWaiting(cuit, 'testing')).length,
  });
}

async function detailOf(context: IssuersContext, issuer: Issuer): Promise<IssuerDetail> {
  const { folders, json } = context;
  const { inUse, issuers } = requireConfigured(context);
  const config = openIssuerConfig(issuer.cuit).getConfig();

  return {
    config,
    data: await savedDataOf(issuer.cuit, folders.scan(issuer.cuit, []), json),
    issuer: asListed(issuer, inUse, config),
    missing: missingToInvoice(config, issuers.length > 1 ? issuer.cuit : undefined),
  };
}

export async function viewIssuer(ref: string | undefined, command: Command): Promise<void> {
  const context = createContext(command);
  const { inUse, issuers } = requireConfigured(context);
  const detail = await detailOf(context, findIssuer(issuers, ref ?? inUse, ''));

  writeCommandOutput(context.json, {
    json: () => serializeIssuerDetail(detail),
    text: () => formatIssuerAsText(detail),
  });
}

/** Antes de sumarlo: si se corta, el CUIT todavía no está y el mismo comando lo termina. */
async function copyFrom(configured: SavedIssuers, ref: string, input: Issuer, json: boolean): Promise<CopiedClients> {
  const { cuit } = checkNewIssuer(configured, input);
  const from = findIssuer(configured.issuers, ref, 'Revisá `--copiar-de`. ');

  return { from, result: await copyLocalClients(from.cuit, cuit, json) };
}

interface AddedIssuer {
  readonly copied?: CopiedClients;
  /** El que sigue en uso. */
  readonly current: Issuer;
  readonly detail: IssuerDetail;
  readonly recovered: boolean;
}

/** Suma un CUIT, con `--copiar-de` si se pidió, y arma lo que hay para mostrar de él. */
export async function addAndDescribeIssuer(
  context: IssuersContext,
  input: Issuer,
  copiarDe?: string,
): Promise<AddedIssuer> {
  const configured = requireConfigured(context);
  const { inUse, issuers } = configured;
  const kept = keptCuits(context);
  const copied = copiarDe === undefined ? undefined : await copyFrom(configured, copiarDe, input, context.json);
  const added = addIssuer(context.files, input);
  const detail = await detailOf({ ...context, configured: { inUse, issuers: [...issuers, added] } }, added);
  // Uno que quedó a medio agregar tiene una config recién creada y, con `--copiar-de`, lo que se copió: eso no es
  // recuperar nada.
  const own = copied?.result.kind === 'copiado' ? { ...detail.data, clientes: 0, items: 0 } : detail.data;
  const recovered =
    kept.includes(added.cuit) &&
    (hasSavedData(own) || detail.issuer.name !== undefined || detail.config.puntoVentaPorDefecto !== undefined);

  return { copied, current: findIssuer(issuers, inUse), detail, recovered };
}

export async function addIssuerCommand(
  cuit: string,
  { alias, copiarDe }: AddIssuerOptions,
  command: Command,
): Promise<void> {
  const context = createContext(command);
  const { copied, current, detail, recovered } = await addAndDescribeIssuer(context, { alias, cuit }, copiarDe);

  writeCommandOutput(context.json, {
    json: () => serializeAddedIssuer(detail, recovered, copied),
    text: () => formatAddedIssuerAsText(detail, current, recovered, copied),
  });
}

export function useIssuerCommand(ref: string, command: Command): void {
  const context = createContext(command);
  const { issuers } = requireConfigured(context);
  const { changed, issuer } = useIssuer(context.files, ref);
  const notices = terminalNotices({ inUse: issuer.cuit, issuers });

  writeCommandOutput(context.json, {
    json: () => serializeUsedIssuer(issuer, notices),
    text: () => formatUsedIssuerAsText(issuer, changed, notices),
  });
}

export function issuerAliasCommand(
  ref: string,
  alias: string | undefined,
  { sinAlias = false }: IssuerAliasOptions,
  command: Command,
): void {
  if (alias !== undefined && sinAlias) {
    throw new InputValidationError('Un alias nuevo y `--sin-alias` juntos no: o se cambia o se saca.');
  }

  // Sin el dato no se saca: puede ser alguien que lo quería ver, o un script con la variable vacía.
  if (alias === undefined && !sinAlias) {
    throw new InputValidationError(
      'Falta el alias nuevo: no se cambió nada.',
      undefined,
      'Escribilo después del CUIT, como `arcli emisores alias <CUIT> estudio`. Para sacar el que tiene, `--sin-alias`; para verlo, `arcli emisores`.',
    );
  }

  const context = createContext(command);
  const { inUse } = requireConfigured(context);
  const changed = setIssuerAlias(context.files, ref, alias);

  writeCommandOutput(context.json, {
    json: () => serializeIssuerAlias(changed, inUse),
    text: () => formatIssuerAliasAsText(changed),
  });
}

/** El de la lista o, por su CUIT, uno que ya no está y conserva datos: así se termina de borrar uno cortado. */
function findToRemove(context: IssuersContext, ref: string): { readonly issuer: Issuer; readonly listed: boolean } {
  const { issuers } = requireConfigured(context);

  try {
    return { issuer: findIssuer(issuers, ref, ''), listed: true };
  } catch (error) {
    const cuit = parseCuit(ref);

    if (error instanceof UnknownIssuerError && cuit.ok && keptCuits(context).includes(cuit.value)) {
      return { issuer: { cuit: cuit.value }, listed: false };
    }

    throw error;
  }
}

/** Lo que no se borra: lo de sus carpetas que no se toca y lo que la config nombra afuera. */
function leftFiles(scan: IssuerFilesScan, credentials: readonly string[]): LeftFile[] {
  const seen = new Set([...scan.files, ...scan.left.map(({ ruta }) => ruta)]);

  return [
    ...scan.left,
    ...[...new Set(credentials)]
      .filter((path) => !seen.has(path) && existsSync(path))
      .map((ruta) => ({ motivo: 'fuera-de-arcli', ruta }) as const),
  ];
}

const cancelled = () => writeTerminalOutput(noticePanel('No se eliminó nada.', 'muted'));

/** Si se borran los datos; `undefined`, si se arrepintió. */
async function askWhatToRemove(): Promise<boolean | undefined> {
  const answer = await chooseOne<'cancelar' | 'con-datos' | 'conservar'>(
    '¿Qué hacemos con sus datos?',
    [
      {
        description: 'Deja de aparecer. Si lo agregás de nuevo, vuelve con todo.',
        name: 'Sacar el CUIT y conservar sus datos',
        value: 'conservar',
      },
      {
        description: 'Comprobantes, clientes, ítems, certificados y claves. No se puede deshacer.',
        name: 'Eliminarlo con todos sus datos',
        value: 'con-datos',
      },
      { name: 'No eliminar nada', value: 'cancelar' },
    ],
    'conservar',
    { escapeValue: 'cancelar' },
  );

  return answer === 'cancelar' ? undefined : answer === 'con-datos';
}

const isSameCuit = (typed: string, cuit: string): boolean => {
  const parsed = parseCuit(typed);

  return parsed.ok && parsed.value === cuit;
};

export async function removeIssuerCommand(
  ref: string,
  { conDatos, conservarDatos }: RemoveIssuerOptions,
  command: Command,
): Promise<void> {
  if (conDatos && conservarDatos) {
    throw new InputValidationError('`--con-datos` no se combina con `--conservar-datos`: elegí uno de los dos.');
  }

  const context = createContext(command);
  const { files, folders, json } = context;
  const { issuer, listed } = findToRemove(context, ref);
  const canAsk = !json && isInteractiveTerminal();

  if (listed) {
    assertNotInUse(requireConfigured(context), issuer);
  } else if (conservarDatos) {
    throw new InputValidationError(
      'Ese CUIT ya no está configurado: lo único que queda son sus datos.',
      undefined,
      `Para recuperarlo: \`arcli emisores agregar ${issuer.cuit}\`. Para borrarlos: \`arcli emisores eliminar ${issuer.cuit} --con-datos\`.`,
    );
  }

  if (!conDatos && !conservarDatos && !canAsk) {
    throw new InputValidationError(
      'Falta decir qué hacer con los datos de ese CUIT: no se eliminó nada.',
      undefined,
      'Sumá `--conservar-datos` para sacarlo y dejar guardado lo suyo, o `--con-datos` para borrar todo.',
    );
  }

  const removesData = conDatos || (!conservarDatos && (!listed || (await askWhatToRemove())));

  if (removesData === undefined) {
    cancelled();

    return;
  }

  if (!removesData) {
    const { pendientes } = await savedDataOf(issuer.cuit, folders.scan(issuer.cuit, []), json);
    const waiting = [...(await listWaiting(issuer.cuit, 'produccion')), ...(await listWaiting(issuer.cuit, 'testing'))];
    const repeating = waiting.filter(({ contexto }) => contexto?.programada?.serie);

    removeIssuer(files, issuer.cuit);
    writeRemoved(json, {
      issuer,
      left: [],
      notices: [
        ...keptPendingsNotice(issuer.cuit, pendientes),
        ...keptScheduledNotice(issuer.cuit, waiting.length, repeating.length),
      ],
    });

    return;
  }

  if (!canAsk && !isSameCuit(ref, issuer.cuit)) {
    throw new InputValidationError(
      'Para borrar los datos hay que escribir el CUIT, no el alias: no se eliminó nada.',
      undefined,
      'Miralo con `arcli emisores` y repetí el comando con el CUIT.',
    );
  }

  const outside = savedCredentialPaths(files, issuer.cuit);
  const scan = folders.scan(issuer.cuit, filesUsedByOthers(files, issuer.cuit));
  const data = await savedDataOf(issuer.cuit, scan, json);

  // Se avisa antes de preguntar. La comprobación que vale, con las bases tomadas, la hace `removeIssuerAndData`.
  for (const environment of ['produccion', 'testing'] as const) {
    const open = (data.pendientes[environment] ?? 0) + (data.programadas[environment] ?? 0);

    if (open) {
      throw new OpenPendingsError({ cuit: issuer.cuit, environment, listed, open });
    }
  }

  if (canAsk) {
    writeTerminalRaw(`\n${formatIssuerRemovalAsText(issuer, data, leftFiles(scan, outside))}\n`);

    const typed = await askTextStep('Para eliminarlo, escribí el CUIT:', {
      escapeLabel: 'no eliminar nada',
      validate: (value) => isSameCuit(value, issuer.cuit) || 'No es el CUIT que se va a eliminar.',
    });

    if (typed === BACK) {
      cancelled();

      return;
    }
  }

  const removed = await removeIssuerAndData(files, folders, issuer.cuit);

  writeRemoved(json, { data, issuer, left: leftFiles(removed, outside), notices: [] });
}

function writeRemoved(json: boolean, removed: Parameters<typeof serializeRemovedIssuer>[0]): void {
  writeCommandOutput(json, {
    json: () => serializeRemovedIssuer(removed),
    text: () => formatRemovedIssuerAsText(removed),
  });
}
