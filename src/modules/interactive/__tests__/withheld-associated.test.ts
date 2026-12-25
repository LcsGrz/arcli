import { describe, expect, it } from 'vitest';

import { getVoucherKindByArcaType, VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { associatedKindGroups } from '../associated-kinds';
import { buildEquivalentCommand } from '../equivalent-command';
import { buildNoteInput, type NoteState } from '../note-input';

/** Una nota del asistente sobre un A sujeto a retención. */

const names = (facturaA?: 'comun') =>
  associatedKindGroups('credito', facturaA).flatMap(({ options }) => options.map(({ name }) => name));

describe('¿Sobre qué comprobante?', () => {
  it('sin `emisor.facturaA` no cambia; configurada, cada A tiene al lado su sujeto a retención', () => {
    const before = names();
    const after = names('comun');

    expect(before.filter((name) => name.includes('retención'))).toEqual([]);
    expect(after.filter((name) => !name.includes('retención'))).toEqual(before);
    expect(after.filter((name) => name.includes('retención'))).toEqual([
      'Factura A sujeta a retención',
      'Nota de crédito A sujeta a retención',
      'Nota de débito A sujeta a retención',
      'Recibo A sujeto a retención',
    ]);
    expect(after.indexOf('Factura A sujeta a retención')).toBe(after.indexOf('Factura A') + 1);
  });
});

describe('el asociado elegido', () => {
  const inputOver = (invoiceKind: NoteState['invoiceKind'], facturaA?: 'comun') =>
    buildNoteInput(
      {
        concept: 'servicios',
        documentNumber: 30709965812,
        documentType: 'cuit',
        invoice: {
          currency: 'PES',
          date: '20261110',
          documentNumber: 30709965812,
          documentTypeCode: 80,
          ivaAmount: 210,
          netAmount: 1000,
          number: 12,
          result: 'A',
          total: 1210,
        },
        invoiceKind,
        ivaCondition: 'responsable-inscripto',
        ivaRate: '21',
        kind: 'credito',
        target: 'factura',
        totalAmount: 1210,
      },
      { config: { emisor: { facturaA } }, issuerCuit: 20111111112, pointOfSale: 3 },
    );

  it('va con su código, y el comando equivalente lo pide con `--at`', () => {
    const input = inputOver(getVoucherKindByArcaType(51)!);
    const command = buildEquivalentCommand(input, { environment: 'testing', platform: 'darwin' });

    expect(input).toMatchObject({ associatedVoucher: { shortcut: 'fa', tipo: 51 }, shortcut: 'nca' });
    expect(command).toContain('--at 51');
    expect(command).not.toContain('--ac ');
  });

  it('el común va como siempre, con `--ac fa`', () => {
    const input = inputOver(VOUCHER_KIND_MAP.fa);

    expect(input.associatedVoucher?.tipo).toBeUndefined();
    expect(buildEquivalentCommand(input, { environment: 'testing', platform: 'darwin' })).toContain('--ac fa');
  });

  it('con `emisor.facturaA` configurada el común también lleva `--at`: `--ac fa` puede ser cualquiera de los dos', () => {
    const command = buildEquivalentCommand(inputOver(VOUCHER_KIND_MAP.fa, 'comun'), {
      environment: 'testing',
      platform: 'darwin',
    });

    expect(command).toContain('--at 1 ');
    expect(command).not.toContain('--ac ');
  });
});
