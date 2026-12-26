import { deleteAtPath, getAtPath, setAtPath } from '../../lib/json/object-path';

import { STORED_SCOPES } from './config-key-table';
import type { StoredConfig } from './config-store';

/**
 * El reparto de la config con varios CUIT: lo de quien usa ARCLI queda en el config.json de la raíz y lo demás, en el de
 * cada CUIT. Lo que esta versión no conoce va con el CUIT: es lo que menos daño hace si se elige mal.
 */

const USER_PATHS = [...STORED_SCOPES].filter(([, scope]) => scope === 'user').map(([path]) => path);
const USER_GROUPS = [
  ...new Set(USER_PATHS.filter((path) => path.includes('.')).map((path) => path.slice(0, path.indexOf('.')))),
];

/** Saca los grupos que quedaron vacíos al sacar lo de quien usa ARCLI. */
function dropEmptyGroups(config: StoredConfig): void {
  for (const group of USER_GROUPS) {
    const value = config[group];

    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) {
      delete config[group];
    }
  }
}

/** `target` con lo de quien usa ARCLI tal como está en `source`: también saca lo que ahí no está. No toca lo demás. */
export function withUserSettings(target: StoredConfig, source: StoredConfig): StoredConfig {
  const result = structuredClone({ ...target });

  for (const path of USER_PATHS) {
    const value = getAtPath(source, path);

    if (value === undefined) {
      deleteAtPath(result, path);
    } else {
      setAtPath(result, path, structuredClone(value));
    }
  }

  dropEmptyGroups(result);

  return result;
}

/** Lo de un CUIT: la config sin lo de quien usa ARCLI. */
export function issuerSettings(config: StoredConfig): StoredConfig {
  return withUserSettings(config, {});
}
