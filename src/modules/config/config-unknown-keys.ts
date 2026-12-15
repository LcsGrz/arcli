import type { z } from 'zod';

import { isSameCbu } from '../../lib/identity/cbu';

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

type Shape = Readonly<Record<string, z.core.$ZodType>>;

/** Lo que el esquema conoce en ese nivel: un objeto con sus claves, una lista de objetos, o nada que recorrer. */
type Known = { readonly item: Shape; readonly kind: 'list' } | { readonly kind: 'object'; readonly shape: Shape };

function known(schema: z.core.$ZodType): Known | undefined {
  const def = schema._zod.def as {
    element?: z.core.$ZodType;
    innerType?: z.core.$ZodType;
    shape?: Shape;
    type: string;
  };

  if (WRAPPERS.has(def.type) && def.innerType) {
    return known(def.innerType);
  }

  if (def.type === 'object' && def.shape) {
    return { kind: 'object', shape: def.shape };
  }

  const item = def.type === 'array' && def.element ? known(def.element) : undefined;

  return item?.kind === 'object' ? { item: item.shape, kind: 'list' } : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Cada objeto escrito con las desconocidas de su pareja en `source`, por su CBU (la única lista es `cuentas`, y el CBU
 * es único en ella). Si el cambio le cambió el CBU, no hay pareja y no se conserva nada.
 */
function mergeUnknownItems(written: readonly unknown[], source: unknown, item: Shape): unknown[] {
  const previous = Array.isArray(source) ? source.filter(isPlainObject) : [];

  return written.map((current) => {
    const cbu = isPlainObject(current) && typeof current.cbu === 'string' ? current.cbu : undefined;
    const pair =
      cbu === undefined
        ? undefined
        : previous.find((candidate) => typeof candidate.cbu === 'string' && isSameCbu(candidate.cbu, cbu));

    if (!pair || !isPlainObject(current)) {
      return current;
    }

    return mergeUnknown(current, pair, item);
  });
}

function mergeUnknown(
  written: Record<string, unknown>,
  source: Record<string, unknown>,
  shape: Shape,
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

    const inner = known(schema);
    const current = result[key];

    if (inner?.kind === 'object' && isPlainObject(value) && isPlainObject(current)) {
      result[key] = mergeUnknown(current, value, inner.shape);
    } else if (inner?.kind === 'list' && Array.isArray(current)) {
      result[key] = mergeUnknownItems(current, value, inner.item);
    }
  }

  return result;
}

const CONFIG_SHAPE: Shape = arcliConfigSchema.shape;
const cuentas = known(arcliConfigSchema.shape.cuentas);
const ACCOUNT_SHAPE: Shape = cuentas?.kind === 'list' ? cuentas.item : {};

/**
 * Lo que se escribe (`written`, ya validado y sin lo que el esquema no conoce) con las claves desconocidas de `source`
 * de vuelta: las de una versión más nueva de ARCLI, si la persona volvió a una anterior. Se conservan las de primer
 * nivel, las de adentro de un objeto que el esquema conoce (`emisor.nuevoCampo`) y las de cada cuenta de `cuentas`,
 * emparejada por su CBU. `source` es el borrador con el cambio ya aplicado: lo que el cambio borró no vuelve.
 */
export function withUnknownKeys(written: StoredConfig, source: StoredConfig): StoredConfig {
  return mergeUnknown(written, source, CONFIG_SHAPE);
}

/**
 * Las cuentas que arma un cambio de cuentas (`bank-accounts.file.ts`), con las claves desconocidas de la misma cuenta
 * en `previous` (lo guardado en `cuentas` antes del cambio). Una cuenta nueva o con otro CBU no trae nada.
 */
export function withUnknownAccountKeys(
  accounts: ReadonlyArray<Record<string, unknown>>,
  previous: unknown,
): Array<Record<string, unknown>> {
  return mergeUnknownItems(accounts, previous, ACCOUNT_SHAPE) as Array<Record<string, unknown>>;
}
