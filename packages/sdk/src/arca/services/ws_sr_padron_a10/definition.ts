// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const ws_sr_padron_a10: ServiceDefinition = {
  fieldNamespace: '',
  name: 'ws_sr_padron_a10',
  operations: {
    getPersona: {
      action: '',
      credential: { cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: { element: 'getPersona', namespace: 'http://a10.soap.ws.server.puc.sr/', type: 'getPersona' },
      kind: 'query',
      output: { element: 'getPersonaResponse', type: 'getPersonaResponse' },
    },
    dummy: {
      action: '',
      input: { element: 'dummy', namespace: 'http://a10.soap.ws.server.puc.sr/', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
  },
  soapVersion: '1.1',
  types: {
    getPersona: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuitRepresentada', type: 'integer' },
      { name: 'idPersona', type: 'integer' },
    ],
    getPersonaResponse: [{ name: 'personaReturn', reference: 'personaReturn', optional: true }],
    personaReturn: [
      { name: 'metadata', reference: 'metadata', optional: true },
      { name: 'persona', reference: 'persona', optional: true },
    ],
    metadata: [
      { name: 'fechaHora', type: 'string', optional: true },
      { name: 'servidor', type: 'string', optional: true },
    ],
    persona: [
      { name: 'apellido', type: 'string', optional: true },
      { name: 'claveInactivaAsociada', type: 'integer', list: true, nillable: true, optional: true },
      { name: 'dependencia', reference: 'dependencia', optional: true },
      { name: 'descripcionActividadPrincipal', type: 'string', optional: true },
      { name: 'domicilio', reference: 'domicilio', list: true, nillable: true, optional: true },
      { name: 'estadoClave', type: 'string', optional: true },
      { name: 'idActividadPrincipal', type: 'integer', optional: true },
      { name: 'idPersona', type: 'integer', optional: true },
      { name: 'nombre', type: 'string', optional: true },
      { name: 'numeroDocumento', type: 'string', optional: true },
      { name: 'razonSocial', type: 'string', optional: true },
      { name: 'tipoClave', type: 'string', optional: true },
      { name: 'tipoDocumento', type: 'string', optional: true },
      { name: 'tipoPersona', type: 'string', optional: true },
    ],
    dependencia: [
      { name: 'descripcionDependencia', type: 'string', optional: true },
      { name: 'idDependencia', type: 'integer', optional: true },
    ],
    domicilio: [
      { name: 'codPostal', type: 'string', optional: true },
      { name: 'datoAdicional', type: 'string', optional: true },
      { name: 'descripcionProvincia', type: 'string', optional: true },
      { name: 'direccion', type: 'string', optional: true },
      { name: 'idProvincia', type: 'integer', optional: true },
      { name: 'localidad', type: 'string', optional: true },
      { name: 'tipoDatoAdicional', type: 'string', optional: true },
      { name: 'tipoDomicilio', type: 'string', optional: true },
    ],
    dummy: [],
    dummyResponse: [{ name: 'return', reference: 'dummyReturn', optional: true }],
    dummyReturn: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA10',
    testing: 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA10',
  },
};
