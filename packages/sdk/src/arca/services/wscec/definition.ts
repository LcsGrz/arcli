// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wscec: ServiceDefinition = {
  fieldNamespace: '',
  name: 'wscec',
  operations: {
    dummy: {
      action: 'http://ar.gov.afip.wscec/CECService/dummy',
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponseType' },
    },
    obtenerConsultas: {
      action: 'http://ar.gov.afip.wscec/CECService/obtenerConsultas',
      credential: { container: 'autenticacion', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'obtenerConsultasRequest',
        namespace: 'http://ar.gov.afip.wscec/CECService/',
        type: 'ObtenerConsultasRequestType',
      },
      kind: 'query',
      output: { element: 'obtenerConsultasResponse', type: 'ObtenerConsultasResponseType' },
    },
    consultarComprobantesExpoInscripcion: {
      action: 'http://ar.gov.afip.wscec/CECService/consultarComprobantesExpoInscripcion',
      credential: { container: 'autenticacion', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarComprobantesExpoInscripcionRequest',
        namespace: 'http://ar.gov.afip.wscec/CECService/',
        type: 'ConsultarComprobantesExpoInscripcionRequestType',
      },
      kind: 'query',
      output: {
        element: 'consultarComprobantesExpoInscripcionResponse',
        type: 'ConsultarComprobantesExpoResponseType',
      },
    },
    consultarComprobantesExpoPeriodo: {
      action: 'http://ar.gov.afip.wscec/CECService/consultarComprobantesExpoPeriodo',
      credential: { container: 'autenticacion', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarComprobantesExpoPeriodoRequest',
        namespace: 'http://ar.gov.afip.wscec/CECService/',
        type: 'ConsultarComprobantesExpoPeriodoRequestType',
      },
      kind: 'query',
      output: { element: 'consultarComprobantesExpoPeriodoResponse', type: 'ConsultarComprobantesExpoResponseType' },
    },
    consultarComprobantesExpoCodigoConsulta: {
      action: 'http://ar.gov.afip.wscec/CECService/consultarComprobantesExpoCodigoConsulta',
      credential: { container: 'autenticacion', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarComprobantesExpoCodigoConsultaRequest',
        namespace: 'http://ar.gov.afip.wscec/CECService/',
        type: 'ConsultarComprobantesExpoCodigoConsultaRequestType',
      },
      kind: 'query',
      output: {
        element: 'consultarComprobantesExpoCodigoConsultaResponse',
        type: 'ConsultarComprobantesExpoResponseType',
      },
    },
  },
  soapVersion: '1.1',
  types: {
    dummyResponseType: [{ name: 'return', reference: 'returnDummyResponseType' }],
    returnDummyResponseType: [
      { name: 'appserver', type: 'string' },
      { name: 'authserver', type: 'string' },
      { name: 'dbserver', type: 'string' },
    ],
    ObtenerConsultasRequestType: [
      { name: 'autenticacion', reference: 'AuthType' },
      { name: 'filtro', reference: 'FiltroType' },
      { name: 'pagina', type: 'integer' },
    ],
    AuthType: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuitRepresentada', type: 'integer' },
    ],
    FiltroType: [
      { name: 'cuit', type: 'integer', optional: true },
      { name: 'fechaDesde', type: 'string', optional: true },
      { name: 'fechaHasta', type: 'string', optional: true },
    ],
    ObtenerConsultasResponseType: [{ name: 'obtenerConsultasReturn', reference: 'ObtenerConsultasReturnType' }],
    ObtenerConsultasReturnType: [
      { name: 'consultas', reference: 'ArrayConsultasRealizadasType', optional: true },
      { name: 'pagina', type: 'integer', optional: true },
      { name: 'hayMas', type: 'string', optional: true },
      { name: 'errores', reference: 'ArrayErroresType', optional: true },
      { name: 'erroresFormato', reference: 'ArrayErroresFormatoType', optional: true },
    ],
    ArrayConsultasRealizadasType: [{ name: 'consulta', reference: 'DatosConsultaType', list: true }],
    DatosConsultaType: [
      { name: 'codigoConsulta', type: 'integer' },
      { name: 'fechaConsulta', type: 'string' },
      { name: 'cuit', type: 'integer' },
      { name: 'estado', type: 'string' },
      { name: 'periodoDesde', type: 'integer' },
      { name: 'periodoHasta', type: 'integer' },
    ],
    ArrayErroresType: [{ name: 'error', reference: 'CodigoDescripcionType', list: true }],
    CodigoDescripcionType: [
      { name: 'codigo', type: 'integer' },
      { name: 'descripcion', type: 'string' },
    ],
    ArrayErroresFormatoType: [{ name: 'errorFormato', reference: 'CodigoDescripcionStringType', list: true }],
    CodigoDescripcionStringType: [
      { name: 'codigo', type: 'string' },
      { name: 'descripcion', type: 'string' },
    ],
    ConsultarComprobantesExpoInscripcionRequestType: [
      { name: 'autenticacion', reference: 'AuthType' },
      { name: 'cuit', type: 'integer' },
      { name: 'pagina', type: 'integer' },
    ],
    ConsultarComprobantesExpoResponseType: [
      { name: 'consultarComprobantesExpoReturn', reference: 'ConsultarComprobantesExpoReturnType' },
    ],
    ConsultarComprobantesExpoReturnType: [
      { name: 'datosConsulta', reference: 'DatosConsultaType', optional: true },
      { name: 'comprobantesExportacion', reference: 'ArrayComprobantesExportacionType', optional: true },
      { name: 'pagina', type: 'integer', optional: true },
      { name: 'hayMas', type: 'string' },
      { name: 'errores', reference: 'ArrayErroresType', optional: true },
      { name: 'erroresFormato', reference: 'ArrayErroresFormatoType', optional: true },
    ],
    ArrayComprobantesExportacionType: [
      { name: 'comprobanteExportacion', reference: 'ComprobanteExportacionType', list: true },
    ],
    ComprobanteExportacionType: [
      { name: 'puntoVenta', type: 'integer' },
      { name: 'tipoComprobante', type: 'integer' },
      { name: 'numero', type: 'integer' },
      { name: 'tipoExportacion', type: 'integer' },
      { name: 'destino', type: 'integer', optional: true },
      { name: 'fecha', type: 'string' },
      { name: 'cliente', type: 'string' },
      { name: 'cuitPais', type: 'integer', optional: true },
      { name: 'claveTributariaDestino', type: 'string', optional: true },
      { name: 'moneda', type: 'string' },
      { name: 'cotizacionMoneda', type: 'decimal' },
      { name: 'importeTotal', type: 'decimal' },
      { name: 'comprobantesAsociados', reference: 'ArrayComprobanteAsociadoType', optional: true },
      { name: 'cae', type: 'integer', optional: true },
      { name: 'fechaVencimiento', type: 'string', optional: true },
      { name: 'items', reference: 'ArrayItemType' },
    ],
    ArrayComprobanteAsociadoType: [{ name: 'comprobanteAsociado', reference: 'ComprobanteAsociadoType', list: true }],
    ComprobanteAsociadoType: [
      { name: 'tipoCbte', type: 'integer' },
      { name: 'puntoVenta', type: 'integer' },
      { name: 'numero', type: 'integer' },
      { name: 'cuitEmisor', type: 'integer' },
    ],
    ArrayItemType: [{ name: 'itemComprobanteExportacion', reference: 'ItemComprobanteExportacionType', list: true }],
    ItemComprobanteExportacionType: [
      { name: 'descripcionProducto', type: 'string' },
      { name: 'totalItem', type: 'decimal' },
    ],
    ConsultarComprobantesExpoPeriodoRequestType: [
      { name: 'autenticacion', reference: 'AuthType' },
      { name: 'cuit', type: 'integer' },
      { name: 'periodo', type: 'integer' },
      { name: 'pagina', type: 'integer' },
    ],
    ConsultarComprobantesExpoCodigoConsultaRequestType: [
      { name: 'autenticacion', reference: 'AuthType' },
      { name: 'codigoConsulta ', type: 'integer' },
      { name: 'pagina', type: 'integer' },
    ],
  },
  url: {
    produccion: 'https://serviciosjava.afip.gob.ar/wscec/CECService',
    testing: 'https://fwshomo.afip.gov.ar/wscec/CECService',
  },
};
