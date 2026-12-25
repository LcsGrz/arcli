import { describe, expect, it, vi } from 'vitest';

import { companyClient, foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import { failure, json, sdk, useSavedClientFixture, warningsOf, wsfeSent } from './saved-client.fixture';

/**
 * Tests primero de "la cuenta bancaria habitual de un cliente guardado" (diseño de varias cuentas, P7): la clave
 * `cuenta` de `valoresHabituales.abc` guarda el nombre de una cuenta de la config y, al emitir una factura FCE A, B o C
 * a ese cliente (`--cliente` o la clave `cliente` de `--cargar`), va esa cuenta. Clave por clave: `--cuenta`/`--cbu` >
 * `--cargar` > habitual del cliente > predeterminada. Si la cuenta habitual ya no está guardada es un error (es donde se
 * cobra: no cae a la predeterminada). Fuera de la factura FCE el habitual se ignora, como la cuenta de la config.
 *
 * Se mira lo que recibe ARCA: el CBU en el opcional 2101 y su alias en el 2102. Lo marcado `Propuesta:` no lo fija el
 * diseño.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

const EMIT = ['--emitir', '--json'];

// CBUs de prueba (los de fce-cuenta-al-emitir.test.ts), con dígitos verificadores válidos.
const NACION = '0110599520000012345678';
const GALICIA = '0170099220000067797370';
const SIN_ALIAS = '2850590940090418135201';
/** Un CBU válido que no está guardado. */
const AJENO = '0720000700000001234565';

/** nacion (predeterminada, con alias), galicia (con alias) y otra sin alias. */
const ACCOUNTS = {
  aliasCbu: 'alias.nacion',
  cbu: NACION,
  cuentas: [
    { alias: 'alias.nacion', cbu: NACION, nombre: 'nacion' },
    { alias: 'alias.galicia', cbu: GALICIA, nombre: 'galicia' },
    { cbu: SIN_ALIAS, nombre: 'sinalias' },
  ],
};
/** Las mismas, sin predeterminada. */
const WITHOUT_DEFAULT = { cuentas: ACCOUNTS.cuentas };

/** loro (responsable inscripto con CUIT) con esa cuenta habitual. */
const withAccount = (cuenta: string) =>
  companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios', cuenta } } });

/** Una FCE a loro: monto sobre el mínimo de la FCE. */
const TO_LORO = ['-m', '5000000', '--cliente', 'loro'];

/** El CBU (2101) y el alias (2102) de cada solicitud a ARCA, en orden. */
function sentAccounts(): Array<{ alias?: string; cbu?: string }> {
  return wsfeSent().map((request) => {
    const optionals = (request.Opcionales as Array<{ Id: string; Valor: string }> | undefined) ?? [];
    const value = (id: string) => optionals.find((optional) => optional.Id === id)?.Valor;
    const cbu = value('2101');
    const alias = value('2102');

    return { ...(cbu === undefined ? {} : { cbu }), ...(alias === undefined ? {} : { alias }) };
  });
}

describe('FCE a un cliente con cuenta habitual', () => {
  it.each(['fcea', 'fcec'])(
    '%s sin elegir cuenta: va la habitual del cliente, no la predeterminada',
    async (shortcut) => {
      fixture.configure(ACCOUNTS);
      await seed(withAccount('galicia'));
      json(await run(shortcut, ...TO_LORO, ...EMIT));

      expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
    },
  );

  it('una habitual sin alias: no va el alias de la predeterminada', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('sinalias'));
    json(await run('fcea', ...TO_LORO, ...EMIT));

    expect(sentAccounts()).toEqual([{ cbu: SIN_ALIAS }]);
  });

  it('sin predeterminada, la habitual alcanza', async () => {
    fixture.configure(WITHOUT_DEFAULT);
    await seed(withAccount('galicia'));
    json(await run('fcea', ...TO_LORO, ...EMIT));

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('un cliente sin cuenta habitual: va la predeterminada, como hoy', async () => {
    fixture.configure(ACCOUNTS);
    await seed(companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios' } } }));
    json(await run('fcea', ...TO_LORO, ...EMIT));

    expect(sentAccounts()).toEqual([{ alias: 'alias.nacion', cbu: NACION }]);
  });

  it('la clave cliente de --cargar trae la habitual, y en un lote cada comprobante la suya', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('galicia'));

    const item = { concepto: 'servicios', montoTotal: 5_000_000 };
    const file = fixture.writeInput('lote.json', [
      { ...item, cliente: 'loro' },
      { ...item, cliente: 'loro', cuenta: 'sinalias' },
      { ...item, ivaReceptor: 'responsable-inscripto', numeroDocumento: 30712222227, tipoDocumento: 'cuit' },
    ]);

    sdk.wsfe.getLastVoucher
      .mockResolvedValueOnce({ cbteNro: 41 })
      .mockResolvedValueOnce({ cbteNro: 42 })
      .mockResolvedValueOnce({ cbteNro: 43 });
    json(await run('fcea', '--cargar', file, ...EMIT));

    expect(sentAccounts()).toEqual([
      { alias: 'alias.galicia', cbu: GALICIA },
      { cbu: SIN_ALIAS },
      { alias: 'alias.nacion', cbu: NACION },
    ]);
  });
});

describe('lo escrito le gana a la habitual, clave por clave', () => {
  it.each([
    ['`--cuenta`', ['--cuenta', 'sinalias'], [{ cbu: SIN_ALIAS }]],
    ['`--cuenta` con la predeterminada', ['--cuenta', 'nacion'], [{ alias: 'alias.nacion', cbu: NACION }]],
    ['`--cbu` no guardado', ['--cbu', AJENO], [{ cbu: AJENO }]],
    ['`--cbu` de una guardada', ['--cbu', NACION], [{ alias: 'alias.nacion', cbu: NACION }]],
  ])('%s', async (_name, flags, expected) => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('galicia'));
    json(await run('fcea', ...TO_LORO, ...flags, ...EMIT));

    expect(sentAccounts()).toEqual(expected);
  });

  it.each([
    ['"cuenta"', { cuenta: 'sinalias' }, [{ cbu: SIN_ALIAS }]],
    ['"cbu" no guardado', { cbu: AJENO }, [{ cbu: AJENO }]],
    ['"cbu" y "aliasCbu"', { aliasCbu: 'alias.archivo', cbu: AJENO }, [{ alias: 'alias.archivo', cbu: AJENO }]],
  ])('%s en --cargar', async (_name, extra, expected) => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('galicia'));

    const file = fixture.writeInput('comprobante.json', { concepto: 'servicios', ...extra });

    json(await run('fcea', ...TO_LORO, '--cargar', file, ...EMIT));

    expect(sentAccounts()).toEqual(expected);
  });

  // Propuesta: como `--alias` con la "cuenta" del archivo, el alias escrito no descarta la cuenta habitual: va su CBU
  // con el alias escrito.
  it('`--alias` solo: va el CBU de la habitual con el alias del flag', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('galicia'));
    json(await run('fcea', ...TO_LORO, '--alias', 'otro.alias', ...EMIT));

    expect(sentAccounts()).toEqual([{ alias: 'otro.alias', cbu: GALICIA }]);
  });

  // Propuesta: lo mismo con "aliasCbu" solo en --cargar.
  it('"aliasCbu" solo en --cargar: va el CBU de la habitual con ese alias', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('galicia'));

    const file = fixture.writeInput('comprobante.json', { aliasCbu: 'alias.archivo', concepto: 'servicios' });

    json(await run('fcea', ...TO_LORO, '--cargar', file, ...EMIT));

    expect(sentAccounts()).toEqual([{ alias: 'alias.archivo', cbu: GALICIA }]);
  });
});

describe('una cuenta habitual que ya no está guardada', () => {
  it('es un error antes de ARCA que nombra la cuenta y el cliente, con las guardadas y cómo arreglarlo', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('bna'));

    const error = failure(await run('fcea', ...TO_LORO, ...EMIT));

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toContain('bna');
    expect(error.error).toContain('loro');
    // Las cuentas guardadas, como en el error de `--cuenta`.
    expect(error.sugerencia).toContain(`nacion (${NACION}), galicia (${GALICIA}), sinalias (${SIN_ALIAS})`);
    // Propuesta: cómo arreglarlo, para este comprobante (`--cuenta`) y para los próximos (`clientes editar`).
    expect(error.sugerencia).toContain('`--cuenta');
    expect(error.sugerencia).toContain('arcli clientes editar loro');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('sin ninguna cuenta guardada, el error es el de la habitual, no el de la FCE sin CBU', async () => {
    fixture.configure({});
    await seed(withAccount('bna'));

    const error = failure(await run('fcea', ...TO_LORO, ...EMIT));

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toContain('bna');
    expect(error.error).toContain('loro');
    // No hay otra para elegir: la sugerencia lleva a agregar una, no a una lista vacía.
    expect(error.sugerencia).toContain('No hay cuentas guardadas: agregá una con `arcli config agregar cuenta');
    expect(error.sugerencia).not.toContain('Las guardadas');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('en un lote: BATCH_VALIDATION_ERROR con ese comprobante, y no se emite ninguno', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('bna'));

    const item = { concepto: 'servicios', montoTotal: 5_000_000 };
    const file = fixture.writeInput('lote.json', [
      { ...item, cliente: 'loro', cuenta: 'galicia' },
      { ...item, cliente: 'loro' },
    ]);
    const error = failure(await run('fcea', '--cargar', file, ...EMIT));

    expect(error).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [expect.objectContaining({ codigo: 'INPUT_VALIDATION_ERROR', indice: 2 })] },
    });
    expect(JSON.stringify(error.detalles)).toContain('bna');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it.each([
    ['`--cuenta`', ['--cuenta', 'galicia'], [{ alias: 'alias.galicia', cbu: GALICIA }]],
    ['`--cbu`', ['--cbu', AJENO], [{ cbu: AJENO }]],
  ])('con %s no importa: va lo elegido', async (_name, flags, expected) => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('bna'));
    json(await run('fcea', ...TO_LORO, ...flags, ...EMIT));

    expect(sentAccounts()).toEqual(expected);
  });
});

describe('fuera de la factura FCE la cuenta habitual se ignora, como la de la config', () => {
  const MONTH = ['--periodo-desde', '01/10/2026', '--periodo-hasta', '31/10/2026'];

  it.each([
    ['factura A', ['fa', '-m', '1210']],
    ['factura C', ['fc', '-m', '1000']],
    ['recibo A', ['ra', '-m', '1210']],
    ['nota de crédito A por período', ['nca', '-m', '1210', ...MONTH]],
  ])('%s: sin CBU, sin error y sin aviso, aunque la cuenta ya no esté guardada', async (_name, args) => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('bna'));

    const result = await run(...args, '--cliente', 'loro', ...EMIT);

    json(result);
    expect(sentAccounts()).toEqual([{}]);
    expect(warningsOf(result)).not.toContain('bna');
  });

  it('factura E a un cliente que pasó a ser del exterior y tiene la cuenta de A, B y C: se ignora', async () => {
    fixture.configure(ACCOUNTS);
    await seed(foreignClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } }));

    const result = await run('fe', '-m', '500', '--cliente', 'acme-us', ...EMIT);

    json(result);
    expect(sdk.wsfex.authorize).toHaveBeenCalledTimes(1);
    expect(warningsOf(result)).not.toContain('galicia');
  });
});

describe('el error de la cuenta habitual que ya no está: revisión', () => {
  it('con --json lleva `detalles.campo: cliente`, como los demás errores del cliente guardado', async () => {
    fixture.configure(ACCOUNTS);
    await seed(withAccount('bna'));

    expect(failure(await run('fcea', ...TO_LORO, ...EMIT))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cliente' },
    });
  });

  it('un alias con espacio: el texto lo nombra tal cual y el comando sugerido, entre comillas', async () => {
    fixture.configure(ACCOUNTS);
    await seed(
      companyClient({ alias: 'acme sa', valoresPorDefecto: { abc: { concepto: 'servicios', cuenta: 'bna' } } }),
    );

    const error = failure(await run('fcea', '-m', '5000000', '--cliente', 'acme sa', ...EMIT));

    expect(error.error).toContain('del cliente "acme sa" (bna)');
    expect(error.sugerencia).toContain("`arcli clientes editar 'acme sa' --cuenta <nombre>`");
  });
});
