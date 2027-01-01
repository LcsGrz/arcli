import { describe, expect, it } from 'vitest';

import {
  EXPORT_CREDIT_NOTE_KIND,
  EXPORT_DEBIT_NOTE_KIND,
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
} from '../../catalog/export-kinds';
import type { VoucherShortcut } from '../../catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP, VOUCHER_SHORTCUTS } from '../../catalog/voucher-kind-map';
import type { ExportIssuedVoucher } from '../../export/export.types';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { issuedVoucherActions } from '../voucher-actions';

const VOUCHER: IssuedVoucher = {
  cae: '76000000000001',
  concept: 2,
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  emissionType: 'CAE',
  ivaAmount: 0,
  netAmount: 100,
  number: 1,
  result: 'A',
  total: 100,
};

const EXPORT: ExportIssuedVoucher = {
  activities: [],
  arcaType: 19,
  cae: '76443017205075',
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.5,
  exportType: 2,
  number: 1,
  pointOfSale: 4,
  result: 'A',
  total: 1500,
};

const wsfe = (shortcut: VoucherShortcut, fields: Partial<IssuedVoucher> = {}) =>
  issuedVoucherActions(
    { service: 'wsfe', voucher: { ...VOUCHER, ...fields }, voucherKind: VOUCHER_KIND_MAP[shortcut] },
    undefined,
    '20261120',
  );

const wsfex = (voucherKind: ExportVoucherKind, fields: Partial<ExportIssuedVoucher> = {}) =>
  issuedVoucherActions(
    { service: 'wsfex', voucher: { ...EXPORT, arcaType: voucherKind.arcaType, ...fields }, voucherKind },
    undefined,
    '20261120',
  );

const ALL = { creditNote: true, debitNote: true, repeat: true };
const NOTES = { creditNote: true, debitNote: true, repeat: false };
const NONE = { creditNote: false, debitNote: false, repeat: false };

describe('qué se puede hacer desde un comprobante que se está viendo', () => {
  const EXPECTED: Record<VoucherShortcut, object> = {
    fa: ALL,
    fb: ALL,
    fc: ALL,
    fcea: ALL,
    fceb: ALL,
    fcec: ALL,
    ra: ALL,
    rb: ALL,
    rc: ALL,
    nca: NOTES,
    ncb: NOTES,
    ncc: NOTES,
    nda: NOTES,
    ndb: NOTES,
    ndc: NOTES,
    ncea: { creditNote: false, debitNote: true, repeat: false },
    nceb: { creditNote: false, debitNote: true, repeat: false },
    ncec: { creditNote: false, debitNote: true, repeat: false },
    ndea: { creditNote: true, debitNote: false, repeat: false },
    ndeb: { creditNote: true, debitNote: false, repeat: false },
    ndec: { creditNote: true, debitNote: false, repeat: false },
  };

  it.each(VOUCHER_SHORTCUTS)('%s', (shortcut) => {
    expect(wsfe(shortcut)).toEqual(EXPECTED[shortcut]);
  });

  it('factura E de servicios: las dos notas y repetir', () => {
    expect(wsfex(EXPORT_VOUCHER_KIND)).toEqual(ALL);
  });

  it('nota de débito E de servicios: solo una nota de crédito la ajusta', () => {
    expect(wsfex(EXPORT_DEBIT_NOTE_KIND)).toEqual({ creditNote: true, debitNote: false, repeat: false });
  });

  it('nota de crédito E de servicios: ninguna nota la ajusta', () => {
    expect(wsfex(EXPORT_CREDIT_NOTE_KIND)).toEqual(NONE);
  });

  it.each([EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND])('$shortcut de bienes: las dos notas', (kind) => {
    expect(wsfex(kind, { exportType: 1 })).toEqual(NOTES);
  });

  it('sin CAE no hay nada que ofrecer', () => {
    expect(wsfe('fc', { cae: undefined })).toEqual(NONE);
    expect(wsfex(EXPORT_VOUCHER_KIND, { cae: undefined })).toEqual(NONE);
  });

  it('con un documento que ARCLI no maneja, tampoco', () => {
    expect(wsfe('fb', { documentNumber: 1, documentTypeCode: 30 })).toEqual(NONE);
  });
});
