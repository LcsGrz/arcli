import { describe, expect, it } from 'vitest';

import { billingResult, exportResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import type { LocalSaveReport } from '../../vouchers/voucher-record-saving';
import {
  describeLocalLookup,
  describeLocalSave,
  describeLocalSaves,
  describeLostPendings,
  type LocalLookupScope,
  localSaveOfBilling,
  localSaveOfExport,
  type LocalSaveSubject,
  restoredTablesText,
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
      'fc 42, 43 y 44 del punto de venta 3: la base la está usando otro ARCLI. Es posible que en este momento existan otras instancias de ARCLI leyendo los datos. Cuando lo arregles, se guardan al consultarlos con `arcli consultar fc <número> --pv 3 --testing`.',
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
        text: 'El comprobante está emitido (CAE 75123456789042), pero no se pudo guardar en esta computadora: no hay lugar en el disco. No lo vuelvas a emitir. Cuando lo arregles, se guarda al consultarlo con `arcli consultar fc 42 --pv 3 --testing`.',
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

  // Faltaba la base: la apartada que trae es una que ya había (quizá vieja), no la de ahora. No se nombra ni se dice
  // "dañada".
  it.each([
    [
      'un restaurar cortado: la reemplazada es apartada y copia',
      { restoredFrom: 'datos/comprobantes.reemplazada-1.db', setAside: 'datos/comprobantes.reemplazada-1.db' },
      'La base no estaba: se repuso desde la copia `comprobantes.reemplazada-1.db`.',
    ],
    [
      'borrada a mano, sin copias y con una rota vieja al lado',
      { setAside: 'datos/comprobantes.rota-2026-10-01.db' },
      'La base no estaba: se empezó una nueva, vacía.',
    ],
  ])('la base que faltaba con una apartada vieja (%s)', (_name, recovered, text) => {
    expect(describeLocalSave(subject(42, { kind: 'saved', recovered: { missing: true, ...recovered } }))).toEqual([
      text,
    ]);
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

describe('la cola de pendientes', () => {
  const saved = { kind: 'saved' } as const;

  it('no se pudo guardar antes: en un lote, un solo aviso aunque sean varios', () => {
    const notices = describeLocalSaves([
      subject(42, saved, { pending: { before: 'locked' } }),
      subject(43, saved, { pending: { before: 'locked' } }),
    ]);

    expect(notices).toHaveLength(1);
    expect(notices[0]?.text).toMatch(
      /^No se pudo guardar en esta computadora antes de enviar a ARCA: .+ Se emitió igual\.$/,
    );
  });

  it('no se pudo cerrar: con el CAE y que no hay que repetirlo', () => {
    expect(describeLocalSave(subject(42, saved, { pending: { closing: 'disk-full' } }))).toEqual([
      expect.stringMatching(
        /está emitido \(CAE 75123456789042\), pero .+ quedó anotado como pendiente: .+ No lo vuelvas a emitir\.$/,
      ),
    ]);
  });

  it('ya emitido con otro CAE: puede estar dos veces', () => {
    expect(describeLocalSave(subject(42, saved, { pending: { closing: 'other-cae' } }))).toEqual([
      expect.stringContaining('puede estar dos veces en ARCA'),
    ]);
  });

  it('otra venta usa ese número: que las revise antes de repetir', () => {
    expect(describeLocalSave(subject(42, saved, { pending: { closing: 'other-sale' } }))).toEqual([
      expect.stringMatching(/CAE 75123456789042.+otra venta.+[Rr]evisá las dos/),
    ]);
  });

  it('fallaron las dos bases: el aviso de siempre y el de la cola', () => {
    const report = { kind: 'failed', reason: 'disk-full' } as const;

    expect(describeLocalSave(subject(42, report, { pending: { closing: 'disk-full' } }))).toHaveLength(2);
  });

  it.each<[Parameters<typeof describeLostPendings>[0], RegExp]>([
    [{ setAside: 'datos/pendientes.rota-1.db' }, /estaba dañada .+ apartada como `pendientes\.rota-1\.db`/],
    [{ missing: true }, /no estaba y se empezó una nueva, vacía\. Si tenías/],
    [undefined, /no estaba y se empezó una nueva, vacía\. Si tenías/],
  ])('se perdió la cola (%j): lo dice y manda a revisar en ARCA', (recovered, text) => {
    expect(describeLostPendings(recovered).text).toMatch(text);
    expect(describeLostPendings(recovered).text).toMatch(/programados.*todos los meses.*programalos de nuevo/);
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

describe('cuándo se guarda lo que no se pudo guardar al emitir', () => {
  it.each(['damaged', 'interrupted', 'unexpected'] as const)(
    '%s se arregla solo: se guarda la próxima vez que lo consultes',
    (reason) => {
      expect(describeLocalSave(subject(42, { kind: 'failed', reason }))[0]).toContain(
        'No lo vuelvas a emitir. Se guarda la próxima vez que lo consultes con `arcli consultar fc 42 --pv 3 --testing`.',
      );
    },
  );

  it.each(['locked', 'read-only', 'disk-full', 'invalid-cuit'] as const)(
    '%s dura: cuando lo arregles, se guarda al consultarlo',
    (reason) => {
      const [notice] = describeLocalSave(subject(42, { kind: 'failed', reason }));

      expect(notice).toContain(
        'Cuando lo arregles, se guarda al consultarlo con `arcli consultar fc 42 --pv 3 --testing`.',
      );
      expect(notice).not.toContain('la próxima vez');
    },
  );

  // Una base de una menor más nueva a la que le falta una tabla o columna (la abre para escribir schema-repair.ts): no
  // se arregla consultando, así que no promete el próximo guardado; dice que actualice ARCLI.
  it('newer-version dice que actualices ARCLI y no promete la próxima consulta', () => {
    const [notice] = describeLocalSave(subject(42, { kind: 'failed', reason: 'newer-version' }));

    expect(notice).toContain('la base la actualizó un ARCLI más nuevo (actualizá ARCLI para usarla)');
    expect(notice).toContain('Cuando lo arregles, se guarda al consultarlo');
    expect(notice).not.toContain('la próxima vez');
    expect(serializeLocalSave({ kind: 'failed', reason: 'newer-version' })).toEqual({
      guardado: false,
      motivo: 'version-nueva',
    });
  });

  it('en un lote que no dura: se guardan la próxima vez que los consultes', () => {
    const [notice] = describeLocalSaves(
      [42, 43].map((number) => subject(number, { kind: 'failed', reason: 'damaged' })),
    );

    expect(notice?.items).toEqual([
      'fc 42 y 43 del punto de venta 3: la base está dañada y no se pudo reponer. Se guardan la próxima vez que los consultes con `arcli consultar fc <número> --pv 3 --testing`.',
    ]);
  });
});

describe('describeLocalLookup (consultar y ultimos)', () => {
  const scope: LocalLookupScope = { environment: 'produccion', pointOfSale: 3, shortcut: 'fc' };
  const texts = (report: Parameters<typeof describeLocalLookup>[0], where = scope) =>
    describeLocalLookup(report, where).map(({ text }) => text);

  it('sin nada que avisar, vacío', () => {
    expect(texts({})).toEqual([]);
  });

  it('leer falló: por qué y que se consultó a ARCA', () => {
    expect(texts({ readFailed: 'locked' })).toEqual([
      'No se pudo leer lo guardado en esta computadora: la base la está usando otro ARCLI. Se consultó a ARCA.',
    ]);
  });

  it('leer la encontró dañada: no dice que no se pudo reponer (leer no repone)', () => {
    expect(texts({ readFailed: 'damaged' })).toEqual([
      'No se pudo leer lo guardado en esta computadora: la base está dañada. Se consultó a ARCA.',
    ]);
  });

  it('dañada al leer y repuesta al guardar: un solo aviso, sin contradecirse', () => {
    expect(
      texts({ readFailed: 'damaged', recovered: { restoredFrom: '/d/copias/c.db', setAside: '/d/c.danada.db' } }),
    ).toEqual([
      'La base estaba dañada: quedó apartada como `c.danada.db` y se repuso desde la copia `c.db`. Lo guardado después de esa copia quedó en la apartada. Esta vez se consultó a ARCA.',
    ]);
  });

  it('guardar falló por algo que dura: cuando lo arregles', () => {
    expect(texts({ saveFailed: 'disk-full' })).toEqual([
      'Lo que trajo ARCA no se pudo guardar en esta computadora: no hay lugar en el disco. Cuando lo arregles, se guarda en la próxima consulta.',
    ]);
  });

  it('guardar falló en una base de un ARCLI más nuevo: que lo actualice, sin prometer la próxima consulta', () => {
    expect(texts({ saveFailed: 'newer-version' })).toEqual([
      'Lo que trajo ARCA no se pudo guardar en esta computadora: la base la actualizó un ARCLI más nuevo (actualizá ARCLI para usarla). Cuando lo arregles, se guarda en la próxima consulta.',
    ]);
  });

  it('guardar falló por algo que no dura: se vuelve a intentar', () => {
    expect(texts({ saveFailed: 'unexpected' })).toEqual([
      'Lo que trajo ARCA no se pudo guardar en esta computadora: falló algo inesperado. Se vuelve a intentar en la próxima consulta.',
    ]);
  });

  it('la copia diaria que falló', () => {
    expect(texts({ backupFailed: { reason: 'read-only' } })).toEqual([
      'Se guardó, pero no se pudo hacer la copia diaria: no se puede escribir en la carpeta de datos.',
    ]);
  });

  it('en producción, lo traído reemplazó otro CAE o su CAE estaba con otro número: como al emitir', () => {
    const conflicts = [
      { cae: '75000000000012', number: 12, outcome: { kind: 'replaced', previousCae: '75000000000099' } },
      {
        cae: '75000000000013',
        number: 13,
        outcome: { kind: 'cae-on-other-number', saved: { numero: 40, puntoVenta: 3, tipo: 11 } },
      },
    ] as const;

    expect(texts({ conflicts })).toEqual([
      'Al guardar fc 12 del punto de venta 3: ese número ya estaba guardado con otro CAE (75000000000099). Vale el que dio ARCA (75000000000012); el anterior quedó marcado como reemplazado.',
      'El CAE 75000000000013 de fc 13 del punto de venta 3 ya estaba guardado con el número 40 del punto de venta 3: no se pisó. Revisalo con `arcli consultar fc 13 --pv 3 --produccion`.',
    ]);
    expect(texts({ conflicts }, { ...scope, environment: 'testing' })).toEqual([]);
  });

  it('CUIT inválido al leer o al guardar: cómo corregirlo, sin CUIT que mostrar', () => {
    const fix = 'el CUIT de la configuración no es válido. Corregilo con `arcli config establecer cuit <CUIT>`';

    expect(texts({ readFailed: 'invalid-cuit' })).toEqual([
      `No se pudo leer lo guardado en esta computadora: ${fix}. Se consultó a ARCA.`,
    ]);
    expect(texts({ saveFailed: 'invalid-cuit' })).toEqual([
      `Lo que trajo ARCA no se pudo guardar en esta computadora: ${fix}. Cuando lo arregles, se guarda en la próxima consulta.`,
    ]);
  });

  it('leer falló por otra cosa y guardar repuso la base: los dos avisos', () => {
    expect(texts({ readFailed: 'unexpected', recovered: { setAside: '/d/c.danada.db' } })).toEqual([
      'No se pudo leer lo guardado en esta computadora: falló algo inesperado. Se consultó a ARCA.',
      'La base estaba dañada: quedó apartada como `c.danada.db` y se empezó una nueva, vacía. Lo guardado antes quedó en la apartada. Esta vez se consultó a ARCA.',
    ]);
  });

  it('repuesta al guardar sin que leer fallara: no dice que se consultó a ARCA', () => {
    expect(texts({ recovered: { setAside: '/d/c.danada.db' } })).toEqual([
      'La base estaba dañada: quedó apartada como `c.danada.db` y se empezó una nueva, vacía. Lo guardado antes quedó en la apartada.',
    ]);
  });
});

describe('las tablas que faltaban y se volvieron a crear', () => {
  it('en comprobantes: cuáles, que lo de ARCA se completa al consultar y lo demás está en las copias', () => {
    expect(
      restoredTablesText(['asociados', 'permisos', 'eventos'], { base: 'comprobantes', environment: 'testing' }),
    ).toBe(
      'Faltaban las tablas `asociados`, `permisos` y `eventos` en la base de comprobantes y se volvieron a crear vacías. Lo que informa ARCA se completa la próxima vez que consultes cada comprobante; lo demás se recupera volviendo a una copia: mirá cuáles hay con `arcli datos copias --testing` y volvé a una con `arcli datos restaurar <copia> --testing`.',
    );
  });

  it('en clientes: lo que tenía solo está en las copias', () => {
    expect(restoredTablesText(['contactos'], { base: 'clientes' })).toBe(
      'Faltaba la tabla `contactos` en la base de clientes e ítems y se volvió a crear vacía. Lo que tenía se recupera volviendo a una copia: mirá cuáles hay con `arcli datos copias --clientes` y volvé a una con `arcli datos restaurar <copia> --clientes`.',
    );
  });

  it('va en los avisos de la consulta y no en guardadoLocal del --json', () => {
    const report: LocalSaveReport = { kind: 'saved', restoredTables: ['permisos'] };

    expect(serializeLocalSave(report)).toEqual({ guardado: true });
    expect(
      describeLocalLookup(
        { restoredTables: ['permisos'] },
        { environment: 'produccion', pointOfSale: 3, shortcut: 'fe' },
      ),
    ).toEqual([{ text: restoredTablesText(['permisos'], { base: 'comprobantes', environment: 'produccion' }) }]);
  });
});

/** La base tomada al guardar: que puede haber otros ARCLI, sin "reintentá" (lo que falló es guardar: no se vuelve a emitir). */
describe('la base tomada al guardar', () => {
  const ADVICE = 'Es posible que en este momento existan otras instancias de ARCLI leyendo los datos.';

  it('uno solo: dice que puede haber otros ARCLI, sin "reintentá", antes de cómo guardarlo', () => {
    const notices = describeLocalSave(subject(42, { kind: 'failed', reason: 'locked' }));

    expect(notices.join(' ')).not.toMatch(/reintent/i);
    expect(notices).toEqual([
      `El comprobante está emitido (CAE 75123456789042), pero no se pudo guardar en esta computadora: la base la está usando otro ARCLI. No lo vuelvas a emitir. ${ADVICE} Cuando lo arregles, se guarda al consultarlo con \`arcli consultar fc 42 --pv 3 --testing\`.`,
    ]);
  });

  it('en un lote, tampoco dice "reintentá"', () => {
    const [notice] = describeLocalSaves(
      [42, 43].map((number) => subject(number, { kind: 'failed', reason: 'locked' })),
    );

    expect([notice?.text, ...(notice?.items ?? [])].join(' ')).not.toMatch(/reintent/i);
  });

  it('al consultar: lo mismo, antes de cuándo se guarda', () => {
    expect(
      describeLocalLookup({ saveFailed: 'locked' }, { environment: 'testing', pointOfSale: 3, shortcut: 'fc' }).map(
        ({ text }) => text,
      ),
    ).toEqual([
      `Lo que trajo ARCA no se pudo guardar en esta computadora: la base la está usando otro ARCLI. ${ADVICE} Cuando lo arregles, se guarda en la próxima consulta.`,
    ]);
  });
});
