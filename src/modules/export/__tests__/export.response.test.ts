import { describe, expect, it } from 'vitest';

import { EMITTED_WITH_OBSERVATION_SUGGESTION } from '../../billing/emission-response';
import { createDryRunExportResponse } from '../export.response';

import { emitWithExportAnswer } from './export-answer.fixture';

function authorization(overrides: Record<string, unknown> = {}) {
  return {
    FEXAuthorizeResult: {
      FEXErr: { ErrCode: 0, ErrMsg: '' },
      FEXEvents: { EventCode: 0, EventMsg: '' },
      FEXResultAuth: {
        Cae: '75123456789012',
        Cbte_nro: 12,
        Cbte_tipo: 19,
        Cuit: 20111111112,
        Fch_cbte: '20260601',
        Fch_venc_Cae: '20260611',
        Id: 7,
        Motivos_Obs: '',
        Punto_vta: 3,
        Reproceso: 'N',
        Resultado: 'A',
        ...overrides,
      },
    },
  };
}

describe('mapExportResponse', () => {
  it('arma el resumen aprobado con el CAE y su vencimiento', async () => {
    const summary = await emitWithExportAnswer(authorization());

    expect(summary).toMatchObject({
      cae: '75123456789012',
      caeVencimiento: '20260611',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      resultado: 'A',
      status: 'aprobado',
    });
  });

  it('normaliza el vencimiento cuando ARCA manda la hora', async () => {
    expect((await emitWithExportAnswer(authorization({ Fch_venc_Cae: '2026-06-11 00:00:00' }))).caeVencimiento).toBe(
      '20260611',
    );
  });

  it('no toma como error el `OK` que manda ARCA con codigo 0 en una autorizacion exitosa', async () => {
    // Asi contesta WSFEX cuando autoriza: FEXErr con ErrCode 0 y ErrMsg "OK".
    const summary = await emitWithExportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
        FEXResultAuth: authorization().FEXAuthorizeResult.FEXResultAuth,
      },
    });

    expect(summary.errors).toEqual([]);
    expect(summary.status).toBe('aprobado');
    expect(summary.cae).toBe('75123456789012');
  });

  it('un rechazo queda como rechazado, sin CAE y con sugerencia', async () => {
    const summary = await emitWithExportAnswer(
      authorization({ Cae: '', Motivos_Obs: 'El pais de destino no es valido', Resultado: 'R' }),
    );

    expect(summary.status).toBe('rechazado');
    expect(summary.cae).toBeNull();
    expect(summary.observaciones).toEqual(['El pais de destino no es valido']);
    expect(summary.suggestions.length).toBeGreaterThan(0);
  });

  it('un error de ARCA en FEXErr tambien es un rechazo', async () => {
    // WSFEX devuelve FEXErr sin FEXResultAuth: el tipo del SDK lo exige, la respuesta real no lo trae.
    const summary = await emitWithExportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 1601, ErrMsg: 'El numero de comprobante no es correlativo' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
      },
    });

    expect(summary.status).toBe('rechazado');
    expect(summary.errors).toEqual([{ code: 1601, message: 'El numero de comprobante no es correlativo' }]);
    expect(summary.suggestions.join(' ')).toMatch(/número del comprobante/);
  });

  it.each([
    [
      'El punto de venta no es valido',
      /^ARCA no aceptó el punto de venta: en producción.*Revisá el punto de venta \(`--punto-venta` o `puntoVenta` de la config\)/,
    ],
    [
      'El punto de venta del comprobante asociado no es valido',
      /^ARCA no encuentra autorizado el comprobante asociado.*`--apv`/,
    ],
    ['El numero no es correlativo para el punto de venta', /^El número del comprobante no es el próximo/],
    ['El incoterm no es valido', /`FOB`/],
    ['La moneda no es valida', /--moneda/],
    // TEST-23: las sugerencias de permiso, CUIT del país y cotización no tenían caso.
    ['La cotizacion no es valida', /--cotizacion-moneda/],
    ['Los permisos de embarque no son validos', /--permiso` y `--permiso-existente/],
    ['El CUIT del pais no es valido', /--cuit-pais/],
  ])('"%s": no manda a `parametros`, que es de wsfe (ARQ-22)', async (Motivos_Obs, hint) => {
    const { suggestions } = await emitWithExportAnswer(authorization({ Cae: '', Motivos_Obs, Resultado: 'R' }));

    // Una sola: el punto de venta propio, el del asociado y la secuencia no se pisan.
    expect(suggestions).toEqual([expect.stringMatching(hint)]);
    expect(suggestions.join(' ')).not.toContain('parametros');
  });

  it('sugiere revisar la actividad cuando ARCA la rechaza por no estar vinculada al emisor', async () => {
    const summary = await emitWithExportAnswer({
      FEXAuthorizeResult: {
        FEXErr: {
          ErrCode: 2105,
          ErrMsg: 'La actividad seleccionada 620900 no se encuentra vinculada al emisor o no esta activa',
        },
        FEXEvents: { EventCode: 0, EventMsg: '' },
      },
    });

    expect(summary.status).toBe('rechazado');
    expect(summary.suggestions.join(' ')).toMatch(/vinculada al emisor/);
    expect(summary.suggestions.join(' ')).toMatch(/--actividad/);
  });

  it('un rechazo por la actividad no dice que está emitido (ERR-20)', async () => {
    const { suggestions } = await emitWithExportAnswer(
      authorization({ Cae: '', Motivos_Obs: 'La actividad no es valida', Resultado: 'R' }),
    );

    expect(suggestions).toEqual([expect.stringContaining('--actividad')]);
  });

  it('un comprobante observado conserva el CAE', async () => {
    const summary = await emitWithExportAnswer(authorization({ Motivos_Obs: 'Observacion informativa' }));

    expect(summary.status).toBe('observado');
    expect(summary.cae).toBe('75123456789012');
    expect(summary.observacion).toBe('Observacion informativa');
  });

  it('una E aprobada con observaciones no sugiere volver a emitir (UI-32)', async () => {
    // Resultado A con Motivos_Obs: ARCA dio CAE, volver a emitir duplicaria el comprobante.
    const summary = await emitWithExportAnswer(authorization({ Motivos_Obs: 'Observacion informativa' }));

    expect(summary.status).toBe('observado');
    expect(summary.suggestions).toEqual([]);
  });

  // Una E con CAE no muestra lo que se sugiere para un rechazo; se ven las observaciones.
  it.each([
    'La moneda no es valida',
    'La cotizacion no es valida',
    'El incoterm no es valido',
    'Los permisos de embarque no son validos',
    'El CUIT del pais no es valido',
    'El punto de venta no es valido',
  ])('una E con CAE y el motivo "%s": no sugiere el arreglo de un rechazo', async (Motivos_Obs) => {
    const summary = await emitWithExportAnswer(authorization({ Motivos_Obs }));

    expect(summary).toMatchObject({ cae: '75123456789012', observaciones: [Motivos_Obs], status: 'observado' });
    expect(summary.suggestions).toEqual([EMITTED_WITH_OBSERVATION_SUGGESTION]);
  });

  it('una E con CAE y una observación informativa del manual (15) la explica sin proponer repetirla', async () => {
    const { suggestions } = await emitWithExportAnswer(
      authorization({ Motivos_Obs: '15: El importe excede el limite de su categoria de Monotributo' }),
    );

    expect(suggestions).toEqual([expect.stringMatching(/^ARCA avisa que el importe.*No es un rechazo/)]);
  });

  // El formato de `Motivos_Obs` no está verificado contra ARCA (String(C40) en WSFEX v3.1.0, sin ejemplos): se aceptan
  // varios códigos en un texto, separados o con `Obs`.
  const CATEGORY = /límite de tu categoría de Monotributo/;
  const MAX_CATEGORY = /categoría máxima del Monotributo/;

  // Tests primero: hoy solo se lee el número con que empieza el texto.
  it.fails.each<[string, RegExp[]]>([
    ['14;15', [CATEGORY, MAX_CATEGORY]],
    ['14, 15', [CATEGORY, MAX_CATEGORY]],
    ['14 | 15', [CATEGORY, MAX_CATEGORY]],
    ['Obs 15: importe mayor al tope', [CATEGORY]],
    ['Obs. 14 - excluido', [MAX_CATEGORY]],
  ])('Motivos_Obs "%s": lee cada código', async (Motivos_Obs, expected) => {
    const { suggestions } = await emitWithExportAnswer(authorization({ Motivos_Obs }));

    expect(suggestions).toEqual(expected.map((text) => expect.stringMatching(text)));
  });

  it.each([
    'El importe 15000 supera el tope',
    'Item 3, 15 unidades',
    'Fecha 2026-12-15 fuera de rango',
    'Campo 14 invalido',
  ])('Motivos_Obs "%s": un número que no es un código no cuenta', async (Motivos_Obs) => {
    expect((await emitWithExportAnswer(authorization({ Motivos_Obs }))).suggestions).toEqual([]);
  });

  // Los rechazos de la E por código de WSFEX, aunque el texto no tenga la palabra clave.
  it.each<[number, RegExp]>([
    [1535, /arcli ultimos fe/],
    [1510, /--punto-venta/],
    [1580, /--cuit-pais/],
    [1667, /--cotizacion-moneda/],
    [1640, /--incoterm/],
    [1740, /--permiso/],
    [1668, /exportador/],
    [2048, /arcli consultar/],
    [2105, /--actividad/],
  ])('un rechazo de la E con el código %i dice qué pasó y qué hacer', async (ErrCode, todo) => {
    const { status, suggestions } = await emitWithExportAnswer({
      FEXAuthorizeResult: { FEXErr: { ErrCode, ErrMsg: 'Mensaje con otra redaccion' } },
    });

    expect(status).toBe('rechazado');
    expect(suggestions.join(' ')).toMatch(todo);
    expect(suggestions).not.toContain('Revisá observaciones y errores de ARCA antes de volver a emitir.');
  });

  it('una E rechazada sin otra sugerencia sigue sugiriendo revisar antes de volver a emitir (UI-32)', async () => {
    const generic = 'Revisá observaciones y errores de ARCA antes de volver a emitir.';
    const byResultado = await emitWithExportAnswer(
      authorization({ Cae: '', Motivos_Obs: 'Dato invalido', Resultado: 'R' }),
    );
    const byFexErr = await emitWithExportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 1601, ErrMsg: 'Dato invalido' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
      },
    });

    expect(byResultado.suggestions).toEqual([generic]);
    expect(byFexErr.suggestions).toEqual([generic]);
  });

  it('sin Resultado, CAE ni FEXErr no se sabe si se emitio (ERR-20)', async () => {
    await expect(emitWithExportAnswer(authorization({ Resultado: '', Cae: '' }))).rejects.toThrow(
      'ARCA contestó sin CAE, sin resultado y sin errores',
    );
  });

  it('con CAE y sin Resultado no sugiere volver a emitir (UI-32)', async () => {
    expect((await emitWithExportAnswer(authorization({ Resultado: '' }))).suggestions).toEqual([]);
  });

  it('el estado sale de Resultado y las observaciones (TEST-16)', async () => {
    expect((await emitWithExportAnswer(authorization())).status).toBe('aprobado');
    expect((await emitWithExportAnswer(authorization({ Motivos_Obs: 'Obs' }))).status).toBe('observado');
    expect((await emitWithExportAnswer(authorization({ Motivos_Obs: '   ' }))).status).toBe('aprobado');
    expect((await emitWithExportAnswer(authorization({ Cae: '', Resultado: 'R' }))).status).toBe('rechazado');
    expect((await emitWithExportAnswer(authorization({ Cae: '', Motivos_Obs: 'Obs', Resultado: 'R' }))).status).toBe(
      'rechazado',
    );
    // Sin Resultado no hay aprobacion que mostrar: no puede salir `aprobado` en el --json.
    expect((await emitWithExportAnswer(authorization({ Resultado: '' }))).status).toBe('observado');
  });

  it('la vista previa no tiene CAE ni respuesta cruda', () => {
    expect(createDryRunExportResponse()).toMatchObject({ cae: null, raw: null, status: 'previsualizacion' });
  });
});
