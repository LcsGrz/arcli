// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wssv: ServiceDefinition = {
  fieldNamespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
  name: 'wssv',
  operations: {
    Reporte: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/Reporte',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: { element: 'Reporte', namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx', type: 'Reporte' },
      kind: 'write',
      output: { element: 'ReporteResponse', type: 'ReporteResponse' },
    },
    ListarAlarmas: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/ListarAlarmas',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListarAlarmas',
        namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
        type: 'ListarAlarmas',
      },
      kind: 'query',
      output: { element: 'ListarAlarmasResponse', type: 'ListarAlarmasResponse' },
    },
    TrasladoBegin: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/TrasladoBegin',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: {
        element: 'TrasladoBegin',
        namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
        type: 'TrasladoBegin',
      },
      kind: 'write',
      output: { element: 'TrasladoBeginResponse', type: 'TrasladoBeginResponse' },
    },
    TrasladoEnd: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/TrasladoEnd',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: {
        element: 'TrasladoEnd',
        namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
        type: 'TrasladoEnd',
      },
      kind: 'write',
      output: { element: 'TrasladoEndResponse', type: 'TrasladoEndResponse' },
    },
    ListarTrasladosActivos: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/ListarTrasladosActivos',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListarTrasladosActivos',
        namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
        type: 'ListarTrasladosActivos',
      },
      kind: 'query',
      output: { element: 'ListarTrasladosActivosResponse', type: 'ListarTrasladosActivosResponse' },
    },
    ListarTraslado: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/ListarTraslado',
      credential: { container: 'AuthObj', cuit: 'CUIT', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListarTraslado',
        namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
        type: 'ListarTraslado',
      },
      kind: 'query',
      output: { element: 'ListarTrasladoResponse', type: 'ListarTrasladoResponse' },
    },
    dummy: {
      action: 'https://wswhomo.afip.gov.ar/wssv/service.asmx/dummy',
      input: { element: 'dummy', namespace: 'https://wswhomo.afip.gov.ar/wssv/service.asmx', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    Reporte: [
      { name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true },
      { name: 'IdTras', type: 'string', optional: true },
      { name: 'IdDES', type: 'string', optional: true },
      { name: 'FHDES', type: 'string' },
      { name: 'Lat', type: 'decimal' },
      { name: 'Lng', type: 'decimal' },
      { name: 'Alarmas', reference: 'ArrayOfString', optional: true },
    ],
    WSSV_AuthObj: [
      { name: 'Token', type: 'string', optional: true },
      { name: 'Sign', type: 'string', optional: true },
      { name: 'CUIT', type: 'integer' },
    ],
    ArrayOfString: [{ name: 'string', type: 'string', list: true, nillable: true, optional: true }],
    ReporteResponse: [{ name: 'ReporteResult', reference: 'WSResponseError', optional: true }],
    WSResponseError: [{ name: 'RError', reference: 'WSError', optional: true }],
    WSError: [
      { name: 'ErrNum', type: 'integer' },
      { name: 'ErrMsg', type: 'string', optional: true },
    ],
    ListarAlarmas: [{ name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true }],
    ListarAlarmasResponse: [{ name: 'ListarAlarmasResult', reference: 'WSResponseAlarmas', optional: true }],
    WSResponseAlarmas: [
      { name: 'Alarmas', reference: 'ArrayOfAlarma', optional: true },
      { name: 'RError', reference: 'WSError', optional: true },
    ],
    ArrayOfAlarma: [{ name: 'Alarma', reference: 'Alarma', list: true, nillable: true, optional: true }],
    Alarma: [
      { name: 'Id', type: 'string', optional: true },
      { name: 'Des', type: 'string', optional: true },
    ],
    TrasladoBegin: [
      { name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true },
      { name: 'IdTras', type: 'string', optional: true },
      { name: 'IdDES', type: 'string', optional: true },
      { name: 'IdRuta', type: 'string', optional: true },
      { name: 'IdCont', type: 'string', optional: true },
      { name: 'IdSalida', type: 'string', optional: true },
    ],
    TrasladoBeginResponse: [{ name: 'TrasladoBeginResult', reference: 'WSResponseError', optional: true }],
    TrasladoEnd: [
      { name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true },
      { name: 'IdTras', type: 'string', optional: true },
    ],
    TrasladoEndResponse: [{ name: 'TrasladoEndResult', reference: 'WSResponseError', optional: true }],
    ListarTrasladosActivos: [{ name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true }],
    ListarTrasladosActivosResponse: [
      { name: 'ListarTrasladosActivosResult', reference: 'WSResponseTraslados', optional: true },
    ],
    WSResponseTraslados: [
      { name: 'Traslados', reference: 'ArrayOfTraslado', optional: true },
      { name: 'RError', reference: 'WSError', optional: true },
    ],
    ArrayOfTraslado: [{ name: 'Traslado', reference: 'Traslado', list: true, nillable: true, optional: true }],
    Traslado: [
      { name: 'IdTras', type: 'string', optional: true },
      { name: 'IdDES', type: 'string', optional: true },
      { name: 'IdRuta', type: 'string', optional: true },
    ],
    ListarTraslado: [
      { name: 'AuthObj', reference: 'WSSV_AuthObj', optional: true },
      { name: 'IdTras', type: 'string', optional: true },
      { name: 'IdDES', type: 'string', optional: true },
    ],
    ListarTrasladoResponse: [{ name: 'ListarTrasladoResult', reference: 'WSResponseDetalleTraslado', optional: true }],
    WSResponseDetalleTraslado: [
      { name: 'Coordenadas', reference: 'ArrayOfCoordenada', optional: true },
      { name: 'RError', reference: 'WSError', optional: true },
    ],
    ArrayOfCoordenada: [{ name: 'Coordenada', reference: 'Coordenada', list: true, nillable: true, optional: true }],
    Coordenada: [
      { name: 'Fecha', type: 'string' },
      { name: 'Lat', type: 'decimal' },
      { name: 'Lng', type: 'decimal' },
    ],
    dummy: [],
    dummyResponse: [{ name: 'dummyResult', reference: 'DummyResponse', optional: true }],
    DummyResponse: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://wsw.arca.gob.ar/wssv/service.asmx',
    testing: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
  },
};
