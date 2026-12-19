import { describe, expect, it } from 'vitest';

import { companyClient } from '../../clients/__tests__/client-store.fixtures';
import type { StoredClient } from '../../clients/client-store';
import { savedClientWithoutInvoice } from '../../interactive/saved-client-choice';
import { savedConditionDoesNotFit } from '../billing.saved-client';

/** Un cliente guardado con `condicionIva`; el resto, el de la empresa de los fixtures. */
function stored(condicionIva: number, overrides: Partial<StoredClient> = {}): StoredClient {
  return {
    ...companyClient({ condicionIva, nombre: 'ACME S.A.' }),
    createdAt: '2026-12-01T10:00:00.000Z',
    id: '4b0c1e2a-0000-4000-8000-000000000001',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

// La condición sigue la oración en minúscula, salvo la sigla: "es IVA liberado", no "es iVA liberado".
describe('la condición frente al IVA en medio del error del cliente guardado', () => {
  it.each([
    [10, 'IVA liberado'],
    [15, 'IVA no alcanzado'],
    [1, 'responsable inscripto'],
  ])('al no servir para la letra (%i): "%s"', (code, label) => {
    expect(savedConditionDoesNotFit(stored(code), 'fa').error).toBe(
      `El cliente "loro" (ACME S.A.) es ${label}: no va en una factura A.`,
    );
  });

  it('sin documento: "es IVA liberado"', () => {
    const client = stored(10, { numeroDocumento: undefined, tipoDocumento: undefined });

    expect(savedClientWithoutInvoice(client)?.error).toContain('no tiene documento y es IVA liberado:');
  });
});
