import Conf from 'conf';

import { requireDataDirectory } from '../../lib/files/require-data-directory';
import { VERSION_CHECK_INTERVAL_MS, VERSION_FETCH_TIMEOUT_MS } from '../../lib/time/times';

const PACKAGE_NAME = 'arcli';
const REGISTRY_URL = `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;

interface UpdateCheckCache {
  readonly lastCheckedAt: number;
  readonly latestVersion: string;
}

const CACHE_DEFAULTS: UpdateCheckCache = {
  lastCheckedAt: 0,
  latestVersion: '',
};

export interface UpdateCheckResult {
  readonly currentVersion: string;
  readonly latestVersion: string;
}

function isUpdateCheckDisabled(): boolean {
  return Boolean(process.env.CI) || Boolean(process.env.NO_UPDATE_NOTIFIER) || process.stderr.isTTY !== true;
}

export function isNewerVersion(latestVersion: string, currentVersion: string): boolean {
  const parse = (version: string) => version.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const latest = parse(latestVersion);
  const current = parse(currentVersion);

  // Mayor, menor y parche, en ese orden. Si a una le falta esa parte no es mas nueva por ahi (como `undefined > n`).
  for (const part of [0, 1, 2]) {
    const latestPart = latest[part];
    const currentPart = current[part];

    if (latestPart !== currentPart) {
      return latestPart !== undefined && currentPart !== undefined && latestPart > currentPart;
    }
  }

  return false;
}

async function fetchLatestVersion({
  request = fetch,
  signal,
}: Pick<CheckForUpdateOptions, 'request' | 'signal'>): Promise<string | null> {
  // Un comando que falla enseguida cancela antes de que esto arranque: ese aviso ya no llega.
  if (signal?.aborted) {
    return null;
  }

  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, VERSION_FETCH_TIMEOUT_MS);

  signal?.addEventListener('abort', cancel);

  try {
    const response = await request(REGISTRY_URL, { signal: controller.signal });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as { version?: string };

    return payload.version ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

function createCacheStore(cwd: string): Conf<UpdateCheckCache> {
  return new Conf<UpdateCheckCache>({
    configName: 'update-cache',
    cwd: requireDataDirectory(cwd),
    defaults: CACHE_DEFAULTS,
  });
}

/** Lo que se usa de `fetch` para consultar el registry. */
export type RegistryRequest = (
  url: string,
  options: { readonly signal: AbortSignal },
) => Promise<{ readonly json: () => Promise<unknown>; readonly ok: boolean }>;

export interface CheckForUpdateOptions {
  /** La carpeta de datos, donde va el caché. */
  readonly cwd: string;
  /** Cada cuanto se consulta el registry; por defecto, una vez por dia. */
  readonly maxAgeMs?: number;
  /** Por defecto, `fetch`. */
  readonly request?: RegistryRequest;
  /** Cancela la consulta sin anotarla: la proxima vez se reintenta. Con lo guardado se avisa igual. */
  readonly signal?: AbortSignal;
}

export async function checkForUpdate(
  currentVersion: string,
  options: CheckForUpdateOptions,
): Promise<UpdateCheckResult | null> {
  if (isUpdateCheckDisabled()) {
    return null;
  }

  const cache = createCacheStore(options.cwd);
  const isCacheStale = Date.now() - cache.get('lastCheckedAt') > (options.maxAgeMs ?? VERSION_CHECK_INTERVAL_MS);
  let latestVersion = cache.get('latestVersion');

  if (isCacheStale) {
    const fetchedVersion = await fetchLatestVersion(options);

    if (fetchedVersion) {
      latestVersion = fetchedVersion;
      cache.set('latestVersion', fetchedVersion);
    }

    if (fetchedVersion || !options.signal?.aborted) {
      cache.set('lastCheckedAt', Date.now());
    }
  }

  if (!latestVersion || !isNewerVersion(latestVersion, currentVersion)) {
    return null;
  }

  return { currentVersion, latestVersion };
}
