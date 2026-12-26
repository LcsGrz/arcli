// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wsrgiva: ServiceDefinition = {
  fieldNamespace: '',
  name: 'wsrgiva',
  operations: {
    dummy: {
      action: 'http://impl.service.wsrgiva.afip.gov.ar/RegimenPercepcionIVAService/dummy',
      kind: 'query',
      output: { element: 'dummyResponse', type: 'DummyResponseType' },
    },
    consultarConstanciaPorLote_v2: {
      action: 'http://impl.service.wsrgiva.afip.gov.ar/RegimenPercepcionIVAService/consultarConstanciaPorLote_v2',
      credential: { container: 'authRequest', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarConstanciaPorLote_v2Request',
        namespace: 'http://impl.service.wsrgiva.afip.gov.ar/RegimenPercepcionIVAService/',
        type: 'ConsultarConstanciaPorLoteRequestType_v2',
      },
      kind: 'write',
      output: { element: 'consultarConstanciaPorLote_v2Response', type: 'ConsultarConstanciaPorLoteResponseType' },
    },
  },
  soapVersion: '1.1',
  types: {
    DummyResponseType: [{ name: 'return', reference: 'DummyResponse' }],
    DummyResponse: [
      { name: 'appserver', type: 'string' },
      { name: 'authserver', type: 'string' },
      { name: 'dbserver', type: 'string' },
    ],
    ConsultarConstanciaPorLoteRequestType_v2: [
      { name: 'authRequest', reference: 'AuthRequestType' },
      { name: 'datosTransaccionArray', reference: 'DatosTransaccionArrayType' },
    ],
    AuthRequestType: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuitRepresentada', type: 'integer' },
    ],
    DatosTransaccionArrayType: [{ name: 'datosTransaccion', reference: 'DatosTransaccionType', list: true }],
    DatosTransaccionType: [
      { name: 'cuitContribuyente', type: 'integer' },
      { name: 'tipoBienesInvolucrados', type: 'integer' },
    ],
    ConsultarConstanciaPorLoteResponseType: [{ name: 'return', reference: 'ConstanciaArrayType' }],
    ConstanciaArrayType: [{ name: 'constancia', reference: 'ConstanciaType', list: true }],
    ConstanciaType: [
      { name: 'fechaConsulta', type: 'string' },
      { name: 'idContribuyente', type: 'integer' },
      { name: 'descripcionContribuyente', type: 'string', optional: true },
      { name: 'vigencia', type: 'string', optional: true },
      { name: 'codigoLeyenda', type: 'integer', optional: true },
      { name: 'descripcionLeyenda', type: 'string', optional: true },
      { name: 'codigoSeguridad', type: 'string', optional: true },
      { name: 'codigoError', type: 'integer', optional: true },
      { name: 'descripcionError', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://serviciosjava.afip.gob.ar/wsrgiva/services/RegimenPercepcionIVAService',
    testing: 'https://fwshomo.afip.gov.ar/wsrgiva/services/RegimenPercepcionIVAService',
  },
};
