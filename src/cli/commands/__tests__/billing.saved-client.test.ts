import { chmodSync, mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_DNI,
  companyClient,
  foreignClient,
  OTHER_CLIENT_CUIT,
  personClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientData, ClientStore } from '../../../modules/clients/client-store';
import { forgetIssued } from '../../../testing/local-data-seed';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';

import {
  capturePdfReceivers,
  CBU,
  expectNothingSentToArca,
  failure,
  failureText,
  type Json,
  json,
  savedVoucherRows,
  sdk,
  useSavedClientFixture,
  wsfeSent,
} from './saved-client.fixture';

/**
 * Tests primero de CLIENTES-1 PR 3 en A, B y C (docs/backlog/diseno-clientes-1-3.md): `--cliente <alias|documento|id>`
 * completa documento, condición de IVA, nombre y domicilio del receptor; la clave `cliente` de `--cargar`;
 * `clienteGuardado` en el `--json`; `cliente_id` en comprobantes.db y el último uso del cliente (`touch`).
 *
 * Los `describe` "guarda" valen hoy: muestran que el arnés llega a ARCA, al PDF y a las bases, así un `it` de
 * abajo falla por lo que dice y no por el arnés.
 */

/** `touch` del store de clientes, que falla si el test lo pide (ver `openSqliteClientStore` abajo). */
const faults = vi.hoisted(() => ({ touch: false }));

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]): ClientStore => {
      const store = actual.openSqliteClientStore(options);

      return {
        ...store,
        touch: (id) => (faults.touch ? Promise.reject(new Error('disk I/O error')) : store.touch(id)),
      };
    },
  };
});

const fixture = useSavedClientFixture();
const { run, seed } = fixture;

afterEach(() => {
  faults.touch = false;
});

/** Una empresa responsable inscripta con alias `loro` (CUIT 30711111111). */
const COMPANY = companyClient();
/** Una persona con DNI, consumidor final, sin alias ni domicilio. */
const PERSON = personClient();
/** Una empresa con CUIT y sin condición de IVA guardada. */
const WITHOUT_CONDITION: ClientData = (({ condicionIva: _omitted, ...rest }) => rest)(
  companyClient({ alias: 'sin-condicion', nombre: 'Sin Condición SA', numeroDocumento: OTHER_CLIENT_CUIT }),
);

const SERVICES = ['-m', '1000', '--cs'];
const MONTH = ['--periodo-desde', '01/10/2026', '--periodo-hasta', '31/10/2026'];
const EMIT = ['--emitir', '--json'];

const TO_COMPANY = { CondicionIVAReceptorId: 1, DocNro: Number(CLIENT_CUIT), DocTipo: 80 };
const TO_PERSON = { CondicionIVAReceptorId: 5, DocNro: Number(CLIENT_DNI), DocTipo: 96 };

describe('guarda: el arnés llega a ARCA, al PDF y a las bases (vale hoy)', () => {
  it('lo sembrado se ve con arcli clientes', async () => {
    const [saved] = await seed(COMPANY);

    expect(json(await run('clientes', 'ver', 'loro', '--json'))).toMatchObject({ id: saved!.id });
  });

  it('con los flags expandidos, ARCA recibe el receptor, el PDF su nombre y domicilio, y se guarda sin cliente', async () => {
    const receivers = capturePdfReceivers(fixture);
    const result = json(
      await run(
        ...['fa', ...SERVICES, '--cuit', CLIENT_CUIT, '--ir-ri'],
        ...['--receptor-nombre', 'Distribuidora Ñandú SRL', '--receptor-domicilio', 'Calle Falsa 123, CABA', ...EMIT],
      ),
    );

    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
    expect(receivers()).toEqual([
      expect.objectContaining({ domicilio: 'Calle Falsa 123, CABA', razonSocial: 'Distribuidora Ñandú SRL' }),
    ]);
    expect(result).not.toHaveProperty('clienteGuardado');
    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ cliente_id: null })]);
  });

  it('el JSON de --cargar con ivaReceptor y la config: el flag gana al archivo y el archivo, a la config', async () => {
    fixture.configure({ ivaReceptorPorDefecto: 'consumidor-final' });

    const file = fixture.writeInput('comprobante.json', { ivaReceptor: 'sujeto-exento' });

    json(await run('fc', ...SERVICES, '--cuit', CLIENT_CUIT, '--cargar', file, ...EMIT));
    json(await run('fc', ...SERVICES, '--cuit', CLIENT_CUIT, '--ir-rm', '--cargar', file, ...EMIT));

    expect(wsfeSent().map(({ CondicionIVAReceptorId }) => CondicionIVAReceptorId)).toEqual([4, 6]);
  });
});

describe('--cliente completa el receptor (CLIENTES-1 PR 3)', () => {
  it.each<[string, readonly string[], ClientData, string, Json]>([
    ['fa', ['fa', ...SERVICES], COMPANY, 'loro', TO_COMPANY],
    ['factura a', ['factura', 'a', ...SERVICES], COMPANY, 'loro', TO_COMPANY],
    ['fb', ['fb', ...SERVICES], PERSON, CLIENT_DNI, TO_PERSON],
    ['fc', ['fc', ...SERVICES], COMPANY, 'loro', TO_COMPANY],
    ['fcea', ['fcea', '-m', '5000000', '--cs', '--cbu', CBU], COMPANY, 'loro', TO_COMPANY],
    ['ra', ['ra', ...SERVICES], COMPANY, 'loro', TO_COMPANY],
    ['rb', ['rb', ...SERVICES], PERSON, CLIENT_DNI, TO_PERSON],
    ['rc', ['rc', ...SERVICES], COMPANY, 'loro', TO_COMPANY],
    ['nca por período', ['nca', ...SERVICES, ...MONTH], COMPANY, 'loro', TO_COMPANY],
    ['ndb por período', ['ndb', ...SERVICES, ...MONTH], PERSON, CLIENT_DNI, TO_PERSON],
    ['ncc por período', ['ncc', ...SERVICES, ...MONTH], COMPANY, 'loro', TO_COMPANY],
  ])('%s: ARCA recibe documento y condición del cliente guardado', async (_name, args, client, ref, expected) => {
    await seed(client);
    json(await run(...args, '--cliente', ref, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining(expected)]);
  });

  it.each([
    ['el documento con guiones', '30-71111111-1'],
    ['el documento sin guiones', CLIENT_CUIT],
    ['el alias en mayúsculas', 'LORO'],
  ])('lo encuentra por %s', async (_name, ref) => {
    await seed(COMPANY);
    json(await run('fc', ...SERVICES, '--cliente', ref, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
  });

  it('lo encuentra por id', async () => {
    const [saved] = await seed(COMPANY);

    json(await run('fc', ...SERVICES, '--cliente', saved!.id, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
  });

  it('el PDF lleva el nombre y el domicilio guardados', async () => {
    const receivers = capturePdfReceivers(fixture);

    await seed(COMPANY);
    json(await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect(receivers()).toEqual([
      expect.objectContaining({ domicilio: 'Calle Falsa 123, CABA', razonSocial: 'Distribuidora Ñandú SRL' }),
    ]);
  });
});

/**
 * Precedencia (diseño: flags > `--cargar` > cliente > config). El dominio es chico, así que se recorren todas las
 * combinaciones en vez de muestrear con propiedades: con cada subconjunto de niveles escritos, gana el primero.
 */
const subsets = <T extends string>(levels: readonly T[]): T[][] =>
  levels.reduce<T[][]>((all, level) => [...all, ...all.map((subset) => [...subset, level])], [[]]);

const describeLevels = (levels: readonly string[]) => (levels.length ? levels.join(' + ') : 'nada más');

describe('precedencia: flag > --cargar > cliente > config (CLIENTES-1 PR 3)', () => {
  /** La condición que escribe cada nivel, con su código de ARCA. El cliente `loro` es responsable inscripto (1). */
  const CONDITION = {
    archivo: { code: 4, json: { ivaReceptor: 'sujeto-exento' } },
    config: { code: 5, config: { ivaReceptorPorDefecto: 'consumidor-final' } },
    flag: { args: ['--ir-rm'], code: 6 },
  } as const;

  async function emitCondition(ref: string, levels: readonly string[]): Promise<unknown> {
    if (levels.includes('config')) {
      fixture.configure(CONDITION.config.config);
    }

    const file = levels.includes('archivo')
      ? ['--cargar', fixture.writeInput('comprobante.json', CONDITION.archivo.json)]
      : [];
    const flag = levels.includes('flag') ? CONDITION.flag.args : [];

    json(await run('fc', ...SERVICES, '--cliente', ref, ...flag, ...file, ...EMIT));

    return wsfeSent()[0]?.CondicionIVAReceptorId;
  }

  it.each(subsets(['flag', 'archivo', 'config']).map((levels) => [describeLevels(levels), levels] as const))(
    'condición de IVA con cliente y %s',
    async (_name, levels) => {
      await seed(COMPANY);

      const expected = levels.includes('flag')
        ? CONDITION.flag.code
        : levels.includes('archivo')
          ? CONDITION.archivo.code
          : 1;

      expect(await emitCondition('loro', levels)).toBe(expected);
    },
  );

  it.each(
    subsets(['flag', 'archivo', 'config'])
      .filter((levels) => levels.length > 0)
      .map((levels) => [describeLevels(levels), levels] as const),
  )('un cliente sin condición, en testing: la config completa lo que falta (%s)', async (_name, levels) => {
    await seed(WITHOUT_CONDITION);

    const expected = levels.includes('flag')
      ? CONDITION.flag.code
      : levels.includes('archivo')
        ? CONDITION.archivo.code
        : CONDITION.config.code;

    expect(await emitCondition('sin-condicion', levels)).toBe(expected);
    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
  });

  /** Nombre y domicilio solo van al PDF; la config no tiene un valor para ellos. */
  it.each(subsets(['flag', 'archivo']).map((levels) => [describeLevels(levels), levels] as const))(
    'nombre y domicilio en el PDF con cliente y %s',
    async (_name, levels) => {
      const receivers = capturePdfReceivers(fixture);
      const flag = levels.includes('flag')
        ? ['--receptor-nombre', 'Nombre del Flag', '--receptor-domicilio', 'Domicilio del Flag 1']
        : [];
      const file = levels.includes('archivo')
        ? [
            '--cargar',
            fixture.writeInput('comprobante.json', {
              receptorDomicilio: 'Domicilio del Archivo 2',
              receptorNombre: 'Nombre del Archivo',
            }),
          ]
        : [];

      await seed(COMPANY);
      json(await run('fc', ...SERVICES, '--cliente', 'loro', ...flag, ...file, ...EMIT));

      const [razonSocial, domicilio] = levels.includes('flag')
        ? ['Nombre del Flag', 'Domicilio del Flag 1']
        : levels.includes('archivo')
          ? ['Nombre del Archivo', 'Domicilio del Archivo 2']
          : ['Distribuidora Ñandú SRL', 'Calle Falsa 123, CABA'];

      expect(receivers()).toEqual([expect.objectContaining({ domicilio, razonSocial })]);
    },
  );

  it('cada dato por separado: el domicilio escrito y el nombre guardado', async () => {
    const receivers = capturePdfReceivers(fixture);

    await seed(COMPANY);
    json(await run('fc', ...SERVICES, '--cliente', 'loro', '--receptor-domicilio', 'Otra 123', ...EMIT));

    expect(receivers()).toEqual([
      expect.objectContaining({ domicilio: 'Otra 123', razonSocial: 'Distribuidora Ñandú SRL' }),
    ]);
  });
});

describe('cuándo --cliente no aplica: error antes de ARCA (CLIENTES-1 PR 3)', () => {
  it.each([
    ['--cuit', ['--cuit', '30709965812']],
    ['--dni', ['--dni', '20123456']],
    ['--cuil', ['--cuil', '20111111112']],
    ['--consumidor-final', ['--consumidor-final']],
    ['--cfinal', ['--cfinal']],
  ])('con %s son dos receptores: INPUT_VALIDATION_ERROR que nombra los dos', async (flag, args) => {
    await seed(COMPANY);

    const result = await run('fc', ...SERVICES, '--cliente', 'loro', ...args, ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('--cliente');
    expect(failureText(result)).toContain(flag === '--cfinal' ? '--c' : flag);
    expectNothingSentToArca();
  });

  it('una nota sobre un asociado: el receptor sale de la factura, error que lo dice', async () => {
    await seed(COMPANY);

    const result = await run(
      ...['nca', '-m', '1210', '--cs', '--ac', 'fa', '--apv', '3', '--ar', '12'],
      ...['--cliente', 'loro', ...EMIT],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/asociad/i);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('un cliente del exterior en fc: error que sugiere arcli fe --cliente', async () => {
    await seed(foreignClient());

    const result = await run('fc', ...SERVICES, '--cliente', 'acme-us', ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('arcli fe --cliente');
    expectNothingSentToArca();
  });

  it.each([
    ['fa', ['fa', ...SERVICES]],
    ['fcea', ['fcea', '-m', '5000000', '--cs', '--cbu', CBU]],
  ])('un cliente sin CUIT en %s: error que pide el CUIT', async (_name, args) => {
    await seed(personClient({ alias: 'juan', condicionIva: 1 }));

    const result = await run(...args, '--cliente', 'juan', ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('CUIT');
    expectNothingSentToArca();
  });

  it('uno que no está: CLIENT_NOT_FOUND con los parecidos, antes de ARCA', async () => {
    await seed(COMPANY);

    const result = await run('fc', ...SERVICES, '--cliente', 'nandu', ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'CLIENT_NOT_FOUND',
      sugerencia: expect.stringContaining('loro'),
    });
    expectNothingSentToArca();
  });

  it('clientes.db dañada: LOCAL_DATA_ERROR con cómo volver a una copia de clientes, antes de ARCA', async () => {
    await seed(COMPANY);
    truncateSync(fixture.clientsFile(), 100);

    const result = await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      sugerencia: expect.stringContaining('--clientes'),
    });
    expectNothingSentToArca();
  });
});

describe('el padrón con un cliente guardado (CLIENTES-1 PR 3)', () => {
  const production = () => fixture.configure({ consultarPadron: true, entornoPorDefecto: 'produccion' });

  it('completo: manda lo guardado y no consulta el padrón', async () => {
    production();
    await seed(COMPANY);
    json(await run('fa', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
  });

  it('sin condición, en producción: la consulta y usa la del padrón', async () => {
    production();
    await seed(WITHOUT_CONDITION);
    json(await run('fa', ...SERVICES, '--cliente', 'sin-condicion', ...EMIT));

    expect(sdk.padron.getTaxpayerDetails.mock.calls).toEqual([[Number(OTHER_CLIENT_CUIT)]]);
    expect(wsfeSent()).toEqual([
      expect.objectContaining({ CondicionIVAReceptorId: 1, DocNro: Number(OTHER_CLIENT_CUIT), DocTipo: 80 }),
    ]);
  });

  it('con una condición que no sirve para la letra (consumidor final en una A): la consulta', async () => {
    production();
    await seed(companyClient({ condicionIva: 5 }));
    json(await run('fa', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect(sdk.padron.getTaxpayerDetails).toHaveBeenCalledTimes(1);
    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
  });

  it('sin condición, en testing: no la consulta', async () => {
    fixture.configure({ consultarPadron: true, ivaReceptorPorDefecto: 'responsable-inscripto' });
    await seed(WITHOUT_CONDITION);
    json(await run('fa', ...SERVICES, '--cliente', 'sin-condicion', ...EMIT));

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(wsfeSent()).toEqual([expect.objectContaining({ CondicionIVAReceptorId: 1 })]);
  });
});

describe('--cargar con la clave cliente (CLIENTES-1 PR 3)', () => {
  const ITEM = { concepto: 'servicios', montoTotal: 1000 };

  it('un comprobante: la clave cliente completa el receptor', async () => {
    await seed(COMPANY);

    const file = fixture.writeInput('comprobante.json', { ...ITEM, cliente: 'loro' });

    json(await run('fc', '--cargar', file, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY)]);
  });

  it('un lote: cada comprobante con su cliente', async () => {
    await seed(COMPANY, PERSON);

    const file = fixture.writeInput('lote.json', [
      { ...ITEM, cliente: 'loro' },
      { ...ITEM, cliente: CLIENT_DNI },
    ]);

    json(await run('fc', '--cargar', file, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining(TO_COMPANY), expect.objectContaining(TO_PERSON)]);
  });

  it('un lote con un cliente que no está: BATCH_VALIDATION_ERROR con ese comprobante, y no emite ninguno', async () => {
    await seed(COMPANY, PERSON);

    const file = fixture.writeInput('lote.json', [
      { ...ITEM, cliente: 'loro' },
      { ...ITEM, cliente: 'no-esta' },
      { ...ITEM, cliente: CLIENT_DNI },
    ]);
    const result = await run('fc', '--cargar', file, ...EMIT);

    expect(failure(result)).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [expect.objectContaining({ codigo: 'CLIENT_NOT_FOUND', indice: 2 })] },
    });
    expect((failure(result).detalles as { comprobantes: unknown[] }).comprobantes).toHaveLength(1);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('--cliente en la línea de comandos vale para todo el lote', async () => {
    await seed(COMPANY);

    const file = fixture.writeInput('lote.json', [ITEM, { ...ITEM, montoTotal: 2000 }]);

    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockResolvedValueOnce({ cbteNro: 42 });
    json(await run('fc', '--cliente', 'loro', '--cargar', file, ...EMIT));

    expect(wsfeSent()).toEqual([
      expect.objectContaining({ ...TO_COMPANY, ImpTotal: 1000 }),
      expect.objectContaining({ ...TO_COMPANY, ImpTotal: 2000 }),
    ]);
  });
});

describe('clienteGuardado en el JSON, cliente_id y último uso (CLIENTES-1 PR 3)', () => {
  // Vale hoy: sin --cliente la clave no sale (aditivo).
  it('sin --cliente, el JSON no trae clienteGuardado', async () => {
    const result = json(await run('fc', ...SERVICES, '--cfinal', ...EMIT));

    expect(result).not.toHaveProperty('clienteGuardado');
  });

  it('con --cliente: clienteGuardado con id y alias', async () => {
    const [saved] = await seed(COMPANY);
    const result = json(await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect(result.clienteGuardado).toEqual({ alias: 'loro', id: saved!.id });
  });

  it('un cliente sin alias: alias null', async () => {
    const [saved] = await seed(PERSON);
    const result = json(await run('fb', ...SERVICES, '--cliente', CLIENT_DNI, ...EMIT));

    expect(result.clienteGuardado).toEqual({ alias: null, id: saved!.id });
  });

  it('en un lote, cada comprobante con el suyo', async () => {
    const [company, person] = await seed(COMPANY, PERSON);
    const ITEM = { concepto: 'servicios', montoTotal: 1000 };
    const file = fixture.writeInput('lote.json', [
      { ...ITEM, cliente: 'loro' },
      { ...ITEM, ivaReceptor: 'consumidor-final' },
      { ...ITEM, cliente: CLIENT_DNI },
    ]);

    sdk.wsfe.getLastVoucher
      .mockResolvedValueOnce({ cbteNro: 41 })
      .mockResolvedValueOnce({ cbteNro: 42 })
      .mockResolvedValueOnce({ cbteNro: 43 });

    const results = json<Json[]>(await run('fc', '--cargar', file, ...EMIT));

    expect(results.map((result) => result.clienteGuardado)).toEqual([
      { alias: 'loro', id: company!.id },
      undefined,
      { alias: null, id: person!.id },
    ]);
  });

  it('lo emitido queda en comprobantes.db con cliente_id', async () => {
    const [saved] = await seed(COMPANY);

    json(await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect(savedVoucherRows(fixture.vouchersFile())).toEqual([
      expect.objectContaining({ cliente_id: saved!.id, numero: 42, tipo_arca: 11 }),
    ]);
  });

  it('después del CAE anota el último uso del cliente', async () => {
    const [saved] = await seed(COMPANY);

    expect(saved!.lastUsedAt).toBeUndefined();
    json(await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT));

    expect((await fixture.store().findById(saved!.id))?.lastUsedAt).toEqual(expect.any(String));
  });

  it('rechazado por ARCA: no anota el último uso', async () => {
    const [saved] = await seed(COMPANY);

    sdk.wsfe.createVoucher.mockImplementation(async (request: { CbteDesde: number }) => ({
      cae: '',
      caeFchVto: '',
      response: {
        FeDetResp: {
          FECAEDetResponse: [
            {
              CbteDesde: request.CbteDesde,
              CbteHasta: request.CbteDesde,
              Observaciones: { Obs: [{ Code: 10016, Msg: 'Fecha fuera de rango' }] },
              Resultado: 'R',
            },
          ],
        },
      },
    }));

    const result = await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT);

    expect(result.stdout, String(result.error)).toMatch(/"estado": "rechazado"/);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect((await fixture.store().findById(saved!.id))?.lastUsedAt).toBeUndefined();
  });

  it('si touch falla: la emisión no cambia (exit 0, CAE, el mismo JSON) y el aviso va a stderr', async () => {
    await seed(COMPANY);
    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockResolvedValueOnce({ cbteNro: 42 });

    const working = await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT);

    await forgetIssued(fixture.profile.configDirectory, PROFILE_CUIT);
    faults.touch = true;

    const failing = await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT);
    const [first, second] = [json(working), json(failing)];
    const withoutNumber = ({ numero: _numero, solicitud: _solicitud, ...rest }: Json) => rest;

    expect(working.stderr).toBe('');
    expect(failing.code).toBe(0);
    expect(second).toMatchObject({ cae: '76463926585341', estado: 'aprobado' });
    expect(withoutNumber(second)).toEqual(withoutNumber(first));
    expect(failing.stderr).not.toBe('');
  });

  // Sin permisos de escritura: en Windows no aplica `chmod`, y root escribe igual.
  (process.platform === 'win32' || process.getuid?.() === 0 ? it.skip : it)(
    'si no se puede guardar el comprobante: la emisión sale igual, con clienteGuardado y el último uso',
    async () => {
      const [saved] = await seed(COMPANY);
      const folder = dirname(fixture.vouchersFile());

      mkdirSync(folder, { recursive: true });
      chmodSync(folder, 0o500);

      try {
        const result = await run('fc', ...SERVICES, '--cliente', 'loro', ...EMIT);

        expect(json(result)).toMatchObject({
          cae: '76463926585341',
          clienteGuardado: { alias: 'loro', id: saved!.id },
          guardadoLocal: { guardado: false },
        });
        expect((await fixture.store().findById(saved!.id))?.lastUsedAt).toEqual(expect.any(String));
      } finally {
        chmodSync(folder, 0o700);
      }
    },
  );
});

describe('una planilla con el documento de un cliente guardado', () => {
  it('lleva sus datos, como con el alias; el que no está guardado sigue como documento suelto', async () => {
    const receivers = capturePdfReceivers(fixture);

    await seed(PERSON);

    const document = CLIENT_DNI.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3');
    const path = join(fixture.profile.configDirectory, 'planilla.csv');

    writeFileSync(path, `Cliente;Monto\n${document};1000\n20.111.222;2000`);

    const [saved, loose] = json<Json[]>(await run('fc', '--cargar', path, '--cs', '--ir-ri', ...EMIT));

    expect(saved).toHaveProperty('clienteGuardado.id');
    expect(loose).not.toHaveProperty('clienteGuardado');
    expect(wsfeSent()).toHaveLength(2);
    expect(receivers()[0]).toMatchObject({ razonSocial: PERSON.nombre });
  });

  it('sin condición escrita, usa la guardada', async () => {
    await seed(PERSON);

    const path = join(fixture.profile.configDirectory, 'planilla.csv');

    writeFileSync(path, `Cliente;Monto\n${CLIENT_DNI};1000`);
    json(await run('fc', '--cargar', path, '--cs', ...EMIT));

    expect(wsfeSent()).toMatchObject([TO_PERSON]);
  });
});
