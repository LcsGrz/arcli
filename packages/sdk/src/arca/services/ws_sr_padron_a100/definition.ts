// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const ws_sr_padron_a100: ServiceDefinition = {
  fieldNamespace: '',
  name: 'ws_sr_padron_a100',
  operations: {
    dummy: {
      action: '',
      input: { element: 'dummy', namespace: 'http://a100.soap.ws.server.pucParam.sr/', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
    getParameterCollectionByName: {
      action: '',
      credential: { cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'getParameterCollectionByName',
        namespace: 'http://a100.soap.ws.server.pucParam.sr/',
        type: 'getParameterCollectionByName',
      },
      kind: 'query',
      output: { element: 'getParameterCollectionByNameResponse', type: 'getParameterCollectionByNameResponse' },
    },
  },
  soapVersion: '1.1',
  types: {
    dummy: [],
    dummyResponse: [{ name: 'return', reference: 'dummyReturn', optional: true }],
    dummyReturn: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
    ],
    getParameterCollectionByName: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuitRepresentada', type: 'integer' },
      { name: 'collectionName', type: 'string' },
    ],
    getParameterCollectionByNameResponse: [
      { name: 'parameterCollectionReturn', reference: 'parameterCollectionReturn', optional: true },
    ],
    parameterCollectionReturn: [
      { name: 'metadata', reference: 'metadata', optional: true },
      { name: 'parameterCollection', reference: 'parameterCollection', optional: true },
    ],
    metadata: [
      { name: 'fechaHora', type: 'string', optional: true },
      { name: 'servidor', type: 'string', optional: true },
    ],
    parameterCollection: [
      { name: 'name', type: 'string', optional: true },
      { name: 'parameterList', reference: 'parameter', list: true, nillable: true, optional: true },
    ],
    parameter: [
      { name: 'attributeList', reference: 'parameterAttribute', list: true, nillable: true, optional: true },
      { name: 'description', type: 'string', optional: true },
      { name: 'id', type: 'string', optional: true },
    ],
    parameterAttribute: [
      { name: 'name', type: 'string', optional: true },
      { name: 'value', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://aws.afip.gov.ar/sr-parametros/webservices/parameterServiceA100',
    testing: 'https://awshomo.afip.gov.ar/sr-parametros/webservices/parameterServiceA100',
  },
};
