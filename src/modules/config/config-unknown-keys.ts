import type { z } from 'zod';

import { arcliConfigSchema } from './config.schemas';
import type { StoredConfig } from './config-store';

/** Los envoltorios que no cambian la forma del objeto de adentro. */
const WRAPPERS: ReadonlySet<string> = new Set([
  'default',
  'nonoptional',
  'nullable',
  'optional',
  'prefault',
  'readonly',
]);

/** Las claves que el esquema conoce en ese nivel, o `undefined` si ahí no hay un objeto (`cuentas` es una lista). */
function knownShape(schema: z.core.$ZodType): Readonly<Record<string, z.core.$ZodType>> | undefined {
  const def = schema._zod.def as { innerType?: z.core.$ZodType; shape?: Record<string, z.core.$ZodType>; type: string };

  if (WRAPPERS.has(def.type) && def.innerType) {
    return knownShape(def.innerType);
  }

  return def.type === 'object' ? def.shape : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergeUnknown(
  written: Record<string, unknown>,
  source: Record<string, unknown>,
  shape: Readonly<Record<string, z.core.$ZodType>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...written };

  for (const [key, value] of Object.entries(source)) {
    const schema = Object.hasOwn(shape, key) ? shape[key] : undefined;

    if (!schema) {
      if (!Object.hasOwn(result, key)) {
        result[key] = structuredClone(value);
      }

      continue;
    }

    const innerShape = knownShape(schema);
    const current = result[key];

    if (innerShape && isPlainObject(value) && isPlainObject(current)) {
      result[key] = mergeUnknown(current, value, innerShape);
    }
  }

  return result;
}

/**
 * Lo que se escribe (`written`, ya validado y sin lo que el esquema no conoce) con las claves desconocidas de `source`
 * de vuelta: las de una versión más nueva de ARCLI, si la persona volvió a una anterior. Se conservan las de primer
 * nivel y las de adentro de un objeto que el esquema conoce (`emisor.nuevoCampo`); las de adentro de una lista
 * (`cuentas`) no. `source` es el borrador con el cambio ya aplicado: lo que el cambio borró no vuelve.
 */
export function withUnknownKeys(written: StoredConfig, source: StoredConfig): StoredConfig {
  return mergeUnknown(written, source, knownShape(arcliConfigSchema) ?? {});
}
