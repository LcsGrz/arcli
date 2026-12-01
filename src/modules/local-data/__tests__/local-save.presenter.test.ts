import { describe, expect, it } from 'vitest';

import { billingResult, exportResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import type { LocalSaveReport } from '../../vouchers/voucher-record-saving';
import {
  describeLocalSave,
  describeLocalSaves,
  localSaveOfBilling,
  localSaveOfExport,
  type LocalSaveSubject,
  serializeLocalSave,
} from '../local-save.presenter';

/** Los avisos del guardado en esta computadora (LIBRO-1 PR 2): textos y `guardadoLocal`, sin panel. */

const subject = (
  number: number,
  report: LocalSaveReport,
  partial: Partial<Omit<LocalSaveSubject, 'number' | 'report'>> = {},
): LocalSaveSubject => ({
  cae: `751234567890${number}`,
  environment: 'testing',
  number,
  pointOfSale: 3,
  report,
  shortcut: 'fc',
  ...partial,
});

describe('serializeLocalSave', () => {
  it.each<[LocalSaveReport | undefined, unknown]>([
    [undefined, null],
    [{ kind: 'saved' }, { guardado: true }],
    [{ kind: 'already-saved' }, { guardado: true }],
    [{ kind: 'cae-on-other-number', saved: { numero: 41, puntoVenta: 3, tipo: 11 } }, { guardado: true }],
    [
      { kind: 'failed', reason: 'locked' },
      { guardado: false, motivo: 'base-tomada' },
    ],
    [
      { kind: 'skipped', reason: 'read-only' },
      { guardado: false, motivo: 'solo-lectura' },
    ],
    [
      { kind: 'failed', reason: 'interrupted' },
      { guardado: false, motivo: 'interrumpido' },
    ],
    [
      { kind: 'failed', reason: 'unexpected' },
      { guardado: false, motivo: 'inesperado' },
    ],
    [
      { cuit: '20111111113', kind: 'failed', reason: 'invalid-cuit' },
      { guardado: false, motivo: 'no-disponible' },
    ],
  ])('%j → %j', (report, json) => {
    expect(serializeLocalSave(report)).toEqual(json);
  });
});

describe('describeLocalSaves', () => {
  it('lista los números de un grupo uno por uno, ordenados: 42, 43 y 44', () => {
    const [notice] = describeLocalSaves([
      subject(44, { kind: 'skipped', reason: 'locked' }),
      subject(42, { kind: 'failed', reason: 'locked' }),
      subject(43, { kind: 'skipped', reason: 'locked' }),
    ]);

    expect(notice?.text).toMatch(/No los vuelvas a emitir/);
    expect(notice?.items).toEqual([
      'fc 42, 43 y 44 del punto de venta 3: la base la está usando otro ARCLI. Se guardan la próxima vez que los consultes con `arcli consultar fc <número> --pv 3 --testing`.',
    ]);
  });

  it('agrupa por razón, tipo y punto de venta: un renglón por grupo, un solo aviso', () => {
    const notices = describeLocalSaves([
      subject(42, { kind: 'failed', reason: 'damaged' }),
      subject(43, { kind: 'failed', reason: 'locked' }),
      subject(44, { kind: 'skipped', reason: 'locked' }),
      subject(7, { kind: 'skipped', reason: 'locked' }, { pointOfSale: 5, shortcut: 'fb' }),
    ]);

    expect(notices).toHaveLength(1);
    expect(notices[0]?.items).toEqual([
      expect.stringMatching(/^fc 42 del punto de venta 3: la base está dañada/),
      expect.stringMatching(/^fc 43 y 44 del punto de venta 3: la base la está usando otro ARCLI/),
      expect.stringMatching(/^fb 7 del punto de venta 5: .*`arcli consultar fb <número> --pv 5 --testing`/),
    ]);
  });

  it('uno solo: el aviso con el CAE y el comando para verlo, sin lista', () => {
    expect(describeLocalSaves([subject(42, { kind: 'failed', reason: 'disk-full' })])).toEqual([
      {
        text: 'El comprobante está emitido (CAE 75123456789042), pero no se pudo guardar en esta computadora: no hay lugar en el disco. No lo vuelvas a emitir: se guarda la próxima vez que lo consultes con `arcli consultar fc 42 --pv 3 --testing`.',
      },
    ]);
  });

  it('lo demás no se repite: la copia que falló en cada guardado de un lote es un aviso', () => {
    const report: LocalSaveReport = { backupFailed: { reason: 'disk-full' }, kind: 'saved' };

    expect(describeLocalSaves([subject(42, report), subject(43, report)])).toEqual([
      { text: 'Se guardó, pero no se pudo hacer la copia diaria: no hay lugar en el disco.' },
    ]);
  });
});

describe('describeLocalSave', () => {
  it('la base repuesta sin una apartada (faltaba): de qué copia', () => {
    expect(
      describeLocalSave(subject(42, { kind: 'saved', recovered: { restoredFrom: 'copias/comprobantes-1.db' } })),
    ).toEqual(['La base no estaba: se repuso desde la copia `comprobantes-1.db`.']);
  });

  it('la base dañada sin copia: se empezó una nueva', () => {
    expect(
      describeLocalSave(subject(42, { kind: 'saved', recovered: { setAside: 'datos/comprobantes.danada-1.db' } })),
    ).toEqual([
      'La base estaba dañada: quedó apartada como `comprobantes.danada-1.db` y se empezó una nueva, vacía. Lo guardado antes quedó en la apartada.',
    ]);
  });

  it('un CUIT de la config inválido: lo dice y cómo corregirlo', () => {
    const [notice] = describeLocalSave(subject(42, { cuit: '20111111113', kind: 'failed', reason: 'invalid-cuit' }));

    expect(notice).toMatch(/el CUIT de la configuración \(20111111113\) no es válido/);
    expect(notice).toMatch(/`arcli config establecer cuit <CUIT>`/);
  });

  it.each(['replaced', 'cae-on-other-number'] as const)('%s: solo en producción', (kind) => {
    const report: LocalSaveReport =
      kind === 'replaced'
        ? { kind, previousCae: '75999999999999' }
        : { kind, saved: { numero: 41, puntoVenta: 3, tipo: 11 } };

    expect(describeLocalSave(subject(42, report))).toEqual([]);
    expect(describeLocalSave(subject(42, report, { environment: 'produccion' }))).toHaveLength(1);
  });
});

describe('localSaveOfBilling y localSaveOfExport', () => {
  const failed: LocalSaveReport = { kind: 'failed', reason: 'locked' };

  it('A/B/C: el número es el que informó ARCA y, si no informó, el enviado', () => {
    const base = billingResult({}, { localRecord: failed });
    const withNumbers = (arcaNumber: number | undefined, voucherNumber: number | undefined) =>
      localSaveOfBilling({ ...base, response: { ...base.response, arcaNumber }, voucherNumber });

    expect(withNumbers(16, 15)).toEqual({
      cae: '76123456789012',
      environment: 'testing',
      number: 16,
      pointOfSale: 2,
      report: failed,
      shortcut: 'fa',
    });
    expect(withNumbers(undefined, 15)?.number).toBe(15);
    expect(withNumbers(undefined, undefined)).toBeUndefined();
  });

  it('A/B/C sin guardado (sin base) o sin CAE: nada que avisar', () => {
    const base = billingResult({}, { localRecord: failed });

    expect(localSaveOfBilling(billingResult())).toBeUndefined();
    expect(localSaveOfBilling({ ...base, response: { ...base.response, cae: null } })).toBeUndefined();
  });

  it('E: el número es el que informó ARCA y, si no informó, el enviado', () => {
    const base = exportResult({ Cbte_nro: 12 }, { localRecord: failed });

    expect(localSaveOfExport({ ...base, response: { ...base.response, arcaNumber: 13 } })).toEqual({
      cae: '76111111111111',
      environment: 'testing',
      number: 13,
      pointOfSale: 4,
      report: failed,
      shortcut: 'fe',
    });
    expect(localSaveOfExport(base)?.number).toBe(12);
  });

  it('E sin guardado (sin base) o sin CAE: nada que avisar', () => {
    const base = exportResult({}, { localRecord: failed });

    expect(localSaveOfExport(exportResult())).toBeUndefined();
    expect(localSaveOfExport({ ...base, response: { ...base.response, cae: null } })).toBeUndefined();
  });
});

describe('los textos del guardado (revisión de mutantes del PR #348)', () => {
  it('un CUIT inválido en un lote: el grupo sin el CUIT lo dice igual, sin paréntesis vacío', () => {
    const [notice] = describeLocalSaves([
      subject(42, { cuit: '20111111113', kind: 'failed', reason: 'invalid-cuit' }),
      subject(7, { kind: 'skipped', reason: 'invalid-cuit' }, { shortcut: 'fb' }),
    ]);

    expect(notice?.items).toEqual([
      expect.stringMatching(/^fc 42 del punto de venta 3: el CUIT de la configuración \(20111111113\) no es válido\./),
      expect.stringMatching(/^fb 7 del punto de venta 3: el CUIT de la configuración no es válido\./),
    ]);
  });

  it('la base dañada repuesta desde una copia: lo de después de la copia quedó en la apartada', () => {
    expect(
      describeLocalSave(
        subject(42, {
          kind: 'saved',
          recovered: { restoredFrom: 'copias/comprobantes-2026-11-17.db', setAside: 'datos/comprobantes.danada-1.db' },
        }),
      ),
    ).toEqual([
      'La base estaba dañada: quedó apartada como `comprobantes.danada-1.db` y se repuso desde la copia `comprobantes-2026-11-17.db`. Lo guardado después de esa copia quedó en la apartada.',
    ]);
  });

  it('en producción, el número ya guardado con otro CAE: cuál era y cuál vale', () => {
    expect(
      describeLocalSave(
        subject(42, { kind: 'replaced', previousCae: '75999999999999' }, { environment: 'produccion' }),
      ),
    ).toEqual([
      'Al guardar fc 42 del punto de venta 3: ese número ya estaba guardado con otro CAE (75999999999999). Vale el que dio ARCA (75123456789042); el anterior quedó marcado como reemplazado.',
    ]);
  });

  it('en producción, el CAE ya guardado con otro número: cuál y cómo revisarlo', () => {
    expect(
      describeLocalSave(
        subject(
          42,
          { kind: 'cae-on-other-number', saved: { numero: 41, puntoVenta: 5, tipo: 11 } },
          { environment: 'produccion' },
        ),
      ),
    ).toEqual([
      'El CAE 75123456789042 de fc 42 del punto de venta 3 ya estaba guardado con el número 41 del punto de venta 5: no se pisó. Revisalo con `arcli consultar fc 42 --pv 3 --produccion`.',
    ]);
  });
});
