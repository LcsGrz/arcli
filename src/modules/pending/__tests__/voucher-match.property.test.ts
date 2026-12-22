import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  EXPORT_CASES,
  exportRequest,
  exportRow,
  matchExport,
  matchWsfe,
  WSFE_CASES,
  wsfeRequest,
  wsfeRow,
} from './voucher-match.fixtures';

/*
 * Una solicitud contra su propio reflejo siempre es propia; con otro receptor, total o moneda, siempre es otro. En la E,
 * otro cliente u otro Id de solicitud solos nunca son propios, y los dos juntos son otro.
 */

const cents = fc.integer({ max: 10_000_000_000_000, min: 1 });
const money = (value: number) => value / 100;
const currency = fc.constantFrom('PES', 'DOL', '060');
const documentNumber = fc.integer({ max: 33_999_999_999, min: 1 });
/** Un número, como número o como el texto con más decimales que puede mandar ARCA. */
const written = (value: number, asText: boolean) => (asText ? `${value.toFixed(2)}00` : value);

const wsfe = fc
  .record({ currency, documentNumber, name: fc.constantFrom(...WSFE_CASES), net: cents, total: cents })
  .map(({ currency: MonId, documentNumber: DocNro, name, net, total }) => ({
    ...wsfeRequest(name),
    DocNro,
    ImpNeto: money(net),
    ImpTotal: money(total),
    MonId,
  }));
const exportVoucher = fc
  .record({
    client: fc.stringMatching(/^[A-Za-zÑñÁáÉé&.Łł’ЖжΩ株]{1,40}$/),
    currency,
    id: cents,
    name: fc.constantFrom(...EXPORT_CASES),
    total: cents,
  })
  .map(({ client, currency: Moneda_Id, id, name, total }) => ({
    ...exportRequest(name),
    Cliente: client,
    Id: id,
    Imp_total: money(total),
    Moneda_Id,
  }));

describe('matchVoucher, propiedades', () => {
  it('A, B, C, FCE, notas y recibos: el reflejo es propio', async () => {
    await fc.assert(
      fc.asyncProperty(wsfe, fc.boolean(), async (sent, asText) => {
        const row = {
          ...wsfeRow(sent),
          DocNro: asText ? String(sent.DocNro) : sent.DocNro,
          ImpNeto: written(sent.ImpNeto, asText),
          ImpTotal: written(sent.ImpTotal, asText),
        };

        expect(await matchWsfe(sent, row)).toMatchObject({ differences: [], notCompared: [], outcome: 'propio' });
      }),
    );
  });

  it('A, B, C, FCE, notas y recibos: otro receptor, total o moneda es otro', async () => {
    await fc.assert(
      fc.asyncProperty(wsfe, fc.constantFrom('DocNro', 'ImpTotal', 'MonId'), cents, async (sent, key, delta) => {
        const changed = {
          DocNro: sent.DocNro + delta,
          ImpTotal: money(Math.round(sent.ImpTotal * 100) + delta),
          MonId: sent.MonId === 'PES' ? 'DOL' : 'PES',
        }[key];

        expect(await matchWsfe(sent, { ...wsfeRow(sent), [key]: changed })).toMatchObject({ outcome: 'otro' });
      }),
    );
  });

  it('la E: el reflejo es propio', async () => {
    await fc.assert(
      fc.asyncProperty(exportVoucher, fc.boolean(), async (sent, asText) => {
        const row = {
          ...exportRow(sent),
          Id: asText ? String(sent.Id) : sent.Id,
          Imp_total: written(sent.Imp_total, asText),
        };

        expect(await matchExport(sent, row)).toMatchObject({ differences: [], notCompared: [], outcome: 'propio' });
      }),
    );
  });

  it('la E: otro país, total o moneda es otro', async () => {
    await fc.assert(
      fc.asyncProperty(
        exportVoucher,
        fc.constantFrom('Dst_cmp', 'Imp_total', 'Moneda_Id'),
        cents,
        async (sent, key, delta) => {
          const changed = {
            Dst_cmp: sent.Dst_cmp + 1,
            Imp_total: money(Math.round(sent.Imp_total * 100) + delta),
            Moneda_Id: sent.Moneda_Id === 'PES' ? 'DOL' : 'PES',
          }[key];

          expect(await matchExport(sent, { ...exportRow(sent), [key]: changed })).toMatchObject({ outcome: 'otro' });
        },
      ),
    );
  });

  it('la E: solo otro cliente o solo otro Id es dudoso, y los dos son otro', async () => {
    await fc.assert(
      fc.asyncProperty(exportVoucher, cents, async (sent, delta) => {
        const client = { Cliente: `${sent.Cliente}x` };
        const request = { Id: sent.Id + delta };
        const against = (changes: object) => matchExport(sent, { ...exportRow(sent), ...changes });

        expect(await against(client)).toMatchObject({ differences: ['client'], outcome: 'dudoso' });
        expect(await against(request)).toMatchObject({ differences: ['requestId'], outcome: 'dudoso' });
        expect(await against({ ...client, ...request })).toMatchObject({ outcome: 'otro' });
      }),
    );
  });
});
