import { describe, expect, it, vi } from 'vitest';

import { storedRecord } from '../../vat-book/__tests__/fixtures/vat-book-records';
import { lacksClientName, withClientName } from '../voucher-client-name';

/** Lo usan los listados (`comprobantes`) y el Libro IVA. */
describe('el nombre del cliente guardado con el documento del receptor', () => {
  const to = (receptorTipoDocumento: number) =>
    storedRecord({ receptorNombre: undefined, receptorNumeroDocumento: '12345678', receptorTipoDocumento });

  it('un DNI lo toma del cliente con ese número', async () => {
    expect(await withClientName(to(96), async () => ({ nombre: 'Ana Ficticia' }))).toMatchObject({
      receptorNombre: 'Ana Ficticia',
    });
  });

  it('un pasaporte no se busca: el cliente con ese número es otra persona', async () => {
    const findClient = vi.fn(async () => ({ nombre: 'Ana Ficticia' }));
    const record = to(94);

    expect(lacksClientName(record)).toBe(false);
    expect(await withClientName(record, findClient)).toBe(record);
    expect(findClient).not.toHaveBeenCalled();
  });
});
