import { describe, expect, it, vi } from 'vitest';

import { simularArca } from '../../../testing/simulated.js';
import { quincenaCaea } from '../caea.js';

/** Lo que contestó ARCA testing el 25/12/2026. */
const GRANTED = {
  ResultGet: {
    CAEA: '86521249797039',
    FchProceso: '20261225090246',
    FchTopeInf: '20270105',
    FchVigDesde: '20261216',
    FchVigHasta: '20261231',
    Orden: 2,
    Periodo: 202_612,
  },
};
const failure = (code: number, message: string) => ({ Errors: { Err: [{ Code: code, Msg: message }] } });
const MISSING = failure(602, 'No existen datos en nuestros registros para los parametros ingresados.');
const CAEA = {
  caea: '86521249797039',
  desde: '2026-12-16',
  hasta: '2026-12-31',
  informarHasta: '2027-01-05',
  orden: 2,
  periodo: '2026-12',
};

describe('quincenaCaea', () => {
  it.each([
    ['2026-12-25', 2, '2026-12-16', '2026-12-31', '2026-12-11', '2027-01-08'],
    ['2027-01-15', 1, '2027-01-01', '2027-01-15', '2026-12-27', '2027-01-23'],
    ['2028-02-16', 2, '2028-02-16', '2028-02-29', '2028-02-11', '2028-03-08'],
    ['2027-04-30', 2, '2027-04-16', '2027-04-30', '2027-04-11', '2027-05-08'],
  ])('%s', (fecha, orden, desde, hasta, pedirDesde, informarHasta) => {
    expect(quincenaCaea(fecha)).toEqual({ desde, hasta, informarHasta, orden, pedirDesde, periodo: fecha.slice(0, 7) });
  });

  it('una fecha que no existe no da una quincena', () => {
    expect(() => quincenaCaea('2026-02-30')).toThrow('AAAA-MM-DD');
  });
});

describe('arca.caea', () => {
  const open = (consulted: readonly object[], requested: object) => {
    const answers = [...consulted];
    const solicitar = vi.fn(() => ({ FECAEASolicitarResult: requested }));
    const { arca } = simularArca({
      respuestas: {
        wsfe: {
          FECAEAConsultar: () => ({ FECAEAConsultarResult: answers.shift() ?? MISSING }),
          FECAEASolicitar: solicitar,
        },
      },
    });

    return { caea: arca.caea, solicitar };
  };

  it('pide el de la quincena si no estaba', async () => {
    const { caea, solicitar } = open([MISSING], GRANTED);

    expect(await caea.pedir('2026-12-25')).toEqual(CAEA);
    expect(solicitar).toHaveBeenCalledWith(expect.objectContaining({ Orden: 2, Periodo: 202_612 }));
  });

  it('si ya estaba pedido, no pide otro', async () => {
    const { caea, solicitar } = open([GRANTED], GRANTED);

    expect(await caea.pedir('2026-12-25')).toEqual(CAEA);
    expect(solicitar).not.toHaveBeenCalled();
  });

  it('si otro programa lo pidió en el medio, trae ese', async () => {
    const { caea } = open([MISSING, GRANTED], failure(15_008, 'Existe un CAEA otorgado'));

    expect(await caea.pedir('2026-12-25')).toEqual(CAEA);
  });

  it('fuera de plazo, dice lo que contestó ARCA', async () => {
    const { caea } = open([MISSING], failure(15_006, 'Del 27/12/2026 hasta 15/01/2027'));

    await expect(caea.pedir('2027-01-01')).rejects.toMatchObject({
      codigo: 'ERROR_ARCA',
      message: expect.stringContaining('27/12/2026'),
    });
  });

  it('el de otra quincena no se toma por bueno', async () => {
    const { caea } = open([GRANTED], GRANTED);

    await expect(caea.consultar('2026-12-01')).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  });

  it('sin pedir no hay nada', async () => {
    expect(await open([MISSING], GRANTED).caea.consultar('2026-12-25')).toBeUndefined();
  });
});
