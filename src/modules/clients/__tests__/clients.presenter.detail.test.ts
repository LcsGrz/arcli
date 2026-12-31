import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { noticePanel } from '../../../ui/components';
import { stripAnsi } from '../../../ui/primitives';
import { SAVED_REMOVAL_NOTE } from '../../local-data/local-save.presenter';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import type { StoredClient } from '../client-store';
import {
  formatClientAsText,
  formatClientRemovedText,
  serializeClientDetail,
  serializeClientResult,
  serializeClientVoucher,
  serializeRemovedClient,
} from '../clients.presenter';

import { companyClient, foreignClient } from './client-store.fixtures';

/**
 * Lo que suman `ver`, `agregar`, `editar` y `eliminar` al `Cliente` (CLIENTES-1 PR 2, diseño "JSON" y P3):
 * `ultimosComprobantes`, `avisos`, `eliminado` y los últimos comprobantes en la ficha.
 */

const client: StoredClient = {
  ...companyClient(),
  createdAt: '2026-11-20T15:00:00.000Z',
  id: 'cliente-1',
  updatedAt: '2026-11-21T15:00:00.000Z',
};

const voucher = (overrides: Partial<StoredVoucherRecord> = {}): StoredVoucherRecord => ({
  cae: '76100000000007',
  fecha: '2026-11-27',
  fuente: 'emitido',
  numero: 7,
  puntoVenta: 2,
  savedAt: '2026-11-28T15:00:00.000Z',
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 700_050,
  ...overrides,
});

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯═\s]+/g, ' ');

describe('serializeClientVoucher', () => {
  it('cada comprobante con su nombre, la fecha YYYY-MM-DD y el total en pesos', () => {
    expect(serializeClientVoucher(voucher())).toEqual({
      cae: '76100000000007',
      comprobante: 'Factura C',
      fecha: '2026-11-27',
      numero: 7,
      puntoVenta: 2,
      tipoArca: 11,
      total: 7000.5,
    });
  });

  it('en otra moneda, el total por la cotización guardada; sin cotización, null', () => {
    expect(
      serializeClientVoucher(voucher({ cotizacion: '1515.500000', moneda: 'DOL', totalCentavos: 10_000 })).total,
    ).toBe(151_550);
    expect(serializeClientVoucher(voucher({ moneda: 'DOL', totalCentavos: 10_000 })).total).toBeNull();
    expect(serializeClientVoucher(voucher({ moneda: 'PES' })).total).toBe(7000.5);
  });
});

describe('lo que suman los comandos al Cliente', () => {
  it('ver: ultimosComprobantes; agregar y editar: avisos; eliminar: quién era', () => {
    expect(serializeClientDetail(client, [voucher()])).toMatchObject({
      id: 'cliente-1',
      ultimosComprobantes: [{ numero: 7 }],
    });
    expect(serializeClientResult({ client, warnings: [] })).toMatchObject({ avisos: [], id: 'cliente-1' });
    expect(serializeClientDetail(client, [], ['aviso'])).toMatchObject({ avisos: ['aviso'], ultimosComprobantes: [] });
    expect(serializeRemovedClient(client, ['aviso'])).toMatchObject({ avisos: ['aviso'] });
    expect(serializeRemovedClient(client)).toEqual({
      avisos: [],
      eliminado: { alias: 'loro', id: 'cliente-1', nombre: 'Distribuidora Ñandú SRL' },
    });
    expect(serializeRemovedClient({ ...client, alias: undefined })).toMatchObject({ eliminado: { alias: null } });
  });
});

describe('formatClientAsText con los últimos comprobantes', () => {
  it('la tabla, con el número, y de dónde salen', () => {
    const shown = plain(formatClientAsText(client, { latest: { environment: 'testing', vouchers: [voucher()] } }));

    expect(shown).toMatch(/00002-00000007 27\/11\/2026 Factura C \$ 7\.000,50/);
    expect(shown).toContain('de esta computadora en testing');
  });

  // Sin comprobantes, el aviso gris de toda lista vacía con el título de la tabla, no una fila; la leyenda, debajo.
  it('sin ninguno, el aviso gris titulado en lugar de la tabla, con la leyenda debajo', () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    const shown = formatClientAsText(client, { latest: { environment: 'produccion', vouchers: [] } });
    const notice = noticePanel('Ninguno guardado para este cliente.', 'muted', 'note', 'Últimos comprobantes');

    expect(shown).toContain(notice);
    expect(stripAnsi(shown.slice(shown.indexOf(notice) + notice.length))).toContain(
      'Los de esta computadora en producción',
    );
  });

  it('sin ninguno lo dice; uno del exterior también tiene la tabla (por el vínculo)', () => {
    expect(plain(formatClientAsText(client, { latest: { environment: 'produccion', vouchers: [] } }))).toContain(
      'Ninguno guardado',
    );

    const foreign = { ...client, ...foreignClient(), numeroDocumento: undefined, tipoDocumento: undefined };

    expect(
      plain(formatClientAsText(foreign, { latest: { environment: 'testing', vouchers: [voucher({ tipo: 19 })] } })),
    ).toContain('Factura de exportación E');
  });
});

describe('eliminar en texto', () => {
  it('lo que se dice antes y después', () => {
    expect(SAVED_REMOVAL_NOTE).toMatch(/7 días/);
    expect(plain(formatClientRemovedText(client))).toContain('Se eliminó Distribuidora Ñandú SRL');
  });
});
