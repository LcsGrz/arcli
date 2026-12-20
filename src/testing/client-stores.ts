import { clientAlreadyExistsError, clientChangedError, clientNotFoundError } from '../modules/clients/client-errors';
import { clientMatchesSearch, parseClientRef } from '../modules/clients/client-rules';
import type { ClientChanges, ClientData, ClientStore, StoredClient } from '../modules/clients/client-store';

/**
 * Una base de clientes en memoria para los tests del núcleo (CLIENTES-1 PR 2): contesta como el adaptador de SQLite en
 * lo que miran los casos de uso (único por documento y alias, `CLIENT_NOT_FOUND`, `CLIENT_CHANGED`), sin validar los
 * datos ni normalizarlos. Anota qué se llamó y cada `update` y `create`, aunque haya fallado.
 */
export interface MemoryClientStore extends ClientStore {
  readonly calls: string[];
  readonly created: ClientData[];
  readonly updates: Array<{ readonly changes: ClientChanges; readonly id: string }>;
}

/** Cada operación avanza un segundo desde el 20/11/2026 a las 12:00 de Argentina. */
export function memoryClientStore(initial: readonly ClientData[] = []): MemoryClientStore {
  const rows = new Map<string, StoredClient & { removed?: boolean }>();
  const calls: string[] = [];
  const created: ClientData[] = [];
  const updates: Array<{ readonly changes: ClientChanges; readonly id: string }> = [];
  let tick = 0;
  const now = () => new Date(Date.parse('2026-11-20T15:00:00.000Z') + 1000 * tick++).toISOString();
  const active = () => [...rows.values()].filter((row) => !row.removed);

  const assertUnique = (data: ClientData, except?: string) => {
    const others = active().filter((row) => row.id !== except);

    if (data.numeroDocumento && others.some((row) => row.numeroDocumento === data.numeroDocumento)) {
      throw clientAlreadyExistsError('documento');
    }

    if (data.alias && others.some((row) => row.alias === data.alias)) {
      throw clientAlreadyExistsError('alias');
    }
  };

  const find = (id: string) => {
    const row = rows.get(id);

    if (!row || row.removed) {
      throw clientNotFoundError(id);
    }

    return row;
  };

  const store: MemoryClientStore = {
    calls,
    created,
    async create(data) {
      calls.push('create');
      created.push(data);
      assertUnique(data);

      const stamp = now();
      const row: StoredClient = { ...data, createdAt: stamp, id: `cliente-${rows.size + 1}`, updatedAt: stamp };

      rows.set(row.id, row);

      return row;
    },
    async findByAlias(alias) {
      calls.push('findByAlias');

      return active().find((row) => row.alias === alias);
    },
    async findByDocument(numeroDocumento) {
      calls.push('findByDocument');

      return active().find((row) => row.numeroDocumento === numeroDocumento);
    },
    async findById(id) {
      calls.push('findById');

      return active().find((row) => row.id === id);
    },
    async list(filter) {
      calls.push('list');

      return active().filter((row) => !filter || clientMatchesSearch(row, filter));
    },
    async remove(id) {
      calls.push('remove');
      rows.set(id, { ...find(id), removed: true });
    },
    async resolve(ref) {
      calls.push('resolve');

      const parsed = parseClientRef(ref);
      // Los ids de esta base (`cliente-1`) no son UUID: se aceptan tal cual, como el adaptador acepta el suyo.
      const found = active().find(
        (row) =>
          row.id === ref.trim() ||
          (parsed.kind === 'document' ? row.numeroDocumento === parsed.value : row.alias === parsed.value),
      );

      if (!found) {
        throw clientNotFoundError(ref.trim());
      }

      return found;
    },
    async touch(id) {
      calls.push('touch');
      rows.set(id, { ...find(id), lastUsedAt: now() });
    },
    async update(id, changes, { expectedUpdatedAt }) {
      calls.push('update');
      updates.push({ changes, id });

      const row = find(id);

      if (row.updatedAt !== expectedUpdatedAt) {
        throw clientChangedError();
      }

      const next: Record<string, unknown> = { ...row };

      for (const [key, value] of Object.entries(changes)) {
        if (value === null) {
          delete next[key];
        } else if (value !== undefined) {
          next[key] = value;
        }
      }

      const updated = { ...(next as unknown as StoredClient), updatedAt: now() };

      assertUnique(updated, id);
      rows.set(id, updated);

      return updated;
    },
    updates,
  };

  for (const data of initial) {
    const stamp = now();
    const id = `cliente-${rows.size + 1}`;

    rows.set(id, { ...data, createdAt: stamp, id, updatedAt: stamp });
  }

  return store;
}
