// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wsicdb: ServiceDefinition = {
  fieldNamespace: '',
  name: 'wsicdb',
  operations: {
    dummy: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/dummy',
      kind: 'query',
      output: { element: 'DummyResp', type: 'DummyResponse' },
    },
    consultarNovedadesPorFecha: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarNovedadesPorFecha',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarNovedadesPorFechaReq',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarNovedadesPorFechaRequest',
      },
      kind: 'query',
      output: { element: 'ConsultarNovedadesPorFechaResp', type: 'ConsultarNovedadesPorFechaResponse' },
    },
    consultarEstadoCuentaPorFecha: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarEstadoCuentaPorFecha',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarEstadoCuentaPorFechaReq',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarEstadoCuentaPorFechaRequest',
      },
      kind: 'query',
      output: { element: 'ConsultarEstadoCuentaPorFechaResp', type: 'ConsultarEstadoCuentaPorFechaResponse' },
    },
    consultarBeneficios: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarBeneficios',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarBeneficiosReq',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarBeneficiosRequest',
      },
      kind: 'query',
      output: { element: 'ConsultarBeneficiosResp', type: 'ConsultarBeneficiosResponse' },
    },
    consultarEstados: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarEstados',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarEstadosReq',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarEstadosRequest',
      },
      kind: 'query',
      output: { element: 'ConsultarEstadosResp', type: 'ConsultarEstadosResponse' },
    },
    consultarEnteExentoLey25413: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarEnteExentoLey25413',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarEnteExentoLey25413Req',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarEnteExentoLey25413Request',
      },
      kind: 'query',
      output: { element: 'ConsultarEnteExentoLey25413Resp', type: 'ConsultarEnteExentoLey25413Response' },
    },
    consultarInscriptosRegistro: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarInscriptosRegistro',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarInscriptosRegistroReq',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarInscriptosRegistroRequest',
      },
      kind: 'query',
      output: { element: 'ConsultarInscriptosRegistroResp', type: 'ConsultarInscriptosRegistroResponse' },
    },
    consultarEntesExentosLey25413: {
      action: 'http://serviciosjava.afip.gob.ar/wsicdb/consultarEntesExentosLey25413',
      credential: { container: 'auth', cuit: 'cuit', sign: 'sign', token: 'token' },
      input: {
        element: 'ConsultarEntesExentosLey25413Req',
        namespace: 'http://serviciosjava.afip.gob.ar/wsicdb/',
        type: 'ConsultarEntesExentosLey25413Request',
      },
      kind: 'query',
      output: { element: 'ConsultarEntesExentosLey25413Resp', type: 'ConsultarEntesExentosLey25413Response' },
    },
  },
  soapVersion: '1.1',
  types: {
    DummyResponse: [{ name: 'respuesta', reference: 'DummyRespuesta' }],
    DummyRespuesta: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
    ],
    ConsultarNovedadesPorFechaRequest: [
      { name: 'auth', reference: 'Auth' },
      { name: 'solicitud', reference: 'ConsultarNovedadesPorFechaSolicitud' },
    ],
    Auth: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuit', type: 'integer' },
    ],
    ConsultarNovedadesPorFechaSolicitud: [{ name: 'fecha', type: 'string' }],
    ConsultarNovedadesPorFechaResponse: [{ name: 'respuesta', reference: 'ConsultarNovedadesPorFechaRespuesta' }],
    ConsultarNovedadesPorFechaRespuesta: [
      { name: 'registro', reference: 'ConsultaSolicitudRespuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    ConsultaSolicitudRespuesta: [
      { name: 'cuit', type: 'integer', optional: true },
      { name: 'cbu', type: 'string', optional: true },
      { name: 'codigoBeneficio', type: 'string', optional: true },
      { name: 'codigoEstado', type: 'string', optional: true },
      { name: 'fechaVigencia', type: 'string', optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    Errores: [{ name: 'error', reference: 'CodigoDescripcion', list: true, optional: true }],
    CodigoDescripcion: [
      { name: 'codigo', type: 'string' },
      { name: 'descripcion', type: 'string' },
    ],
    ConsultarEstadoCuentaPorFechaRequest: [
      { name: 'auth', reference: 'Auth' },
      { name: 'solicitud', reference: 'ConsultarEstadoCuentaPorFechaSolicitud' },
    ],
    ConsultarEstadoCuentaPorFechaSolicitud: [
      { name: 'cuitCliente', type: 'integer' },
      { name: 'cbu', type: 'string' },
      { name: 'fecha', type: 'string' },
    ],
    ConsultarEstadoCuentaPorFechaResponse: [{ name: 'respuesta', reference: 'ConsultarEstadoCuentaPorFechaRespuesta' }],
    ConsultarEstadoCuentaPorFechaRespuesta: [
      { name: 'registro', reference: 'ConsultaSolicitudRespuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    ConsultarBeneficiosRequest: [{ name: 'auth', reference: 'Auth' }],
    ConsultarBeneficiosResponse: [{ name: 'respuesta', reference: 'ConsultarBeneficiosRespuesta' }],
    ConsultarBeneficiosRespuesta: [
      { name: 'beneficio', reference: 'BeneficioRespuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    BeneficioRespuesta: [
      { name: 'codigoDescripcion', reference: 'CodigoDescripcion', optional: true },
      { name: 'norma', type: 'string', optional: true },
      { name: 'articulo', type: 'string', optional: true },
      { name: 'inciso', type: 'string', optional: true },
    ],
    ConsultarEstadosRequest: [{ name: 'auth', reference: 'Auth' }],
    ConsultarEstadosResponse: [{ name: 'respuesta', reference: 'ConsultarEstadosRespuesta' }],
    ConsultarEstadosRespuesta: [
      { name: 'estado', reference: 'EstadoRespuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    EstadoRespuesta: [{ name: 'codigoDescripcion', reference: 'CodigoDescripcion', optional: true }],
    ConsultarEnteExentoLey25413Request: [
      { name: 'auth', reference: 'Auth' },
      { name: 'solicitud', reference: 'ConsultarEnteExentoLey25413Solicitud' },
    ],
    ConsultarEnteExentoLey25413Solicitud: [{ name: 'cuitCliente', type: 'integer' }],
    ConsultarEnteExentoLey25413Response: [{ name: 'respuesta', reference: 'ConsultarEnteExentoLey25413Respuesta' }],
    ConsultarEnteExentoLey25413Respuesta: [
      { name: 'ente', reference: 'EnteExentoLey25413Respuesta', optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    EnteExentoLey25413Respuesta: [
      { name: 'cuit', type: 'integer', optional: true },
      { name: 'razonSocial', type: 'string', optional: true },
    ],
    ConsultarInscriptosRegistroRequest: [{ name: 'auth', reference: 'Auth' }],
    ConsultarInscriptosRegistroResponse: [{ name: 'respuesta', reference: 'ConsultarInscriptosRegistroRespuesta' }],
    ConsultarInscriptosRegistroRespuesta: [
      { name: 'registro', reference: 'InscriptoRegistroRespuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
    InscriptoRegistroRespuesta: [
      { name: 'cuit', type: 'integer', optional: true },
      { name: 'cbu', type: 'string', optional: true },
      { name: 'codBeneficio', type: 'string', optional: true },
      { name: 'fechaVigencia', type: 'string', optional: true },
    ],
    ConsultarEntesExentosLey25413Request: [{ name: 'auth', reference: 'Auth' }],
    ConsultarEntesExentosLey25413Response: [{ name: 'respuesta', reference: 'ConsultarEntesExentosLey25413Respuesta' }],
    ConsultarEntesExentosLey25413Respuesta: [
      { name: 'ente', reference: 'EnteExentoLey25413Respuesta', list: true, optional: true },
      { name: 'errores', reference: 'Errores', optional: true },
    ],
  },
  url: {
    produccion: 'https://serviciosjava.afip.gob.ar/wsicdb/IcdbService',
    testing: 'https://fwshomo.afip.gov.ar/wsicdb/IcdbService',
  },
};
