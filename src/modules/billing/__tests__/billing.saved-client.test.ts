import { describe, expect, it, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import {
  CLIENT_CUIT,
  CLIENT_DNI,
  companyClient,
  foreignClient,
  personClient,
} from '../../clients/__tests__/client-store.fixtures';
import { findClient } from '../../clients/client-actions';
import type { ClientData } from '../../clients/client-store';
import { canCompleteSavedClientFromPadron, type SavedClients } from '../../clients/saved-client';
import type { PadronGateway, Taxpayer } from '../../padron/padron';
import type { BillingDefaults } from '../billing.defaults';
import type { BillingFlags } from '../billing.input';
import { resolveBillingInputPlan } from '../billing.input-plan';
import type { BillingJsonInput } from '../billing.json-input';
import { resolveIvaConditionFromPadron } from '../billing.padron';
import { billingSavedClientRefs, lookupBillingSavedClients } from '../billing.saved-client';
import type { VoucherShortcut } from '../billing.types';

/**
 * El cliente guardado en la entrada de A, B y C (CLIENTES-1 PR 3): flags > `--cargar` > cliente > config, los dos
 * receptores, la letra, las notas sobre un asociado, el padrón y el lote. Sin CLI ni base de verdad: la de memoria.
 */

const NOW = new Date('2026-11-11T15:00:00Z');
const SERVICES = { concepto: 'servicios', montoTotal: 1000 };
const WITHOUT_CONDITION: ClientData = {
  alias: 'sin-condicion',
  nombre: 'Sin Condición SA',
  numeroDocumento: '27222222228',
  tipoDocumento: 80,
};

async function clientsOf(list: readonly ClientData[], refs: readonly string[], padron = false): Promise<SavedClients> {
  const store = memoryClientStore(list);
  const found = await lookupBillingSavedClients({
    find: (ref) => findClient(store, ref),
    flags: {},
    padron,
    source: refs.map((cliente) => ({ cliente })),
  });

  return found!;
}

async function plan(
  options: {
    readonly clients?: readonly ClientData[];
    readonly defaults?: BillingDefaults;
    readonly file?: BillingJsonInput | readonly BillingJsonInput[];
    readonly flags?: BillingFlags;
    readonly padron?: boolean;
    readonly shortcut?: VoucherShortcut;
  } = {},
) {
  const { clients = [companyClient(), personClient()], defaults = {}, flags = {}, padron = false } = options;
  const source = options.file;
  const store = memoryClientStore(clients);
  const savedClients = await lookupBillingSavedClients({
    find: (ref) => findClient(store, ref),
    flags,
    padron,
    source,
  });

  return resolveBillingInputPlan({
    defaults,
    flags: { ...SERVICES, ...flags },
    now: NOW,
    savedClients,
    shortcut: options.shortcut ?? 'fc',
    source,
  });
}

const one = async (options: Parameters<typeof plan>[0]) => (await plan(options)).inputs[0]!;

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

describe('--cliente completa el receptor', () => {
  it('documento, condición, nombre, domicilio y el vínculo', async () => {
    expect(await one({ flags: { cliente: 'loro' } })).toMatchObject({
      documentNumber: Number(CLIENT_CUIT),
      documentType: 'cuit',
      ivaCondition: 'responsable-inscripto',
      ivaConditionSource: undefined,
      receiverAddress: 'Calle Falsa 123, CABA',
      receiverName: 'Distribuidora Ñandú SRL',
      savedClient: { alias: 'loro', id: 'cliente-1' },
    });
    expect(await one({ flags: { cliente: CLIENT_DNI } })).toMatchObject({
      documentNumber: Number(CLIENT_DNI),
      documentType: 'dni',
      ivaCondition: 'consumidor-final',
      savedClient: { id: 'cliente-2' },
    });
  });

  it('sin --cliente ni clave cliente no hay vínculo ni se busca nada', async () => {
    const find = vi.fn();

    expect(
      await lookupBillingSavedClients({ find, flags: {}, padron: false, source: { ...SERVICES } }),
    ).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
    expect((await one({ flags: { ivaReceptor: 'consumidor-final' } })).savedClient).toBeUndefined();
  });
});

describe('precedencia: flag > --cargar > cliente > config', () => {
  const defaults: BillingDefaults = { defaultIvaCondition: 'consumidor-final' };

  it.each([
    ['solo el cliente', {}, {}, 'responsable-inscripto'],
    ['el archivo', {}, { ivaReceptor: 'sujeto-exento' }, 'sujeto-exento'],
    [
      'el flag',
      { ivaReceptor: 'responsable-monotributo' },
      { ivaReceptor: 'sujeto-exento' },
      'responsable-monotributo',
    ],
  ] as const)('condición con %s (y la config debajo)', async (_name, flags, file, expected) => {
    expect((await one({ defaults, file: { cliente: 'loro', ...file }, flags })).ivaCondition).toBe(expected);
  });

  it('nombre y domicilio: cada dato por separado', async () => {
    expect(
      await one({
        file: { cliente: 'loro', receptorNombre: 'Del Archivo' },
        flags: { receptorDomicilio: 'Del Flag 1' },
      }),
    ).toMatchObject({
      receiverAddress: 'Del Flag 1',
      receiverName: 'Del Archivo',
    });
  });

  it('nombre y domicilio del cliente quedan marcados como suyos; los escritos, no', async () => {
    // El aviso de lo que solo va en el PDF no nombra lo que no escribió quien factura.
    expect((await one({ flags: { cliente: 'loro' } })).fromSavedClient).toEqual(['receiverName', 'receiverAddress']);
    expect(
      (await one({ file: { cliente: 'loro', receptorNombre: 'Del Archivo' }, flags: {} })).fromSavedClient,
    ).toEqual(['receiverAddress']);
    expect(
      (await one({ flags: { cliente: 'loro', receptorDomicilio: 'Del Flag 1', receptorNombre: 'Del Flag' } }))
        .fromSavedClient,
    ).toBeUndefined();
    expect(
      (await one({ clients: [companyClient({ domicilio: undefined })], flags: { cliente: 'loro' } })).fromSavedClient,
    ).toEqual(['receiverName']);
  });

  it('un cliente sin condición, sin padrón: la de la config', async () => {
    expect(
      (await one({ clients: [WITHOUT_CONDITION], defaults, flags: { cliente: 'sin-condicion' } })).ivaCondition,
    ).toBe('consumidor-final');
  });

  it('un cliente sin condición, sin padrón ni config: error que pide el IVA receptor', async () => {
    expect(
      await failureOf(() => plan({ clients: [WITHOUT_CONDITION], flags: { cliente: 'sin-condicion' } })),
    ).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', error: expect.stringContaining('IVA receptor') });
  });
});

describe('el padrón con un cliente guardado (solo producción, `padron`)', () => {
  it('padron: solo en producción y con consultarPadron', () => {
    expect(canCompleteSavedClientFromPadron('produccion', true)).toBe(true);
    expect(canCompleteSavedClientFromPadron('produccion', false)).toBe(false);
    expect(canCompleteSavedClientFromPadron('testing', true)).toBe(false);
  });

  it('con la condición que sirve para la letra: no se consulta', async () => {
    expect(
      (await one({ flags: { cliente: 'loro' }, padron: true, shortcut: 'fa' })).ivaConditionSource,
    ).toBeUndefined();
  });

  it('sin condición: se consulta (missing sin config, default con config)', async () => {
    expect(
      await one({ clients: [WITHOUT_CONDITION], flags: { cliente: 'sin-condicion' }, padron: true, shortcut: 'fa' }),
    ).toMatchObject({ ivaConditionSource: 'missing' });
    expect(
      await one({
        clients: [WITHOUT_CONDITION],
        defaults: { defaultIvaCondition: 'responsable-inscripto' },
        flags: { cliente: 'sin-condicion' },
        padron: true,
        shortcut: 'fa',
      }),
    ).toMatchObject({ ivaCondition: 'responsable-inscripto', ivaConditionSource: 'default' });
  });

  it('con una condición que no sirve para la letra (consumidor final en una A): se consulta', async () => {
    expect(
      await one({
        clients: [companyClient({ condicionIva: 5 })],
        flags: { cliente: 'loro' },
        padron: true,
        shortcut: 'fa',
      }),
    ).toMatchObject({ ivaConditionSource: 'missing' });
  });

  // Decidido el 4/12 tras la revisión: la de la config nunca reemplaza una condición guardada que no sirve.
  it.each([
    ['sin config', {}],
    ['con config', { defaultIvaCondition: 'consumidor-final' as const }],
  ])('una condición guardada que no sirve para la letra, sin padrón (%s): error con la regla', async (_n, defaults) => {
    const error = await failureOf(() =>
      plan({
        clients: [companyClient({ nombre: 'ACME S.A.' })],
        defaults,
        flags: { cliente: 'loro' },
        shortcut: 'fb',
      }),
    );

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'cliente' } });
    // Revisión 2: el cliente con su referencia, como los otros errores del cliente guardado.
    expect(error.error).toBe('El cliente "loro" (ACME S.A.) es responsable inscripto: no va en una factura B.');
    expect(error.sugerencia).toContain('`arcli fa --cliente loro`');
    expect(error.sugerencia).toContain('`--ir-');
  });

  // Revisión 2 (Lucas: "nunca se reemplaza por la de la config"): con padrón, si no la trae, el mismo error.
  describe('una condición guardada que no sirve, con padrón y config', () => {
    const unfit = () =>
      one({
        clients: [companyClient({ nombre: 'ACME S.A.' })],
        defaults: { defaultIvaCondition: 'consumidor-final' },
        flags: { cliente: 'loro' },
        padron: true,
        shortcut: 'fb',
      });
    const taxpayer = (ivaCondition: Taxpayer['ivaCondition']): Taxpayer =>
      ({ address: null, cuit: Number(CLIENT_CUIT), ivaCondition, name: null }) as unknown as Taxpayer;

    it.each([
      ['el padrón falla', { getTaxpayer: async () => Promise.reject(new Error('sin red')) }],
      ['el padrón no lo tiene', { getTaxpayer: async () => null }],
      ['el padrón no informa la condición', { getTaxpayer: async () => taxpayer(null) }],
    ])('%s: el error de la regla, no la de la config', async (_name, gateway) => {
      const input = await unfit();
      const error = await failureOf(() => resolveIvaConditionFromPadron(input, gateway as PadronGateway));

      expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'cliente' } });
      expect(error.error).toBe('El cliente "loro" (ACME S.A.) es responsable inscripto: no va en una factura B.');
    });

    it('el padrón contesta una que sirve: gana el padrón', async () => {
      const resolved = await resolveIvaConditionFromPadron(await unfit(), {
        getTaxpayer: async () => taxpayer('sujeto-exento'),
      });

      expect(resolved.input).toMatchObject({ ivaCondition: 'sujeto-exento', ivaConditionSource: 'padron' });
    });
  });

  it('una condición guardada que no sirve, con la condición escrita: va la escrita', async () => {
    expect(
      await one({
        clients: [companyClient()],
        flags: { cliente: 'loro', ivaReceptor: 'sujeto-exento' },
        shortcut: 'fb',
      }),
    ).toMatchObject({ ivaCondition: 'sujeto-exento' });
  });

  it('sin `padron` (testing o consultarPadron apagado): nunca', async () => {
    expect(
      await one({
        clients: [WITHOUT_CONDITION],
        defaults: { defaultIvaCondition: 'responsable-inscripto', lookupIvaConditionInPadron: true },
        flags: { cliente: 'sin-condicion' },
        shortcut: 'fa',
      }),
    ).toMatchObject({ ivaCondition: 'responsable-inscripto', ivaConditionSource: undefined });
  });
});

describe('cuándo no aplica: INPUT_VALIDATION_ERROR', () => {
  it.each([
    ['--cuit', { numeroDocumento: 30709965812, tipoDocumento: 'cuit' }, '`--cuit`'],
    ['--dni', { numeroDocumento: 20123456, tipoDocumento: 'dni' }, '`--dni`'],
    ['--consumidor-final', { numeroDocumento: 0, tipoDocumento: 'consumidor-final' }, '`--consumidor-final`'],
  ])('--cliente con %s: dos receptores', async (_name, documentFlags, flag) => {
    const error = await failureOf(() => plan({ flags: { cliente: 'loro', ...documentFlags } }));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'cliente' } });
    expect(error.error).toContain('`--cliente`');
    expect(error.error).toContain(flag);
  });

  it('el documento de --cargar con un cliente: dos receptores (decidido el 4/12)', async () => {
    expect(
      await failureOf(() =>
        plan({ file: { cliente: 'loro', numeroDocumento: Number(CLIENT_DNI), tipoDocumento: 'dni' } }),
      ),
    ).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', error: expect.stringContaining('dos receptores') });
    expect(
      await failureOf(() =>
        plan({ file: { numeroDocumento: Number(CLIENT_DNI), tipoDocumento: 'dni' }, flags: { cliente: 'loro' } }),
      ),
    ).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
  });

  it('una nota sobre un asociado', async () => {
    const error = await failureOf(() =>
      plan({
        flags: { cliente: 'loro', comprobanteAsociado: { atajo: 'fc', numero: 12, puntoVenta: 3 } },
        shortcut: 'ncc',
      }),
    );

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(error.error).toMatch(/asociado/);
  });

  it('una nota por período sí', async () => {
    expect(
      await one({
        flags: { cliente: 'loro', periodoAsociado: { desde: '01/10/2026', hasta: '31/10/2026' } },
        shortcut: 'ncc',
      }),
    ).toMatchObject({ documentType: 'cuit' });
  });

  it('uno del exterior en fc: sugiere arcli fe --cliente', async () => {
    const error = await failureOf(() => plan({ clients: [foreignClient()], flags: { cliente: 'acme-us' } }));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', sugerencia: 'Usá `arcli fe --cliente acme-us`.' });
  });

  it.each(['fa', 'fcea'] as const)('uno sin CUIT en %s: pide el CUIT', async (shortcut) => {
    const error = await failureOf(() =>
      plan({
        clients: [personClient({ alias: 'juan', condicionIva: 1 })],
        flags: { cliente: 'juan', cbu: '0110599520000012345678' },
        shortcut,
      }),
    );

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(error.error).toContain('CUIT');
  });

  // Revisión de CLIENTES-1 PR 3: el sujeto con su artículo, no en minúscula a mano.
  it('uno sin CUIT en una FCE: nombra el comprobante con su artículo', async () => {
    const error = await failureOf(() =>
      plan({
        clients: [personClient({ alias: 'juan', condicionIva: 1 })],
        flags: { cbu: '0110599520000012345678', cliente: 'juan' },
        shortcut: 'fcea',
      }),
    );

    // Antes salía "la factura de crédito electrónica a": la letra va en mayúscula.
    expect(error.error).toContain('la factura de crédito electrónica A solo');
  });

  it('uno que no está: CLIENT_NOT_FOUND con los parecidos', async () => {
    expect(await failureOf(() => plan({ flags: { cliente: 'nandu' } }))).toMatchObject({
      codigo: 'CLIENT_NOT_FOUND',
      sugerencia: expect.stringContaining('loro'),
    });
  });
});

describe('--cargar con la clave cliente y el lote', () => {
  it('cada comprobante con su cliente; un cliente se busca una sola vez', async () => {
    const store = memoryClientStore([companyClient(), personClient()]);
    const find = vi.fn((ref: string) => findClient(store, ref));
    const source = [{ cliente: 'loro' }, { cliente: CLIENT_DNI }, { cliente: 'loro' }];
    const savedClients = await lookupBillingSavedClients({ find, flags: {}, padron: false, source });
    const result = resolveBillingInputPlan({
      defaults: {},
      flags: SERVICES,
      now: NOW,
      savedClients,
      shortcut: 'fc',
      source,
    });

    expect(find.mock.calls.map(([ref]) => ref)).toEqual(['loro', CLIENT_DNI]);
    expect(result.inputs.map(({ documentType }) => documentType)).toEqual(['cuit', 'dni', 'cuit']);
  });

  it('un cliente que no está: el error de ese comprobante, con su índice; los demás se arman', async () => {
    const result = await plan({ file: [{ cliente: 'loro' }, { cliente: 'no-esta' }, { cliente: CLIENT_DNI }] });

    expect(result.invalidItems).toEqual([expect.objectContaining({ code: 'CLIENT_NOT_FOUND', index: 2 })]);
    expect(result.inputIndexes).toEqual([1, 3]);
  });

  it('--cliente en la línea vale para todo el lote y gana a la clave cliente', async () => {
    const result = await plan({ file: [{}, { cliente: CLIENT_DNI }], flags: { cliente: 'loro' } });

    expect(result.inputs.map(({ savedClient }) => savedClient?.alias)).toEqual(['loro', 'loro']);
    expect(billingSavedClientRefs({ cliente: 'loro' }, [{ cliente: 'otro' }])).toEqual(['loro']);
  });

  it('una base que no se puede leer corta todo: no es de un comprobante', async () => {
    const find = vi.fn(async () => Promise.reject(new Error('disk I/O error')));

    await expect(
      lookupBillingSavedClients({ find, flags: { cliente: 'loro' }, padron: false, source: undefined }),
    ).rejects.toThrow('disk I/O error');
  });
});

// Revisión de #367 (3): la misma regla de nombre que el asistente y la E, razón social o, sin ella, la fantasía.
describe('el nombre del receptor de un cliente guardado', () => {
  it('sin razón social, el nombre de fantasía', async () => {
    const kiosco: ClientData = {
      alias: 'kiosco',
      condicionIva: 5,
      nombreFantasia: 'Kiosco Fantasía',
      numeroDocumento: '27123456',
      tipoDocumento: 96,
    };

    expect(await one({ clients: [kiosco], flags: { cliente: 'kiosco' } })).toMatchObject({
      receiverName: 'Kiosco Fantasía',
    });
  });
});

describe('clientsOf (arnés)', () => {
  it('arma los clientes por referencia', async () => {
    expect((await clientsOf([companyClient()], ['loro'])).byRef.get('loro')).toMatchObject({ alias: 'loro' });
  });
});
