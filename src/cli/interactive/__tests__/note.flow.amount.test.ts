import { afterEach, describe, expect, it, vi } from 'vitest';

import { BillingService } from '../../../modules/billing/billing.service';
import type { VoucherKindDefinition, VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { getVoucherKindByShortcut } from '../../../modules/catalog/voucher-kind-map';
import type { NoteState } from '../../../modules/interactive/note-input';
import type { StepMemo } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { systemClock } from '../../../services/time/system-clock';
import type { CliArcaRuntime } from '../../arca-runtime';
import { noteSteps } from '../note.flow';
import type { InteractiveSession } from '../session';

import { createScript } from './script';

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
}));

const session = {
  billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
  historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
  runtime: {
    config: {},
    context: { cuit: 20333333334 },
    cuit: 20333333334,
    environment: 'testing',
  } as unknown as CliArcaRuntime,
  service: new BillingService({ clock: systemClock }),
} as unknown as InteractiveSession;

const invoice: IssuedVoucher = {
  concept: 2,
  date: '20261001',
  documentNumber: 30709965812,
  documentTypeCode: 80,
  ivaAmount: 21,
  netAmount: 100,
  number: 14,
  total: 121,
};

function amountStep(shortcut: VoucherShortcut) {
  const step = noteSteps(session, 3, 'credito').find((candidate) => candidate.name === 'monto');
  const invoiceKind = getVoucherKindByShortcut(shortcut) as VoucherKindDefinition;
  const isLetterC = invoiceKind.letter === 'c';
  const state: NoteState = {
    invoice: isLetterC ? { ...invoice, ivaAmount: 0, netAmount: 121 } : invoice,
    invoiceKind,
    invoicePointOfSale: 3,
    kind: 'credito',
    target: 'factura',
  };

  // Fuera de `runWizard`: el paso no recuerda nada.
  const memo: StepMemo = { get: () => undefined, set: () => undefined };

  return () => step?.run(state, { memo });
}

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

// REV-45: en el asistente la NC no pasa del paso del monto si supera el total de la factura ("Parcial" ya elegido).
describe.each<VoucherShortcut>(['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec', 'rc'])(
  'monto de una NC sobre %s',
  (shortcut) => {
    it('no deja avanzar con un monto mayor que el total', async () => {
      script = createScript([[/Monto de la nota de crédito/, '121,01']]);

      await expect(amountStep(shortcut)()).rejects.toThrow(
        new RegExp(`No puede superar el total de (la|el) .+ 00003-00000014, de \\$ 121\\.$`),
      );
    });

    it('acepta el total justo', async () => {
      script = createScript([[/Monto de la nota de crédito/, '121']]);

      await expect(amountStep(shortcut)()).resolves.toEqual({
        amountCurrency: 'ARS',
        annulsTotal: false,
        totalAmount: 121,
      });
    });
  },
);
