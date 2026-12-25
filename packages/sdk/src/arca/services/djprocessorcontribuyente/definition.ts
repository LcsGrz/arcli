// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const djprocessorcontribuyente: ServiceDefinition = {
  fieldNamespace: '',
  name: 'djprocessorcontribuyente',
  operations: {
    upload: {
      action: '',
      credential: { cuit: 'representadoCuit', sign: 'sign', token: 'token' },
      input: { element: 'upload', namespace: 'http://domain.presentacion.seti.osiris.afip.gov/', type: 'upload' },
      kind: 'write',
      output: { element: 'uploadResponse', type: 'uploadResponse' },
    },
    dummy: {
      action: '',
      input: { element: 'dummy', namespace: 'http://domain.presentacion.seti.osiris.afip.gov/', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
    consulta: {
      action: '',
      credential: { cuit: 'representadoCuit', sign: 'sign', token: 'token' },
      input: { element: 'consulta', namespace: 'http://domain.presentacion.seti.osiris.afip.gov/', type: 'consulta' },
      kind: 'query',
      output: { element: 'consultaResponse', type: 'consultaResponse' },
    },
  },
  soapVersion: '1.1',
  types: {
    upload: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'representadoCuit', type: 'string' },
      { name: 'presentacion', reference: 'presentacionFileB2B' },
    ],
    presentacionFileB2B: [
      { name: 'presentacionDataHandler', type: 'string' },
      { name: 'fileName', type: 'string' },
    ],
    uploadResponse: [{ name: 'return', type: 'integer' }],
    dummy: [],
    dummyResponse: [{ name: 'return', reference: 'dummyReturn', optional: true }],
    dummyReturn: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
    ],
    consulta: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'representadoCuit', type: 'string' },
      { name: 'fileName', type: 'string' },
      { name: 'formulario', type: 'integer' },
      { name: 'contribuyenteCuit', type: 'integer' },
      { name: 'md5', type: 'string' },
    ],
    consultaResponse: [{ name: 'return', reference: 'consultaPresentacionReturn', optional: true }],
    consultaPresentacionReturn: [
      { name: 'contribuyenteCuit', type: 'integer' },
      { name: 'fechaHoraPresentacion', type: 'string', optional: true },
      { name: 'fileName', type: 'string' },
      { name: 'formulario', type: 'integer' },
      { name: 'md5', type: 'string' },
      { name: 'numeroTransaccion', type: 'integer', optional: true },
    ],
  },
  url: {
    produccion: 'https://aws.afip.gov.ar/setiws/webservices/uploadPresentacionService',
    testing: 'https://awshomo.afip.gov.ar/setiws/webservices/uploadPresentacionService',
  },
};
