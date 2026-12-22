import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore, storedRecord } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import type { PadronGateway, Taxpayer } from '../../padron/padron';
import { addClient, CLIENT_LATEST_VOUCHERS, editClient, findClient, removeClient, showClient } from '../client-actions';
import { clientDeleteConfirmationError } from '../client-errors';
import {
  assertClientCanBeSaved,
  CLEARABLE_CLIENT_FIELDS,
  type ClearableClientField,
  clientChangesFromInput,
  clientDataFromInput,
} from '../client-input';
import { type ClientPadronOptions, completeClientFromPadron, padronChangesFor } from '../client-padron';

import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  CLIENT_DNI,
  companyClient,
  foreignClient,
  personClient,
} from './client-store.fixtures';

/**
 * Los casos de uso de `arcli clientes` (CLIENTES-1 PR 2) con una base en memoria y el padrón falso: qué llega a la
 * base y al padrón, y qué ve quien usa el CLI (errores con su campo, avisos).
 */

const NOW = new Date('2026-11-28T15:00:00.000Z');

const TAXPAYER: Taxpayer = {
  activities: [],
  address: 'AV SIEMPRE VIVA 742, CP 1425, CIUDAD AUTONOMA BUENOS AIRES',
  cuit: Number(CLIENT_CUIT),
  ivaCondition: 'responsable-inscripto',
  keyStatus: 'ACTIVO',
  monotributoCategory: null,
  monotributoCategoryLetter: null,
  monotributoCategorySince: null,
  name: 'CLIENTE DE PRUEBA SA',
  notices: [],
  personType: 'juridica',
  taxes: [],
};

function padron(answer: () => Promise<Taxpayer | null> = async () => TAXPAYER) {
  const gateway: PadronGateway = { getTaxpayer: vi.fn(answer) };
  const options: ClientPadronOptions = {
    clock: { now: () => NOW },
    enabled: true,
    environment: 'produccion',
    gateway: () => gateway,
  };

  return { gateway, options };
}

/** El error que lanzó `run`, como en el `--json`. */
async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

describe('clientDataFromInput', () => {
  it('el documento sin guiones, con su tipo; la condición de IVA como el código de ARCA', async () => {
    expect(
      await clientDataFromInput({ condicionIva: 'responsable-inscripto', cuit: CLIENT_CUIT_DASHED, nombre: ' Acme ' }),
    ).toEqual({ condicionIva: 1, nombre: 'Acme', numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 });
    expect(await clientDataFromInput({ dni: '12.345.678' })).toEqual({
      numeroDocumento: CLIENT_DNI,
      tipoDocumento: 96,
    });
    expect(await clientDataFromInput({ cuil: '27-33333333-9' })).toEqual({
      numeroDocumento: '27333333339',
      tipoDocumento: 86,
    });
  });

  it.each([
    ['dos documentos', { cuit: CLIENT_CUIT, dni: CLIENT_DNI }, 'documento', /`--cuit` y `--dni` juntos/],
    ['un CUIT con el dígito verificador mal', { cuit: '30711111112' }, 'cuit', /dígito verificador/],
    ['un DNI corto', { dni: '123' }, 'dni', /de 6 a 8 dígitos/],
    ['un alias de dígitos', { alias: '12345' }, 'alias', /alias no puede ser solo números/],
    ['un email sin dominio', { emails: ['ok@example.com', 'no-es-un-email'] }, 'emails', /"no-es-un-email"/],
    ['una condición que no existe', { condicionIva: 'inscripto' }, 'condicionIva', /"inscripto" no existe/],
    ['una razón social vacía', { nombre: '  ' }, 'nombre', /^La razón social no puede estar vacía\.$/],
    ['unas notas vacías', { notas: '' }, 'notas', /^Las notas no pueden estar vacías\.$/],
    ['un teléfono vacío', { telefono: ' ' }, 'telefono', /^El teléfono no puede estar vacío\.$/],
    ['un DNI con letras', { dni: '12A45678' }, 'dni', /de 6 a 8 dígitos/],
    ['un DNI vacío', { dni: ' ' }, 'dni', /^`--dni` vacío no es un documento válido\.$/],
    ['un CUIT del país corto', { cuitPais: '123', paisDestino: '212' }, 'cuitPais', /11 dígitos/],
    ['Argentina como país', { paisDestino: '200' }, 'paisDestino', /Argentina/],
    ['CUIT del país sin país', { cuitPais: '55000002126' }, 'paisDestino', /necesita el país/],
  ])('%s: INPUT_VALIDATION_ERROR con el campo', async (_name, input, campo, message) => {
    const error = await failureOf(() => clientDataFromInput(input));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo } });
    expect(error.error).toMatch(message);
  });

  it('Argentina por nombre: el mismo error que con el código 200, no el de `fe`', async () => {
    const countries = async () => [
      { code: 200, name: 'ARGENTINA' },
      { code: 212, name: 'ESTADOS UNIDOS' },
    ];
    const byName = await failureOf(() => clientDataFromInput({ paisDestino: 'Argentina' }, countries));
    const byCode = await failureOf(() => clientDataFromInput({ paisDestino: '200' }, countries));

    expect(byName).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'paisDestino' } });
    expect(byName.error).toBe(byCode.error);
    expect(byName.error).not.toContain('factura');
  });

  it('el país por código sin la tabla; por nombre, con la tabla de ARCA', async () => {
    expect(await clientDataFromInput({ paisDestino: '212' })).toEqual({ pais: 212 });

    const countries = vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);

    expect(await clientDataFromInput({ paisDestino: 'estados unidos' }, countries)).toEqual({ pais: 212 });
    expect(await failureOf(() => clientDataFromInput({ paisDestino: 'Brasil' }, countries))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'paisDestino' },
    });
    expect(await failureOf(() => clientDataFromInput({ paisDestino: 'estados unidos' }))).toMatchObject({
      detalles: { campo: 'paisDestino' },
      error: expect.stringContaining('código'),
    });
  });
});

describe('assertClientCanBeSaved: razón social o documento (decidido el 3/12)', () => {
  it.each([
    ['la razón social', { nombre: 'Acme' }],
    ['el documento', { numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 }],
  ])('alcanza con %s', (_name, data) => {
    expect(() => assertClientCanBeSaved(data)).not.toThrow();
  });

  it('sin ninguno de los dos: INPUT_VALIDATION_ERROR que dice qué falta', () => {
    expect(() => assertClientCanBeSaved({ alias: 'acme', nombreFantasia: 'Acme' })).toThrow(
      /razón social o el documento/,
    );
  });
});

describe('clientChangesFromInput', () => {
  it('solo lo pasado; lo de clear en null; emails reemplaza la lista', async () => {
    expect(
      await clientChangesFromInput({ clear: ['telefono', 'nombreFantasia'], emails: ['nuevo@example.com'] }),
    ).toEqual({ emails: ['nuevo@example.com'], nombreFantasia: null, telefono: null });
    expect(await clientChangesFromInput({})).toEqual({});
  });

  it('se vacían los datos de los --sin-* del diseño', async () => {
    const clear: ClearableClientField[] = [...CLEARABLE_CLIENT_FIELDS];

    expect(Object.keys(await clientChangesFromInput({ clear })).sort()).toEqual([
      'alias',
      'contacto',
      'domicilio',
      'emails',
      'nombreFantasia',
      'notas',
      'telefono',
    ]);
  });

  it('cambiar y vaciar el mismo dato: INPUT_VALIDATION_ERROR que nombra los dos flags', async () => {
    const error = await failureOf(() => clientChangesFromInput({ clear: ['emails'], emails: ['a@example.com'] }));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'emails' } });
    expect(error.error).toContain('`--sin-email` y `--email`');
  });
});

describe('completeClientFromPadron (agregar)', () => {
  it('completa lo que falta y anota cuándo consultó; lo escrito gana', async () => {
    const { gateway, options } = padron();
    const written = {
      condicionIva: 6,
      nombre: 'Distribuidora Ñandú SRL',
      numeroDocumento: CLIENT_CUIT,
      tipoDocumento: 80,
    };

    expect(await completeClientFromPadron(written, options)).toEqual({
      data: { ...written, domicilio: TAXPAYER.address, padronConsultadoEl: NOW.toISOString() },
      warnings: [],
    });
    expect(gateway.getTaxpayer).toHaveBeenCalledWith(Number(CLIENT_CUIT));
  });

  it.each([
    ['apagado', { enabled: false }, { numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 }],
    ['con DNI', {}, { numeroDocumento: CLIENT_DNI, tipoDocumento: 96 }],
    ['del exterior', {}, { nombre: 'Acme Inc.', pais: 212 }],
  ])('%s: no consulta ni avisa', async (_name, overrides, data) => {
    const { gateway, options } = padron();

    expect(await completeClientFromPadron(data, { ...options, ...overrides })).toEqual({ data, warnings: [] });
    expect(gateway.getTaxpayer).not.toHaveBeenCalled();
  });

  it('en testing no consulta, y lo dice', async () => {
    const { gateway, options } = padron();
    const data = { numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 };
    const result = await completeClientFromPadron(data, { ...options, environment: 'testing' });

    expect(result.data).toBe(data);
    expect(result.warnings.join()).toMatch(/testing.*padrón|padrón.*testing/i);
    expect(gateway.getTaxpayer).not.toHaveBeenCalled();
  });

  it.each([
    ['no contesta', padron(async () => Promise.reject(new Error('connect ETIMEDOUT'))).options, /ETIMEDOUT/],
    [
      'no se puede armar (sin certificado)',
      {
        ...padron().options,
        gateway: () => {
          throw new AppError('Falta el certificado de producción.', { code: 'CONFIGURATION_ERROR' });
        },
      },
      /certificado/,
    ],
    [
      'no autoriza el servicio',
      padron(async () => Promise.reject(new AppError('No autorizado.', { code: 'PADRON_SERVICE_NOT_AUTHORIZED' })))
        .options,
      /consultarPadron false/,
    ],
    ['no tiene el CUIT', padron(async () => null).options, /no figura en el padrón/],
  ])('si el padrón %s: los datos como estaban y un aviso', async (_name, options, reason) => {
    const data = { nombre: 'Distribuidora Ñandú SRL', numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 };
    const result = await completeClientFromPadron(data, options);

    expect(result.data).toBe(data);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/padrón/);
    expect(result.warnings[0]).toMatch(reason);
  });
});

describe('padronChangesFor (editar --padron)', () => {
  it('lo que trae el padrón, para pisar lo guardado', async () => {
    expect(await padronChangesFor(CLIENT_CUIT, padron().options)).toEqual({
      changes: {
        condicionIva: 1,
        domicilio: TAXPAYER.address,
        nombre: TAXPAYER.name,
        padronConsultadoEl: NOW.toISOString(),
      },
      warnings: [],
    });
  });

  it('lo que el padrón no informa no se vacía', async () => {
    const { options } = padron(async () => ({ ...TAXPAYER, address: null, ivaCondition: null }));

    expect((await padronChangesFor(CLIENT_CUIT, options)).changes).toEqual({
      nombre: TAXPAYER.name,
      padronConsultadoEl: NOW.toISOString(),
    });
  });

  it('si falla, corta diciendo que fue el padrón y que no cambió nada, con el código del error', async () => {
    const plain = await failureOf(() =>
      padronChangesFor(CLIENT_CUIT, padron(async () => Promise.reject(new Error('connect ETIMEDOUT'))).options),
    );
    const authorized = await failureOf(() =>
      padronChangesFor(
        CLIENT_CUIT,
        padron(async () => Promise.reject(new AppError('No autorizado.', { code: 'PADRON_SERVICE_NOT_AUTHORIZED' })))
          .options,
      ),
    );

    expect(plain).toMatchObject({
      codigo: 'UNEXPECTED_ERROR',
      // Sin el error entero entre paréntesis (galería de la 2.7).
      error: 'No se pudo consultar el padrón de ARCA: connect ETIMEDOUT. No se cambió el cliente.',
    });
    expect(authorized).toMatchObject({ codigo: 'PADRON_SERVICE_NOT_AUTHORIZED' });
  });

  it('un CUIT que no está: TAXPAYER_NOT_FOUND', async () => {
    expect(await failureOf(() => padronChangesFor(CLIENT_CUIT, padron(async () => null).options))).toMatchObject({
      codigo: 'TAXPAYER_NOT_FOUND',
    });
  });
});

describe('findClient', () => {
  it('por id, alias o documento con guiones', async () => {
    const store = memoryClientStore([companyClient()]);
    const [company] = await store.list();

    expect((await findClient(store, 'loro')).id).toBe(company!.id);
    expect((await findClient(store, CLIENT_CUIT_DASHED)).id).toBe(company!.id);
  });

  it('uno que no está: CLIENT_NOT_FOUND con hasta 3 parecidos por nombre en la sugerencia', async () => {
    const store = memoryClientStore(
      ['Norte', 'Sur', 'Este', 'Oeste'].map((side, index) => ({
        nombre: `Ñandú ${side} SA`,
        numeroDocumento: String(30_712_222_220 + index),
        tipoDocumento: 80,
      })),
    );
    const error = await failureOf(() => findClient(store, 'nandu'));

    expect(error).toMatchObject({ codigo: 'CLIENT_NOT_FOUND', error: 'No hay un cliente guardado con "nandu".' });
    // Entre paréntesis, lo que se escribe para encontrarlo (galería de la 2.7).
    expect(error.sugerencia).toContain('Ñandú Norte SA (30-71222222-0)');
    expect(String(error.sugerencia).match(/Ñandú/g)).toHaveLength(3);
  });

  it('sin parecidos: cómo ver la lista', async () => {
    const error = await failureOf(() => findClient(memoryClientStore([companyClient()]), 'globex'));

    expect(error.sugerencia).toContain('`arcli clientes`');
  });
});

describe('el documento como al facturar (revisión del 3/12)', () => {
  it.each([
    ['DNI con puntos', { dni: '12.345.678' }, CLIENT_DNI],
    ['DNI con guiones y espacios', { dni: '12-345 678' }, CLIENT_DNI],
    ['DNI con un cero adelante', { dni: '01234567' }, '1234567'],
    ['CUIT con espacios', { cuit: '30 71111111 1' }, CLIENT_CUIT],
    ['CUIT con un cero adelante', { cuit: '030711111111' }, CLIENT_CUIT],
  ])('%s: se guarda sin separadores ni ceros adelante', async (_name, input, numeroDocumento) => {
    expect(await clientDataFromInput(input)).toMatchObject({ numeroDocumento });
  });

  it('`--dni 01234567` ve sus comprobantes, que ARCA guarda sin el cero', async () => {
    const clients = memoryClientStore();
    const record = storedRecord(
      {
        cae: '76100000000001',
        fecha: '2026-11-27',
        fuente: 'emitido',
        numero: 1,
        puntoVenta: 2,
        receptorNumeroDocumento: '1234567',
        receptorTipoDocumento: 96,
        servicio: 'wsfe',
        tipo: 11,
        totalCentavos: 100,
      },
      '2026-11-28T15:00:00.000Z',
    );

    await addClient(clients, { dni: '01234567', nombre: 'Ana' }, { padron: padron().options });

    const shown = await showClient({ clients, vouchers: memoryVoucherRecordStore([record]) }, '01234567');

    expect(shown.vouchers.map(({ cae }) => cae)).toEqual(['76100000000001']);
  });
});

describe('showClient', () => {
  it.each([
    ['LocalDataError', new LocalDataError('damaged', 'base falsa'), /comprobantes/],
    [
      'el LOCAL_DATA_ERROR que arma quien llama',
      new AppError('La base está dañada.', {
        code: 'LOCAL_DATA_ERROR',
        suggestion: 'Volvé a la última copia con `arcli datos restaurar ultima`.',
      }),
      /^La base está dañada\. La ficha sale sin sus últimos comprobantes\. .*arcli datos restaurar ultima/,
    ],
  ])('si la base de comprobantes falla (%s): la ficha sin comprobantes y un aviso', async (_name, fault, text) => {
    const shown = await showClient(
      {
        clients: memoryClientStore([companyClient()]),
        vouchers: memoryVoucherRecordStore([], { findByReceiver: fault }),
      },
      'loro',
    );

    expect(shown.client.alias).toBe('loro');
    expect(shown.vouchers).toEqual([]);
    expect(shown.warnings).toHaveLength(1);
    expect(shown.warnings[0]).toMatch(text);
  });

  it('un error que no es de la base sí corta', async () => {
    await expect(
      showClient(
        {
          clients: memoryClientStore([companyClient()]),
          vouchers: memoryVoucherRecordStore([], { findByReceiver: new TypeError('bug') }),
        },
        'loro',
      ),
    ).rejects.toThrow('bug');
  });

  it('los últimos 5 comprobantes por su documento', async () => {
    const clients = memoryClientStore([companyClient()]);
    const vouchers = memoryVoucherRecordStore();
    const spy = vi.spyOn(vouchers, 'findByReceiver');

    expect((await showClient({ clients, vouchers }, 'loro')).vouchers).toEqual([]);
    expect(spy).toHaveBeenCalledWith(CLIENT_CUIT, CLIENT_LATEST_VOUCHERS, 'cliente-1');
    expect(CLIENT_LATEST_VOUCHERS).toBe(5);
  });

  it('uno del exterior, sin documento: los facturados con --cliente, por el vínculo (CLIENTES-1 PR 3)', async () => {
    const clients = memoryClientStore([foreignClient()]);
    const { id } = await findClient(clients, 'acme-us');
    const linked = storedRecord(
      {
        cae: '76100000000008',
        clienteId: id,
        fecha: '2026-11-27',
        fuente: 'emitido',
        numero: 8,
        puntoVenta: 2,
        servicio: 'wsfex',
        tipo: 19,
        totalCentavos: 150_000,
      },
      '2026-11-28T15:00:00.000Z',
    );
    const vouchers = memoryVoucherRecordStore([linked]);

    expect((await showClient({ clients, vouchers }, 'acme-us')).vouchers).toEqual([linked]);
  });
});

describe('el país por nombre va después de lo que se valida sin red', () => {
  const countries = () => vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);

  it('agregar con un alias tomado: CLIENT_ALREADY_EXISTS sin pedir la tabla', async () => {
    const table = countries();
    const error = await failureOf(() =>
      addClient(
        memoryClientStore([companyClient()]),
        { alias: 'loro', nombre: 'Acme Inc.', paisDestino: 'Estados Unidos' },
        { countries: table, padron: padron().options },
      ),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'alias' } });
    expect(table).not.toHaveBeenCalled();
  });

  it('editar uno que no está: CLIENT_NOT_FOUND sin pedir la tabla', async () => {
    const table = countries();

    expect(
      await failureOf(() =>
        editClient(
          memoryClientStore([companyClient()]),
          'globex',
          { paisDestino: 'Estados Unidos' },
          { countries: table, padron: padron().options },
        ),
      ),
    ).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect(table).not.toHaveBeenCalled();
  });

  it('con todo en orden, la resuelve: agregar y editar', async () => {
    const store = memoryClientStore([foreignClient({ pais: 203 })]);
    const table = countries();

    expect(
      (
        await editClient(
          store,
          'acme-us',
          { paisDestino: 'estados unidos' },
          { countries: table, padron: padron().options },
        )
      ).client.pais,
    ).toBe(212);
    expect(
      (
        await addClient(
          store,
          { nombre: 'Globex', paisDestino: 'Estados Unidos' },
          { countries: table, padron: padron().options },
        )
      ).client.pais,
    ).toBe(212);
    expect(table).toHaveBeenCalledTimes(2);
  });
});

describe('addClient', () => {
  it.each([
    ['el documento', { cuit: CLIENT_CUIT_DASHED, nombre: 'Otra SA' }, 'documento', /Editá el cliente/],
    ['el alias', { alias: 'LORO', dni: CLIENT_DNI, nombre: 'Juan' }, 'alias', /Usá otro alias/],
  ])('otro ya tiene %s: CLIENT_ALREADY_EXISTS antes del padrón, sin red', async (_name, input, campo, suggestion) => {
    const store = memoryClientStore([companyClient()]);
    const { gateway, options } = padron();
    const error = await failureOf(() => addClient(store, input, { padron: options }));

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo } });
    expect(error.sugerencia).toMatch(suggestion);
    expect(gateway.getTaxpayer).not.toHaveBeenCalled();
    expect(store.created).toEqual([]);
  });

  it('guarda lo escrito completado con el padrón, con los avisos', async () => {
    const store = memoryClientStore();
    const { options } = padron();
    const result = await addClient(
      store,
      { cuit: CLIENT_CUIT, nombre: 'Distribuidora Ñandú SRL' },
      { padron: options },
    );

    expect(store.created).toEqual([
      {
        condicionIva: 1,
        domicilio: TAXPAYER.address,
        nombre: 'Distribuidora Ñandú SRL',
        numeroDocumento: CLIENT_CUIT,
        padronConsultadoEl: NOW.toISOString(),
        tipoDocumento: 80,
      },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('el padrón trae la razón social que faltaba: alcanza con el CUIT', async () => {
    const store = memoryClientStore();

    await addClient(store, { cuit: CLIENT_CUIT }, { padron: padron().options });

    expect(store.created[0]).toMatchObject({ nombre: TAXPAYER.name });
  });

  it('sin razón social ni documento no llega a la base', async () => {
    const store = memoryClientStore();

    expect(await failureOf(() => addClient(store, { alias: 'acme' }, { padron: padron().options }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
    });
    expect(store.created).toEqual([]);
  });

  it('una entrada inválida no consulta el padrón', async () => {
    const { gateway, options } = padron();

    await expect(
      addClient(memoryClientStore(), { cuit: CLIENT_CUIT, emails: ['x'] }, { padron: options }),
    ).rejects.toThrow(/email/);
    expect(gateway.getTaxpayer).not.toHaveBeenCalled();
  });
});

describe('editClient', () => {
  it('cambia solo lo pasado, con el updatedAt que leyó', async () => {
    const store = memoryClientStore([companyClient()]);
    const before = await findClient(store, 'loro');
    const { client, warnings } = await editClient(
      store,
      'loro',
      { clear: ['emails'], telefono: '11 4444-5555' },
      { padron: padron().options },
    );

    expect(store.updates).toEqual([{ changes: { emails: null, telefono: '11 4444-5555' }, id: before.id }]);
    expect(client).toMatchObject({ nombre: before.nombre, telefono: '11 4444-5555' });
    expect(client.emails).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('sin nada que cambiar: INPUT_VALIDATION_ERROR, sin abrir la base', async () => {
    const store = memoryClientStore([companyClient()]);

    expect(await failureOf(() => editClient(store, 'loro', {}, { padron: padron().options }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cambios' },
    });
    expect(store.calls).toEqual([]);
  });

  it('con --padron pisa lo guardado, pero lo escrito en la misma corrida gana; aunque la config lo apague', async () => {
    const store = memoryClientStore([
      companyClient({ condicionIva: 6, domicilio: 'Calle Vieja 1', nombre: 'Viejo SA' }),
    ]);
    const { gateway, options } = padron();
    const { client } = await editClient(
      store,
      'loro',
      { nombre: 'Elegido SA' },
      { padron: { ...options, enabled: false }, refreshFromPadron: true },
    );

    expect(gateway.getTaxpayer).toHaveBeenCalledWith(Number(CLIENT_CUIT));
    expect(client).toMatchObject({
      condicionIva: 1,
      domicilio: TAXPAYER.address,
      nombre: 'Elegido SA',
      padronConsultadoEl: NOW.toISOString(),
    });
  });

  it('con --padron y el padrón fallando: no cambia nada', async () => {
    const store = memoryClientStore([companyClient()]);
    const { options } = padron(async () => Promise.reject(new Error('connect ETIMEDOUT')));

    await expect(
      editClient(store, 'loro', { telefono: '11 4444-5555' }, { padron: options, refreshFromPadron: true }),
    ).rejects.toThrow(/padrón/);
    expect(store.updates).toEqual([]);
  });

  it('con --padron en testing, solo: no consulta ni guarda, y lo dice', async () => {
    const store = memoryClientStore([companyClient()]);
    const { gateway, options } = padron();
    const result = await editClient(
      store,
      'loro',
      {},
      { padron: { ...options, environment: 'testing' }, refreshFromPadron: true },
    );

    expect(gateway.getTaxpayer).not.toHaveBeenCalled();
    expect(store.updates).toEqual([]);
    expect(result.warnings.join()).toMatch(/testing/);
  });

  it('con --padron, un cliente sin CUIT: INPUT_VALIDATION_ERROR', async () => {
    const store = memoryClientStore([personClient({ alias: 'juan' })]);

    expect(
      await failureOf(() => editClient(store, 'juan', {}, { padron: padron().options, refreshFromPadron: true })),
    ).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'padron' } });
  });
});

describe('sugerencias de los errores del store', () => {
  it('CLIENT_CHANGED: repetir el cambio', async () => {
    const store = memoryClientStore([companyClient()]);
    const client = await findClient(store, 'loro');

    await store.update(client.id, { notas: 'otro' }, { expectedUpdatedAt: client.updatedAt });

    expect(
      await failureOf(() => store.update(client.id, { notas: 'yo' }, { expectedUpdatedAt: client.updatedAt })),
    ).toMatchObject({ codigo: 'CLIENT_CHANGED', sugerencia: expect.stringContaining('Repetí el cambio') });
  });
});

describe('eliminar', () => {
  it('removeClient lo saca de la lista y devuelve quién era', async () => {
    const store = memoryClientStore([companyClient(), personClient()]);
    const company = await findClient(store, 'loro');

    expect(await removeClient(store, company)).toBe(company);
    expect((await store.list()).map(({ nombre }) => nombre)).toEqual(['Juan Pérez']);
  });

  it('sin confirmación: CLIENT_DELETE_CONFIRMATION, con --confirmar en la sugerencia', () => {
    expect(serializeError(clientDeleteConfirmationError())).toMatchObject({
      codigo: 'CLIENT_DELETE_CONFIRMATION',
      sugerencia: expect.stringContaining('`--confirmar`'),
    });
  });
});
