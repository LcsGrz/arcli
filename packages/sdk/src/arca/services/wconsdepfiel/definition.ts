// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wconsdepfiel: ServiceDefinition = {
  fieldNamespace: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel',
  name: 'wconsdepfiel',
  operations: {
    PndListaEndo: {
      action: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel/PndListaEndo',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'PndListaEndo', namespace: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel', type: 'PndListaEndo' },
      kind: 'query',
      output: { element: 'PndListaEndoResponse', type: 'PndListaEndoResponse' },
    },
    ListaEstado: {
      action: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel/ListaEstado',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ListaEstado', namespace: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel', type: 'ListaEstado' },
      kind: 'query',
      output: { element: 'ListaEstadoResponse', type: 'ListaEstadoResponse' },
    },
    Dummy: {
      action: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel/Dummy',
      input: { element: 'Dummy', namespace: 'ar.gov.afip.dia.ServiciosWeb.wConsDepFiel', type: 'Dummy' },
      kind: 'query',
      output: { element: 'DummyResponse', type: 'DummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    PndListaEndo: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argInPndListaEndo', reference: 'InPndListaEndo', optional: true },
    ],
    Autenticacion: [
      { name: 'Token', type: 'string', nillable: true },
      { name: 'Sign', type: 'string', nillable: true },
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'TipoAgente', type: 'string', optional: true },
      { name: 'Rol', type: 'string', optional: true },
    ],
    InPndListaEndo: [
      { name: 'CuitDeclarante', type: 'string', optional: true },
      { name: 'CodigoCarpeta', type: 'string', optional: true },
      { name: 'FechaDesde', type: 'string' },
      { name: 'FechaHasta', type: 'string' },
    ],
    PndListaEndoResponse: [{ name: 'PndListaEndoResult', reference: 'RtaPndListaEndo', optional: true }],
    RtaPndListaEndo: [
      { name: 'Recibo', reference: 'Recibo', optional: true },
      { name: 'Legajos', reference: 'ArrayOfLegajo', optional: true },
    ],
    Recibo: [
      { name: 'CodErr', type: 'integer' },
      { name: 'DescErr', type: 'string', optional: true },
      { name: 'DescAdicErr', type: 'string', optional: true },
    ],
    ArrayOfLegajo: [{ name: 'Legajo', reference: 'Legajo', list: true, nillable: true, optional: true }],
    Legajo: [
      { name: 'CuitDeclarante', type: 'string', optional: true },
      { name: 'DescDeclarante', type: 'string', optional: true },
      { name: 'CuitIE', type: 'string', optional: true },
      { name: 'DescIE', type: 'string', optional: true },
      { name: 'NroLegajo', type: 'string', optional: true },
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Ticket', type: 'string', optional: true },
      { name: 'ImporteLiq', type: 'decimal' },
      { name: 'FechaOfic', type: 'string' },
      { name: 'FechaEndo', type: 'string' },
      { name: 'Sigea', type: 'string', optional: true },
      { name: 'NroReferencia', type: 'string', optional: true },
      { name: 'OptoCambioVia', type: 'string', optional: true },
    ],
    ListaEstado: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argInListaEstado', reference: 'InListaEstado', optional: true },
    ],
    InListaEstado: [
      { name: 'CodigoCarpeta', type: 'string', optional: true },
      { name: 'NroLegajo', type: 'string', optional: true },
      { name: 'Ticket', type: 'string', optional: true },
      { name: 'Sigea', type: 'string', optional: true },
    ],
    ListaEstadoResponse: [{ name: 'ListaEstadoResult', reference: 'RtaListaEstado', optional: true }],
    RtaListaEstado: [
      { name: 'Recibo', reference: 'Recibo', optional: true },
      { name: 'LegajoEstado', reference: 'LegajoEstado', optional: true },
    ],
    LegajoEstado: [
      { name: 'NroLegajo', type: 'string', optional: true },
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Estado', type: 'string', optional: true },
      { name: 'FechaVtoPSAD', type: 'string' },
      { name: 'FechaVtoDIGI', type: 'string' },
      { name: 'CuitIE', type: 'string', optional: true },
      { name: 'DescIE', type: 'string', optional: true },
      { name: 'CuitDesp', type: 'string', optional: true },
      { name: 'DescDesp', type: 'string', optional: true },
      { name: 'Sigea', type: 'string', optional: true },
    ],
    Dummy: [],
    DummyResponse: [{ name: 'DummyResult', reference: 'WsDummyResponse', optional: true }],
    WsDummyResponse: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://servicios3.arca.gob.ar/Dia/Ws/wConsDepFiel/wConsDepFiel.asmx',
    testing: 'https://testdia.afip.gov.ar/Dia/Ws/wConsDepFiel/wConsDepFiel.asmx',
  },
};
