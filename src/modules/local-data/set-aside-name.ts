/**
 * Cómo se llama una base apartada (`<base>.<motivo>-<día>-<hora>[-n].db`): lo usan services/data al apartarla y al
 * listarlas, y el panel de `arcli datos` para mostrarla corta. Una sola fuente para el nombre en el disco.
 */

/**
 * Por qué se apartó: `rota` (estaba dañada y se repuso) o `reemplazada` (al restaurar una copia). Decidido el 9/12/2026:
 * antes la dañada se apartaba como `danada`.
 */
export type SetAsideReason = 'reemplazada' | 'rota';

/**
 * El motivo de las dañadas apartadas antes del 9/12/2026 (`<base>.danada-…`): se siguen reconociendo (se listan, se
 * reponen desde ellas, se muestran) como `rota`, pero ya no se crean. Nunca se renombran: no se toca lo apartado.
 */
const LEGACY_DAMAGED = 'danada';

const SET_ASIDE_NAME = new RegExp(
  `^(.+)\\.(rota|${LEGACY_DAMAGED}|reemplazada)-(\\d{4}-\\d{2}-\\d{2}-\\d{6})(?:-(\\d+))?\\.db$`,
);

export interface SetAsideName {
  /** `comprobantes`, `clientes`. */
  readonly base: string;
  /** Del segundo apartado: `-2`, `-3` (`1` si no tiene). */
  readonly counter: number;
  /** Las `danada-…` viejas, como `rota`. */
  readonly reason: SetAsideReason;
  /** `2026-11-28-100200`, hora argentina. */
  readonly stamp: string;
}

/** `comprobantes.rota-2026-11-28-100200.db` (con `counter` 2 o más, `…-100200-2.db`). */
export function setAsideFileName(base: string, reason: SetAsideReason, stamp: string, counter = 1): string {
  return `${base}.${reason}-${stamp}${counter === 1 ? '' : `-${counter}`}.db`;
}

/** Las partes del nombre de una apartada (sin carpeta), o `undefined` si no es una. */
export function parseSetAsideName(name: string): SetAsideName | undefined {
  const match = SET_ASIDE_NAME.exec(name);

  if (!match) {
    return undefined;
  }

  const [, base = '', reason = '', stamp = '', counter = '1'] = match;

  return { base, counter: Number(counter), reason: reason === 'reemplazada' ? 'reemplazada' : 'rota', stamp };
}

/**
 * Cómo se muestra en el panel de `arcli datos`: sin la base (va bajo su título), sin `.db` y una `danada-…` vieja como
 * `rota-…`, así entra a 40 columnas (`reemplazada-2026-11-28-100200`). Un nombre que no es de apartada, sin `.db`.
 */
export function setAsideLabel(name: string): string {
  const parsed = parseSetAsideName(name);

  if (parsed === undefined) {
    return name.replace(/\.db$/, '');
  }

  return `${parsed.reason}-${parsed.stamp}${parsed.counter === 1 ? '' : `-${parsed.counter}`}`;
}
