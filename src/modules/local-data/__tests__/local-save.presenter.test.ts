import { describe, expect, it } from 'vitest';

import type { LocalSaveReport } from '../../vouchers/voucher-record-saving';
import {
  describeLocalSave,
  describeLocalSaves,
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
      'fc 42, 43 y 44 del punto de venta 3: la base la está usando otro ARCLI. Para verlos: `arcli consultar fc <número> --pv 3 --testing`.',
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
        text: 'El comprobante está emitido (CAE 75123456789042), pero no se pudo guardar en esta computadora: no hay lugar en el disco. No lo vuelvas a emitir. Para verlo: `arcli consultar fc 42 --pv 3 --testing`.',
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
