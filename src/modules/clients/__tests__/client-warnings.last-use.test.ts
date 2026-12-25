import { describe, expect, it } from 'vitest';

import { describeSavedClientUse } from '../client-warnings.presenter';

const UUID = '4b0c1e2a-0000-4000-8000-000000000001';
const failure = new Error('disk I/O error');

// Un cliente sin alias (facturado con `--cliente <CUIT>`) se nombraba por su id, un UUID que nadie reconoce.
describe('el aviso del último uso que no se pudo anotar', () => {
  it('sin alias, no nombra al cliente por su id', () => {
    const [text = ''] = describeSavedClientUse({ savedClient: { id: UUID }, savedClientUseFailed: failure });

    expect(text).toMatch(/^No se pudo anotar el último uso del cliente \(disk I\/O error\): lo emitido no cambia\./);
    expect(text).not.toContain(UUID);
  });

  it('con alias, lo nombra por el alias', () => {
    expect(
      describeSavedClientUse({ savedClient: { alias: 'loro', id: UUID }, savedClientUseFailed: failure })[0],
    ).toMatch(/^No se pudo anotar el último uso del cliente loro \(disk I\/O error\)/);
  });

  it('sin falla, nada', () => {
    expect(describeSavedClientUse({ savedClient: { id: UUID } })).toEqual([]);
  });
});
