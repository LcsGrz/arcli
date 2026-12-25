import { describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import type { CondicionIva } from '../../invoices/types.js';
import { letraPara } from '../letter.js';
import { createRegistry } from '../registry.js';

const CUIT = 20_333_333_334;
const soapError = (mensaje: string) =>
  new ArcaError('ERROR_SOAP', mensaje, { enviado: true, falla: { codigo: 'soap:Server', mensaje } });
const registry = (operations: Readonly<Record<string, (request: never) => Promise<unknown>>>) =>
  createRegistry({
    ws_sr_constancia_inscripcion: operations,
    ws_sr_padron_a13: operations,
  } as unknown as Pick<ArcaServices, 'ws_sr_constancia_inscripcion' | 'ws_sr_padron_a13'>);
const consulting = async (personaReturn: object | undefined) =>
  registry({ getPersona_v2: async () => Promise.resolve({ personaReturn }) }).consultar('20-33333333-4');

describe('la letra', () => {
  const all = [
    'cliente del exterior',
    'consumidor final',
    'exento',
    'iva liberado',
    'iva no alcanzado',
    'monotributista social',
    'monotributo',
    'monotributo promovido',
    'no categorizado',
    'proveedor del exterior',
    'responsable inscripto',
  ] as const satisfies readonly CondicionIva[];
  const receivesA: readonly CondicionIva[] = [
    'monotributista social',
    'monotributo',
    'monotributo promovido',
    'responsable inscripto',
  ];

  it.each(all)('de un responsable inscripto a: %s', (receptor) => {
    expect(letraPara('responsable inscripto', receptor)).toBe(receivesA.includes(receptor) ? 'A' : 'B');
  });

  it.each(['exento', 'monotributista social', 'monotributo', 'monotributo promovido'] as const)(
    'de %s a cualquiera, C',
    (emisor) => {
      expect([...all, undefined].map((receptor) => letraPara(emisor, receptor))).toEqual(
        Array.from({ length: 12 }, () => 'C'),
      );
    },
  );

  it('si falta una condición no se supone', () => {
    expect(letraPara('responsable inscripto', undefined)).toBeUndefined();
    expect(letraPara(undefined, 'consumidor final')).toBeUndefined();
    expect(letraPara('consumidor final', 'consumidor final')).toBeUndefined();
  });
});

describe('el padrón', () => {
  it('una empresa, con lo que sirve para facturarle', async () => {
    expect(
      await consulting({
        datosGenerales: {
          domicilioFiscal: { codPostal: '1000', descripcionProvincia: 'CABA', direccion: 'CALLE 1' },
          estadoClave: 'ACTIVO',
          idPersona: CUIT,
          razonSocial: 'EMPRESA SA',
        },
        datosMonotributo: undefined,
        datosRegimenGeneral: {
          actividad: [{ descripcionActividad: 'VENTAS', idActividad: 1 }],
          impuesto: [{ estadoImpuesto: 'AC', idImpuesto: 30 }],
        },
      }),
    ).toEqual({
      actividades: [{ codigo: 1, descripcion: 'VENTAS' }],
      avisos: [],
      condicionIva: 'responsable inscripto',
      cuit: '20333333334',
      domicilio: { codigoPostal: '1000', direccion: 'CALLE 1', provincia: 'CABA' },
      estado: 'ACTIVO',
      nombre: 'EMPRESA SA',
    });
  });

  it.each([
    ['monotributo', { datosMonotributo: {} }],
    ['monotributo', { datosRegimenGeneral: { impuesto: [{ idImpuesto: 20 }] } }],
    ['exento', { datosRegimenGeneral: { impuesto: [{ estadoImpuesto: 'AC', idImpuesto: 32 }] } }],
    // Dado de baja en IVA: no se sabe qué es.
    [undefined, { datosRegimenGeneral: { impuesto: [{ estadoImpuesto: 'BD', idImpuesto: 30 }] } }],
    [undefined, { datosGenerales: { apellido: 'PEREZ', nombre: 'ANA' } }],
  ])('condición %s', async (condition, raw) => {
    expect((await consulting(raw))?.condicionIva).toBe(condition);
  });

  it('los problemas de la constancia se informan', async () => {
    expect(
      await consulting({ errorConstancia: { apellido: 'PEREZ', error: ['Domicilio sin confirmar'], nombre: 'ANA' } }),
    ).toMatchObject({ avisos: ['Domicilio sin confirmar'], nombre: 'PEREZ ANA' });
  });

  it('no estar en el padrón no es lo mismo que un error', async () => {
    const failing = (error: Error) => registry({ getPersona_v2: async () => Promise.reject(error) }).consultar(CUIT);

    expect(await failing(soapError('No existe persona con ese Id'))).toBeUndefined();
    await expect(failing(soapError('Error interno'))).rejects.toMatchObject({ codigo: 'ERROR_SOAP' });
    await expect(consulting(undefined)).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  });

  it('una respuesta sin la lista tampoco es "no está"', async () => {
    const empty = registry({
      getIdPersonaListByDocumento: async () => Promise.resolve({}),
      getPersonaList_v2: async () => Promise.resolve({}),
    });

    await expect(empty.consultarVarios([CUIT])).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
    await expect(empty.cuitsPorDni('33333333')).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  });

  it('de a 250 por pedido', async () => {
    const sizes: number[] = [];
    const { consultarVarios } = registry({
      getPersonaList_v2: async ({ idPersona }: { idPersona: readonly number[] }) => {
        sizes.push(idPersona.length);

        return Promise.resolve({ personaListReturn: { persona: [] } });
      },
    });
    const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const cuits = Array.from({ length: 300 }, (_, index) => String(2_000_000_000 + index)).flatMap((base) => {
      const digit = (11 - (weights.reduce((sum, weight, at) => sum + weight * Number(base[at]), 0) % 11)) % 11;

      return digit < 10 ? [`${base}${digit}`] : [];
    });

    await consultarVarios(cuits);
    expect(sizes).toEqual([250, cuits.length - 250]);
  });

  it('varios, en el orden pedido y sin repetir', async () => {
    const getPersonaList_v2 = vi.fn(async ({ idPersona }: { idPersona: readonly number[] }) =>
      Promise.resolve({
        personaListReturn: {
          persona: idPersona
            .filter((id) => id !== 30_500_010_912)
            .toReversed()
            .map((id) => ({ datosGenerales: { idPersona: id, razonSocial: 'X' } })),
        },
      }),
    );
    const { consultarVarios } = registry({ getPersonaList_v2 });

    expect(await consultarVarios([CUIT, '30-50001091-2', CUIT])).toEqual([
      { cuit: '20333333334', persona: expect.objectContaining({ cuit: '20333333334' }) as object },
      { cuit: '30500010912' },
      { cuit: '20333333334', persona: expect.objectContaining({ cuit: '20333333334' }) as object },
    ]);
    expect(getPersonaList_v2.mock.calls[0]?.[0].idPersona).toHaveLength(2);
  });

  it('los CUIT de un DNI', async () => {
    const answering = (answer: () => Promise<unknown>) =>
      registry({ getIdPersonaListByDocumento: answer }).cuitsPorDni('33.333.333');

    expect(await answering(async () => Promise.resolve({ idPersonaListReturn: { idPersona: [CUIT] } }))).toEqual([
      '20333333334',
    ]);
    expect(await answering(async () => Promise.reject(soapError('No existe persona con ese documento')))).toEqual([]);
  });

  it('un CUIT o un DNI mal escrito no llega a ARCA', async () => {
    await expect(registry({}).consultar('20333333335')).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    await expect(registry({}).cuitsPorDni('123')).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
  });
});
