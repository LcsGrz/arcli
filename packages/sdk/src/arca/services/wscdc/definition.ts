// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wscdc: ServiceDefinition = {
  fieldNamespace: 'http://servicios1.afip.gob.ar/wscdc/',
  name: 'wscdc',
  operations: {
    ComprobantesModalidadConsultar: {
      action: 'http://servicios1.afip.gob.ar/wscdc/ComprobantesModalidadConsultar',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ComprobantesModalidadConsultar',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'ComprobantesModalidadConsultar',
      },
      kind: 'query',
      output: { element: 'ComprobantesModalidadConsultarResponse', type: 'ComprobantesModalidadConsultarResponse' },
    },
    ComprobantesTipoConsultar: {
      action: 'http://servicios1.afip.gob.ar/wscdc/ComprobantesTipoConsultar',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ComprobantesTipoConsultar',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'ComprobantesTipoConsultar',
      },
      kind: 'query',
      output: { element: 'ComprobantesTipoConsultarResponse', type: 'ComprobantesTipoConsultarResponse' },
    },
    DocumentosTipoConsultar: {
      action: 'http://servicios1.afip.gob.ar/wscdc/DocumentosTipoConsultar',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'DocumentosTipoConsultar',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'DocumentosTipoConsultar',
      },
      kind: 'query',
      output: { element: 'DocumentosTipoConsultarResponse', type: 'DocumentosTipoConsultarResponse' },
    },
    OpcionalesTipoConsultar: {
      action: 'http://servicios1.afip.gob.ar/wscdc/OpcionalesTipoConsultar',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'OpcionalesTipoConsultar',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'OpcionalesTipoConsultar',
      },
      kind: 'query',
      output: { element: 'OpcionalesTipoConsultarResponse', type: 'OpcionalesTipoConsultarResponse' },
    },
    ComprobanteConstatar: {
      action: 'http://servicios1.afip.gob.ar/wscdc/ComprobanteConstatar',
      credential: { container: 'Auth', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ComprobanteConstatar',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'ComprobanteConstatar',
      },
      kind: 'query',
      output: { element: 'ComprobanteConstatarResponse', type: 'ComprobanteConstatarResponse' },
    },
    ComprobanteDummy: {
      action: 'http://servicios1.afip.gob.ar/wscdc/ComprobanteDummy',
      input: {
        element: 'ComprobanteDummy',
        namespace: 'http://servicios1.afip.gob.ar/wscdc/',
        type: 'ComprobanteDummy',
      },
      kind: 'query',
      output: { element: 'ComprobanteDummyResponse', type: 'ComprobanteDummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    ComprobantesModalidadConsultar: [{ name: 'Auth', reference: 'CmpAuthRequest', optional: true }],
    CmpAuthRequest: [
      { name: 'Token', type: 'string', optional: true },
      { name: 'Sign', type: 'string', optional: true },
      { name: 'Cuit', type: 'integer' },
    ],
    ComprobantesModalidadConsultarResponse: [
      { name: 'ComprobantesModalidadConsultarResult', reference: 'FacModTipoResponse', optional: true },
    ],
    FacModTipoResponse: [
      { name: 'ResultGet', reference: 'ArrayOfFacModTipo', optional: true },
      { name: 'Errors', reference: 'ArrayOfErr', optional: true },
      { name: 'Events', reference: 'ArrayOfEvt', optional: true },
    ],
    ArrayOfFacModTipo: [{ name: 'FacModTipo', reference: 'FacModTipo', list: true, nillable: true, optional: true }],
    FacModTipo: [
      { name: 'Cod', type: 'string', optional: true },
      { name: 'Desc', type: 'string', optional: true },
      { name: 'FchDesde', type: 'string', optional: true },
      { name: 'FchHasta', type: 'string', optional: true },
    ],
    ArrayOfErr: [{ name: 'Err', reference: 'Err', list: true, nillable: true, optional: true }],
    Err: [
      { name: 'Code', type: 'integer' },
      { name: 'Msg', type: 'string', optional: true },
    ],
    ArrayOfEvt: [{ name: 'Evt', reference: 'Evt', list: true, nillable: true, optional: true }],
    Evt: [
      { name: 'Code', type: 'integer' },
      { name: 'Msg', type: 'string', optional: true },
    ],
    ComprobantesTipoConsultar: [{ name: 'Auth', reference: 'CmpAuthRequest', optional: true }],
    ComprobantesTipoConsultarResponse: [
      { name: 'ComprobantesTipoConsultarResult', reference: 'CbteTipoResponse', optional: true },
    ],
    CbteTipoResponse: [
      { name: 'ResultGet', reference: 'ArrayOfCbteTipo', optional: true },
      { name: 'Errors', reference: 'ArrayOfErr', optional: true },
      { name: 'Events', reference: 'ArrayOfEvt', optional: true },
    ],
    ArrayOfCbteTipo: [{ name: 'CbteTipo', reference: 'CbteTipo', list: true, nillable: true, optional: true }],
    CbteTipo: [
      { name: 'Id', type: 'integer' },
      { name: 'Desc', type: 'string', optional: true },
    ],
    DocumentosTipoConsultar: [{ name: 'Auth', reference: 'CmpAuthRequest', optional: true }],
    DocumentosTipoConsultarResponse: [
      { name: 'DocumentosTipoConsultarResult', reference: 'DocTipoResponse', optional: true },
    ],
    DocTipoResponse: [
      { name: 'ResultGet', reference: 'ArrayOfDocTipo', optional: true },
      { name: 'Errors', reference: 'ArrayOfErr', optional: true },
      { name: 'Events', reference: 'ArrayOfEvt', optional: true },
    ],
    ArrayOfDocTipo: [{ name: 'DocTipo', reference: 'DocTipo', list: true, nillable: true, optional: true }],
    DocTipo: [
      { name: 'Id', type: 'string', optional: true },
      { name: 'Desc', type: 'string', optional: true },
    ],
    OpcionalesTipoConsultar: [{ name: 'Auth', reference: 'CmpAuthRequest', optional: true }],
    OpcionalesTipoConsultarResponse: [
      { name: 'OpcionalesTipoConsultarResult', reference: 'OpcionalTipoResponse', optional: true },
    ],
    OpcionalTipoResponse: [
      { name: 'ResultGet', reference: 'ArrayOfOpcionalTipo', optional: true },
      { name: 'Errors', reference: 'ArrayOfErr', optional: true },
      { name: 'Events', reference: 'ArrayOfEvt', optional: true },
    ],
    ArrayOfOpcionalTipo: [
      { name: 'OpcionalTipo', reference: 'OpcionalTipo', list: true, nillable: true, optional: true },
    ],
    OpcionalTipo: [
      { name: 'Id', type: 'string', optional: true },
      { name: 'Desc', type: 'string', optional: true },
    ],
    ComprobanteConstatar: [
      { name: 'Auth', reference: 'CmpAuthRequest', optional: true },
      { name: 'CmpReq', reference: 'CmpDatos', optional: true },
    ],
    CmpDatos: [
      { name: 'CbteModo', type: 'string', optional: true },
      { name: 'CuitEmisor', type: 'integer' },
      { name: 'PtoVta', type: 'integer' },
      { name: 'CbteTipo', type: 'integer' },
      { name: 'CbteNro', type: 'integer' },
      { name: 'CbteFch', type: 'string', optional: true },
      { name: 'ImpTotal', type: 'decimal' },
      { name: 'CodAutorizacion', type: 'string', optional: true },
      { name: 'DocTipoReceptor', type: 'string', optional: true },
      { name: 'DocNroReceptor', type: 'string', optional: true },
      { name: 'Opcionales', reference: 'ArrayOfOpcional', optional: true },
    ],
    ArrayOfOpcional: [{ name: 'Opcional', reference: 'Opcional', list: true, nillable: true, optional: true }],
    Opcional: [
      { name: 'Id', type: 'string', optional: true },
      { name: 'Valor', type: 'string', optional: true },
    ],
    ComprobanteConstatarResponse: [{ name: 'ComprobanteConstatarResult', reference: 'CmpResponse', optional: true }],
    CmpResponse: [
      { name: 'CmpResp', reference: 'CmpDatos', optional: true },
      { name: 'Resultado', type: 'string', optional: true },
      { name: 'Observaciones', reference: 'ArrayOfObs', optional: true },
      { name: 'FchProceso', type: 'string', optional: true },
      { name: 'Events', reference: 'ArrayOfEvt', optional: true },
      { name: 'Errors', reference: 'ArrayOfErr', optional: true },
    ],
    ArrayOfObs: [{ name: 'Obs', reference: 'Obs', list: true, nillable: true, optional: true }],
    Obs: [
      { name: 'Code', type: 'integer' },
      { name: 'Msg', type: 'string', optional: true },
    ],
    ComprobanteDummy: [],
    ComprobanteDummyResponse: [{ name: 'ComprobanteDummyResult', reference: 'DummyResponse', optional: true }],
    DummyResponse: [
      { name: 'AppServer', type: 'string', optional: true },
      { name: 'DbServer', type: 'string', optional: true },
      { name: 'AuthServer', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://servicios1.afip.gov.ar/WSCDC/service.asmx',
    testing: 'https://wswhomo.afip.gov.ar/WSCDC/service.asmx',
  },
};
