import { describe, expect, it } from 'vitest';

import { resolveBankAccountChoice } from '../bank-account-choice';
import {
  addBankAccount,
  automaticBankAccountName,
  type BankAccount,
  changeBankAccountAlias,
  chooseDefaultBankAccount,
  findBankAccount,
  listBankAccounts,
  looksLikeCbu,
  parseBankAccountName,
  removeBankAccount,
  saveBankAccount,
  type SavedBankAccounts,
  saveDefaultCbu,
  storedBankAccounts,
} from '../bank-accounts';

/** Las reglas de las cuentas bancarias (CBU y alias de la FCE), sin el archivo: P2 a P5 y P10 del diseño. */

const GALICIA = '0070999030004001234568';
const NACION = '0110599520000012345678';
const OTRO = '0170099220000067797370';
const ALIAS = 'mi.alias.cbu';

const galicia: BankAccount = { alias: ALIAS, cbu: GALICIA, nombre: 'galicia' };
const nacion: BankAccount = { cbu: NACION, nombre: 'nacion' };
/** Dos cuentas, galicia predeterminada. */
const TWO: SavedBankAccounts = { aliasCbu: ALIAS, cbu: GALICIA, cuentas: [galicia, nacion] };

describe('listBankAccounts', () => {
  it('una config de la 2.7 (solo cbu y aliasCbu) es una lista de una, predeterminada, con nombre automático', () => {
    expect(listBankAccounts({ aliasCbu: ALIAS, cbu: NACION })).toEqual({
      accounts: [{ alias: ALIAS, cbu: NACION, nombre: 'cuenta-5678' }],
      predeterminada: { alias: ALIAS, cbu: NACION, nombre: 'cuenta-5678' },
    });
  });

  it('sin nada guardado no hay cuentas ni predeterminada', () => {
    expect(listBankAccounts({})).toEqual({ accounts: [] });
  });

  it('la predeterminada es la del CBU de `cbu` (P2), y su alias es `aliasCbu`', () => {
    const { predeterminada } = listBankAccounts({ ...TWO, aliasCbu: 'otro.alias', cbu: NACION });

    expect(predeterminada).toEqual({ alias: 'otro.alias', cbu: NACION, nombre: 'nacion' });
  });

  it('un `cbu` que no está en la lista (escrito con una versión vieja) es la predeterminada, al final', () => {
    const { accounts, predeterminada } = listBankAccounts({ ...TWO, aliasCbu: undefined, cbu: OTRO });

    expect(accounts.map((account) => account.nombre)).toEqual(['galicia', 'nacion', 'cuenta-7370']);
    expect(predeterminada).toEqual({ cbu: OTRO, nombre: 'cuenta-7370' });
  });

  it('con cuentas y sin `cbu` no hay predeterminada', () => {
    expect(listBankAccounts({ cuentas: [galicia, nacion] }).predeterminada).toBeUndefined();
  });
});

describe('nombres', () => {
  it('el automático es cuenta-<últimos 4> (P4), con -2 si ya está', () => {
    expect(automaticBankAccountName(NACION, [])).toBe('cuenta-5678');
    expect(automaticBankAccountName(NACION, ['cuenta-5678'])).toBe('cuenta-5678-2');
    expect(automaticBankAccountName(NACION, ['cuenta-5678', 'cuenta-5678-2'])).toBe('cuenta-5678-3');
  });

  it('siguen las reglas del alias de un cliente: minúsculas, sin tildes, no solo números', () => {
    expect(parseBankAccountName(' Nación  Sur ')).toEqual({ ok: true, value: 'nacion sur' });
    expect(parseBankAccountName('1234')).toEqual({
      ok: false,
      reason: 'no puede ser solo números: se confundiría con un CBU',
    });
    expect(parseBankAccountName('  ')).toMatchObject({ ok: false });
  });

  it('lo que son solo números se lee como CBU, y vacío también (falta el CBU)', () => {
    expect([NACION, '0110 5995', '', 'nacion', 'cuenta-5678'].map(looksLikeCbu)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('se busca por nombre (como se guarda) o por CBU', () => {
    expect(findBankAccount([galicia, nacion], 'Nación')).toBe(nacion);
    expect(findBankAccount([galicia, nacion], ` ${GALICIA} `)).toBe(galicia);
    expect(findBankAccount([galicia, nacion], 'santander')).toBeUndefined();
  });
});

describe('addBankAccount (`config agregar cuenta`)', () => {
  it('la primera queda predeterminada', () => {
    expect(addBankAccount({}, { cbu: NACION })).toMatchObject({
      accounts: [{ cbu: NACION, nombre: 'cuenta-5678' }],
      predeterminada: { cbu: NACION, nombre: 'cuenta-5678' },
      warnings: [],
    });
  });

  it('otra se suma sin cambiar la predeterminada ni borrar nada', () => {
    const change = addBankAccount(
      { aliasCbu: ALIAS, cbu: GALICIA },
      { alias: 'otro.alias', cbu: NACION, nombre: 'nacion' },
    );

    expect(change).toEqual({
      accounts: [
        { alias: ALIAS, cbu: GALICIA, nombre: 'cuenta-4568' },
        { alias: 'otro.alias', cbu: NACION, nombre: 'nacion' },
      ],
      keepsDefault: true,
      predeterminada: { alias: ALIAS, cbu: GALICIA, nombre: 'cuenta-4568' },
      warnings: [],
    });
  });

  it('con `predeterminada` pasa a serlo y avisa que la anterior sigue', () => {
    const change = addBankAccount(TWO, { cbu: OTRO, predeterminada: true });

    expect(change.predeterminada).toEqual({ cbu: OTRO, nombre: 'cuenta-7370' });
    expect(change.warnings).toEqual([
      'La predeterminada ahora es cuenta-7370; galicia sigue guardada. Para volver a usarla, `arcli config establecer cuenta galicia`.',
    ]);
  });

  it('un CBU o un nombre repetido es error de entrada, con lo que hay que hacer', () => {
    expect(() => addBankAccount(TWO, { cbu: NACION })).toThrow(
      expect.objectContaining({
        code: 'INPUT_VALIDATION_ERROR',
        message: `El CBU ${NACION} ya está guardado, en la cuenta nacion.`,
      }),
    );
    expect(() => addBankAccount(TWO, { cbu: OTRO, nombre: 'galicia' })).toThrow(
      expect.objectContaining({
        message: 'Ya hay una cuenta con el nombre galicia.',
        suggestion: `Elegí otro con \`--nombre\`. Las guardadas: galicia (${GALICIA}), nacion (${NACION}).`,
      }),
    );
  });
});

describe('saveBankAccount (`config establecer cuenta <CBU> [ALIAS]`)', () => {
  it('un CBU nuevo se suma y queda predeterminada: la anterior sigue, con su alias', () => {
    const change = saveBankAccount(TWO, OTRO, undefined);

    expect(change.accounts).toEqual([galicia, nacion, { cbu: OTRO, nombre: 'cuenta-7370' }]);
    expect(change.predeterminada).toEqual({ cbu: OTRO, nombre: 'cuenta-7370' });
    expect(change.warnings).toEqual([expect.stringContaining('galicia sigue guardada')]);
  });

  it('un CBU guardado sin alias le borra el alias y la deja predeterminada (P10)', () => {
    const change = saveBankAccount(TWO, GALICIA, undefined);

    expect(change.predeterminada).toEqual({ cbu: GALICIA, nombre: 'galicia' });
    expect(change.warnings).toEqual([
      'Se borró el alias mi.alias.cbu de la config: la cuenta quedó sin alias. Si lo tiene, guardá los dos con `arcli config establecer cuenta <CBU> <ALIAS>`.',
    ]);
  });

  it('un CBU guardado con alias se lo cambia', () => {
    const change = saveBankAccount(TWO, NACION, 'nacion.alias');

    expect(change.accounts[1]).toEqual({ alias: 'nacion.alias', cbu: NACION, nombre: 'nacion' });
    expect(change.predeterminada).toEqual(change.accounts[1]);
  });
});

describe('chooseDefaultBankAccount (`config establecer cuenta <nombre>`, P3)', () => {
  it('elige una guardada, con su alias', () => {
    expect(chooseDefaultBankAccount(TWO, 'nacion')).toMatchObject({ predeterminada: nacion });
  });

  it('una que no está es error, con la lista', () => {
    expect(() => chooseDefaultBankAccount(TWO, 'santander')).toThrow(
      expect.objectContaining({
        message: 'No hay una cuenta guardada con el nombre santander.',
        suggestion: `Las guardadas: galicia (${GALICIA}), nacion (${NACION}). Agregá una con \`arcli config agregar cuenta <CBU> [ALIAS]\`.`,
      }),
    );
  });
});

describe('removeBankAccount (`config eliminar cuenta [nombre|CBU]`, P5)', () => {
  it('sin cuál, con una sola, la borra con su alias como en la 2.7', () => {
    expect(removeBankAccount({ aliasCbu: ALIAS, cbu: NACION }, undefined)).toEqual({
      accounts: [],
      warnings: ['Se borró también el alias mi.alias.cbu de la config: sin el CBU no se usa.'],
    });
  });

  it('sin cuál, con varias, es error con la lista', () => {
    expect(() => removeBankAccount(TWO, undefined)).toThrow(
      expect.objectContaining({ message: 'Hay 2 cuentas guardadas: decí cuál se elimina.' }),
    );
  });

  it('otra que no es la predeterminada se borra sin tocar la predeterminada', () => {
    expect(removeBankAccount(TWO, NACION)).toMatchObject({ accounts: [galicia], keepsDefault: true, warnings: [] });
  });

  it('la predeterminada con una que queda: esa pasa a serlo', () => {
    expect(removeBankAccount(TWO, 'galicia')).toEqual({
      accounts: [nacion],
      predeterminada: nacion,
      warnings: ['La predeterminada ahora es nacion.'],
    });
  });

  it('la predeterminada con varias que quedan: ninguna, con un aviso de cómo elegir', () => {
    const change = removeBankAccount({ ...TWO, cuentas: [galicia, nacion, { cbu: OTRO, nombre: 'otro' }] }, 'galicia');

    expect(change.predeterminada).toBeUndefined();
    expect(change.keepsDefault).toBeUndefined();
    expect(change.warnings).toEqual([
      `No quedó una cuenta predeterminada: elegila con \`arcli config establecer cuenta <nombre>\`. Las guardadas: nacion (${NACION}), otro (${OTRO}).`,
    ]);
  });
});

describe('saveDefaultCbu (`config establecer cbu`, deprecada)', () => {
  it('a una guardada vuelve con su alias; un CBU nuevo va sin alias y la anterior sigue', () => {
    expect(saveDefaultCbu({ ...TWO, aliasCbu: undefined, cbu: NACION }, GALICIA).predeterminada).toEqual(galicia);
    expect(saveDefaultCbu(TWO, OTRO)).toMatchObject({
      accounts: [galicia, nacion, { cbu: OTRO, nombre: 'cuenta-7370' }],
      predeterminada: { cbu: OTRO, nombre: 'cuenta-7370' },
    });
  });

  it('sin CBU guardado, el alias suelto queda con el nuevo y se avisa, como en la 2.7', () => {
    expect(saveDefaultCbu({ aliasCbu: ALIAS }, NACION)).toMatchObject({
      predeterminada: { alias: ALIAS, cbu: NACION },
      warnings: [expect.stringContaining('El alias guardado (mi.alias.cbu) se va a usar con este CBU')],
    });
  });
});

describe('storedBankAccounts: lo que va en `cuentas` del archivo', () => {
  it('una sola, predeterminada y con el nombre automático, no hace falta: el archivo queda como en la 2.7', () => {
    expect(storedBankAccounts(listBankAccounts({ aliasCbu: ALIAS, cbu: NACION }))).toBeUndefined();
  });

  it('con nombre propio, con varias o sin predeterminada, sí', () => {
    expect(storedBankAccounts({ accounts: [nacion], predeterminada: nacion })).toEqual([nacion]);
    expect(storedBankAccounts(listBankAccounts(TWO))).toEqual([galicia, nacion]);
    expect(storedBankAccounts({ accounts: [{ cbu: NACION, nombre: 'cuenta-5678' }] })).toHaveLength(1);
  });
});

describe('revisión del PR 1', () => {
  it('un nombre de solo signos se rechaza: se leería como un CBU', () => {
    for (const name of ['-', '.', '- .', '1.2-3']) {
      expect(looksLikeCbu(name)).toBe(true);
      expect(parseBankAccountName(name)).toEqual({
        ok: false,
        reason: expect.stringMatching(/se confundiría con un CBU/),
      });
    }
  });

  it('cambiar el alias de una que no es la predeterminada no la cambia; vacío lo borra', () => {
    const otro = changeBankAccountAlias(TWO, 'nacion', 'nacion.alias');

    expect(otro).toMatchObject({
      accounts: [galicia, { alias: 'nacion.alias', cbu: NACION, nombre: 'nacion' }],
      keepsDefault: true,
      predeterminada: galicia,
    });

    const own = changeBankAccountAlias(TWO, 'galicia', undefined);

    expect(own.predeterminada).toEqual({ cbu: GALICIA, nombre: 'galicia' });
    expect(own.keepsDefault).toBeUndefined();
    expect(() => changeBankAccountAlias(TWO, 'santander', undefined)).toThrow(/No hay una cuenta guardada/);
  });

  it('agregar la primera sin alias avisa que borra un alias suelto o ilegible, como `establecer cuenta`', () => {
    const removed = 'Se borró el alias mi.alias.cbu de la config: la cuenta quedó sin alias.';

    expect(addBankAccount({ aliasCbu: ALIAS }, { cbu: NACION }).warnings).toEqual([expect.stringContaining(removed)]);
    expect(addBankAccount({ brokenAliasCbu: true }, { cbu: NACION }).warnings).toEqual([
      expect.stringContaining('Se borró el alias de la config'),
    ]);
    // Con su alias, el suelto se reemplaza sin aviso.
    expect(addBankAccount({ aliasCbu: ALIAS }, { alias: 'otro.alias', cbu: NACION }).warnings).toEqual([]);
  });

  it('`establecer cbu` con otro CBU guardado borra un alias ilegible y lo avisa (como la 2.7); con el mismo, queda', () => {
    const other = saveDefaultCbu({ brokenAliasCbu: true, cbu: NACION }, OTRO);

    expect(other.keepsDefaultAlias).toBe(false);
    expect(other.warnings[0]).toBe(
      'Se borró el alias de la config, que era del CBU anterior. Si el nuevo tiene alias, guardá los dos con `arcli config establecer cuenta <CBU> <ALIAS>`.',
    );
    expect(saveDefaultCbu({ brokenAliasCbu: true, cbu: NACION }, NACION)).toMatchObject({
      keepsDefaultAlias: true,
      warnings: [],
    });
    expect(saveDefaultCbu({ brokenAliasCbu: true }, NACION).keepsDefaultAlias).toBe(true);
  });
});

describe('resolveBankAccountChoice (la cuenta elegida en el asistente)', () => {
  const two = listBankAccounts(TWO);

  it('sin elegir, la predeterminada con su alias', () => {
    expect(resolveBankAccountChoice(two, {})).toEqual({
      account: galicia,
      alias: ALIAS,
      cbu: GALICIA,
      isDefault: true,
    });
  });

  it('por nombre, esa cuenta: sin alias si no tiene (no el de la predeterminada)', () => {
    expect(resolveBankAccountChoice(two, { nombre: 'nacion' })).toEqual({
      account: nacion,
      alias: undefined,
      cbu: NACION,
      isDefault: false,
    });
  });

  it('un CBU escrito que está guardado es esa cuenta, con su alias; con otro alias escrito, no', () => {
    expect(resolveBankAccountChoice(two, { cbu: GALICIA })).toMatchObject({ account: galicia, alias: ALIAS });
    expect(resolveBankAccountChoice(two, { alias: ALIAS, cbu: GALICIA })).toMatchObject({ account: galicia });
    expect(resolveBankAccountChoice(two, { alias: 'otro.alias', cbu: GALICIA })).toEqual({
      alias: 'otro.alias',
      cbu: GALICIA,
      isDefault: false,
    });
  });

  it('el alias escrito gana, clave por clave: con la cuenta elegida por nombre o con la predeterminada (`--alias`)', () => {
    expect(resolveBankAccountChoice(two, { alias: 'otro.alias', nombre: 'nacion' })).toMatchObject({
      account: nacion,
      alias: 'otro.alias',
      cbu: NACION,
    });
    expect(resolveBankAccountChoice(two, { alias: 'otro.alias' })).toMatchObject({ alias: 'otro.alias', cbu: GALICIA });
  });

  it('un CBU escrito que no está guardado va tal cual, sin cuenta', () => {
    expect(resolveBankAccountChoice(two, { cbu: OTRO })).toEqual({ alias: undefined, cbu: OTRO, isDefault: false });
  });

  it('sin predeterminada y sin elegir, no hay CBU', () => {
    expect(resolveBankAccountChoice(listBankAccounts({ cuentas: [galicia, nacion] }), {})).toEqual({
      alias: undefined,
      cbu: undefined,
      isDefault: false,
    });
  });
});
