import { describe, expect, it } from 'vitest';

import type { StoredClient } from '../../../modules/clients/client-store';
import { formatForeign } from '../../../modules/clients/clients.presenter';
import { stripAnsi } from '../../../ui';
import { savedClientRows } from '../client-rows';

/** Un cliente del exterior se ve igual en la lista del asistente y en `arcli clientes` (`formatForeign`). */

const stored = (data: Partial<StoredClient>) =>
  ({ createdAt: '', id: 'x', nombre: 'Globex Corp.', updatedAt: '', ...data }) as StoredClient;

describe('savedClientRows: el cliente del exterior', () => {
  it.each([
    ['por código, sin nombre del país', stored({ pais: 212 })],
    [
      'con el nombre que dio ARCA',
      stored({ extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } }, pais: 212 }),
    ],
  ])('%s: como en la lista de clientes', (_case, client) => {
    const [row] = savedClientRows([client]);

    expect(stripAnsi(row?.label ?? '')).toContain(stripAnsi(formatForeign(client) ?? '-'));
  });
});
