// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wsagr: ServiceDefinition = {
  fieldNamespace: 'http://servicios1.afip.gob.ar/wsagr/',
  name: 'wsagr',
  operations: {
    Consulta: {
      action: 'http://servicios1.afip.gob.ar/wsagr/Consulta',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'Consulta', namespace: 'http://servicios1.afip.gob.ar/wsagr/', type: 'Consulta' },
      kind: 'query',
      output: { element: 'ConsultaResponse', type: 'ConsultaResponse' },
    },
    ConsultaHistorica: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaHistorica',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultaHistorica',
        namespace: 'http://servicios1.afip.gob.ar/wsagr/',
        type: 'ConsultaHistorica',
      },
      kind: 'query',
      output: { element: 'ConsultaHistoricaResponse', type: 'ConsultaHistoricaResponse' },
    },
    ConsultaRectificada: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaRectificada',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultaRectificada',
        namespace: 'http://servicios1.afip.gob.ar/wsagr/',
        type: 'ConsultaRectificada',
      },
      kind: 'query',
      output: { element: 'ConsultaRectificadaResponse', type: 'ConsultaRectificadaResponse' },
    },
    ConsultaCondRet: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaCondRet',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ConsultaCondRet', namespace: 'http://servicios1.afip.gob.ar/wsagr/', type: 'ConsultaCondRet' },
      kind: 'query',
      output: { element: 'ConsultaCondRetResponse', type: 'ConsultaCondRetResponse' },
    },
    ConsultaCodResp: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaCodResp',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ConsultaCodResp', namespace: 'http://servicios1.afip.gob.ar/wsagr/', type: 'ConsultaCodResp' },
      kind: 'query',
      output: { element: 'ConsultaCodRespResponse', type: 'ConsultaCodRespResponse' },
    },
    ConsultaCantCuit: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaCantCuit',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultaCantCuit',
        namespace: 'http://servicios1.afip.gob.ar/wsagr/',
        type: 'ConsultaCantCuit',
      },
      kind: 'query',
      output: { element: 'ConsultaCantCuitResponse', type: 'ConsultaCantCuitResponse' },
    },
    ConsultaObs: {
      action: 'http://servicios1.afip.gob.ar/wsagr/ConsultaObs',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ConsultaObs', namespace: 'http://servicios1.afip.gob.ar/wsagr/', type: 'ConsultaObs' },
      kind: 'query',
      output: { element: 'ConsultaObsResponse', type: 'ConsultaObsResponse' },
    },
    dummy: {
      action: 'http://servicios1.afip.gob.ar/wsagr/dummy',
      input: { element: 'dummy', namespace: 'http://servicios1.afip.gob.ar/wsagr/', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    Consulta: [
      { name: 'Auth', reference: 'Auth', optional: true },
      { name: 'Periodo', type: 'string', optional: true },
      { name: 'Cuit', type: 'integer', list: true, nillable: true, optional: true },
    ],
    Auth: [
      { name: 'Token', type: 'string', optional: true },
      { name: 'Sign', type: 'string', optional: true },
      { name: 'Cuit', type: 'integer', nillable: true },
    ],
    ConsultaResponse: [{ name: 'Respuesta', reference: 'ResConsulta', optional: true }],
    ResConsulta: [
      { name: 'Det', reference: 'ArrayOfDetalleCuits', optional: true },
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
    ],
    ArrayOfDetalleCuits: [
      { name: 'DetalleCuits', reference: 'DetalleCuits', list: true, nillable: true, optional: true },
    ],
    DetalleCuits: [
      { name: 'Cuit', type: 'integer', nillable: true },
      { name: 'Pdo', type: 'string', optional: true },
      { name: 'Rsp', type: 'string', optional: true },
      { name: 'RTran', type: 'string', optional: true },
      { name: 'FTran', type: 'string', optional: true },
      { name: 'CodObs', type: 'string', optional: true },
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
    ],
    WsErrors: [
      { name: 'Code', type: 'integer' },
      { name: 'Msg', type: 'string', optional: true },
    ],
    WsEvents: [
      { name: 'Code', type: 'integer' },
      { name: 'Msg', type: 'string', optional: true },
    ],
    ConsultaHistorica: [
      { name: 'Auth', reference: 'Auth', optional: true },
      { name: 'Periodo', type: 'string', optional: true },
      { name: 'Cuit', type: 'integer', list: true, nillable: true, optional: true },
    ],
    ConsultaHistoricaResponse: [{ name: 'Respuesta', reference: 'ResConsultaHistorica', optional: true }],
    ResConsultaHistorica: [
      { name: 'Det', reference: 'ArrayOfDetalleCuits', optional: true },
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
    ],
    ConsultaRectificada: [
      { name: 'Auth', reference: 'Auth', optional: true },
      { name: 'Periodo', type: 'string', optional: true },
    ],
    ConsultaRectificadaResponse: [{ name: 'Respuesta', reference: 'ResConsultaRectificada', optional: true }],
    ResConsultaRectificada: [
      { name: 'Det', reference: 'ArrayOfDetalleCuits', optional: true },
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
    ],
    ConsultaCondRet: [
      { name: 'Auth', reference: 'Auth', optional: true },
      { name: 'Periodo', type: 'string', optional: true },
      { name: 'Cuit', type: 'integer', list: true, nillable: true, optional: true },
    ],
    ConsultaCondRetResponse: [{ name: 'Respuesta', reference: 'ResConsultaCondRet', optional: true }],
    ResConsultaCondRet: [
      { name: 'Det', reference: 'ArrayOfDetalleCuits', optional: true },
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
    ],
    ConsultaCodResp: [{ name: 'Auth', reference: 'Auth', optional: true }],
    ConsultaCodRespResponse: [{ name: 'Respuesta', reference: 'ResConsultaCodResp', optional: true }],
    ResConsultaCodResp: [
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
      { name: 'Rsp', reference: 'ArrayOfWsResp', optional: true },
    ],
    ArrayOfWsResp: [{ name: 'WsResp', reference: 'WsResp', list: true, nillable: true, optional: true }],
    WsResp: [
      { name: 'Code', type: 'string', optional: true },
      { name: 'Msg', type: 'string', optional: true },
    ],
    ConsultaCantCuit: [{ name: 'Auth', reference: 'Auth', optional: true }],
    ConsultaCantCuitResponse: [{ name: 'Respuesta', reference: 'ResCantCuit', optional: true }],
    ResCantCuit: [
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Cantidad', type: 'integer' },
    ],
    ConsultaObs: [{ name: 'Auth', reference: 'Auth', optional: true }],
    ConsultaObsResponse: [{ name: 'Respuesta', reference: 'ResConsultaObs', optional: true }],
    ResConsultaObs: [
      { name: 'Err', reference: 'WsErrors', optional: true },
      { name: 'Evt', reference: 'WsEvents', optional: true },
      { name: 'Obs', reference: 'ArrayOfWsObs', optional: true },
    ],
    ArrayOfWsObs: [{ name: 'WsObs', reference: 'WsObs', list: true, nillable: true, optional: true }],
    WsObs: [
      { name: 'Code', type: 'string', optional: true },
      { name: 'Msg', type: 'string', optional: true },
    ],
    dummy: [],
    dummyResponse: [{ name: 'Respuesta', reference: 'DummyResponse', optional: true }],
    DummyResponse: [
      { name: 'AppServer', type: 'string', optional: true },
      { name: 'DbServer', type: 'string', optional: true },
      { name: 'AuthServer', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://servicios1.afip.gov.ar/wsagr/wsagr.asmx',
    testing: 'https://wswhomo.afip.gov.ar/wsagr/wsagr.asmx',
  },
};
