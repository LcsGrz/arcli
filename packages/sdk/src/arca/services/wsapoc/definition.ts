// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wsapoc: ServiceDefinition = {
  fieldNamespace: 'http://tempuri.org/',
  name: 'wsapoc',
  operations: {
    Dummy: {
      action: 'http://tempuri.org/Service/Dummy',
      input: { element: 'Dummy', namespace: 'http://tempuri.org/', type: 'Dummy' },
      kind: 'query',
      output: { element: 'DummyResponse', type: 'DummyResponse' },
    },
    GetAll: {
      action: 'http://tempuri.org/Service/GetAll',
      credential: { container: 'Credencial', cuit: 'CUITDelegado', sign: 'Sign', token: 'Token' },
      input: { element: 'GetAll', namespace: 'http://tempuri.org/', type: 'GetAll' },
      kind: 'query',
      output: { element: 'GetAllResponse', type: 'GetAllResponse' },
    },
    GetPublicacionAPOC: {
      action: 'http://tempuri.org/Service/GetPublicacionAPOC',
      credential: { container: 'Credencial', cuit: 'CUITDelegado', sign: 'Sign', token: 'Token' },
      input: { element: 'GetPublicacionAPOC', namespace: 'http://tempuri.org/', type: 'GetPublicacionAPOC' },
      kind: 'query',
      output: { element: 'GetPublicacionAPOCResponse', type: 'GetPublicacionAPOCResponse' },
    },
    GetAllByPublicacion: {
      action: 'http://tempuri.org/Service/GetAllByPublicacion',
      credential: { container: 'Credencial', cuit: 'CUITDelegado', sign: 'Sign', token: 'Token' },
      input: { element: 'GetAllByPublicacion', namespace: 'http://tempuri.org/', type: 'GetAllByPublicacion' },
      kind: 'query',
      output: { element: 'GetAllByPublicacionResponse', type: 'GetAllByPublicacionResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    Dummy: [],
    DummyResponse: [{ name: 'DummyResult', reference: 'DummyResponseType', optional: true }],
    DummyResponseType: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
    ],
    GetAll: [{ name: 'Credencial', reference: 'Credencial', optional: true }],
    Credencial: [
      { name: 'Token', type: 'string', optional: true },
      { name: 'Sign', type: 'string', optional: true },
      { name: 'CUITDelegado', type: 'string', optional: true },
    ],
    GetAllResponse: [{ name: 'GetAllResult', reference: 'MessageResponse', optional: true }],
    MessageResponse: [
      { name: 'codigo', type: 'string', optional: true },
      { name: 'descripcion', type: 'string', optional: true },
      { name: 'resultados', reference: 'ArrayOfPublicacionAPOC', nillable: true, optional: true },
    ],
    ArrayOfPublicacionAPOC: [
      { name: 'PublicacionAPOC', reference: 'PublicacionAPOC', list: true, nillable: true, optional: true },
    ],
    PublicacionAPOC: [
      { name: 'Cuit', type: 'integer' },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'FechaCondicion', type: 'string', optional: true },
      { name: 'FechaPublicacion', type: 'string', optional: true },
    ],
    GetPublicacionAPOC: [
      { name: 'Credencial', reference: 'Credencial', optional: true },
      { name: 'cuit', type: 'integer' },
    ],
    GetPublicacionAPOCResponse: [{ name: 'GetPublicacionAPOCResult', reference: 'MessageResponse', optional: true }],
    GetAllByPublicacion: [
      { name: 'Credencial', reference: 'Credencial', optional: true },
      { name: 'desde', type: 'string', optional: true },
      { name: 'hasta', type: 'string', optional: true },
    ],
    GetAllByPublicacionResponse: [{ name: 'GetAllByPublicacionResult', reference: 'MessageResponse', optional: true }],
  },
  url: {
    produccion: 'https://eapoc-ws.afip.gob.ar/service.asmx',
    testing: 'https://eapoc-ws-qaext.afip.gob.ar/service.asmx',
  },
};
