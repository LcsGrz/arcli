// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wsaa: ServiceDefinition = {
  fieldNamespace: 'http://wsaa.view.sua.dvadac.desein.afip.gov',
  name: 'wsaa',
  operations: {
    loginCms: {
      action: '',
      input: { element: 'loginCms', namespace: 'http://wsaa.view.sua.dvadac.desein.afip.gov', type: 'loginCms' },
      kind: 'write',
      output: { element: 'loginCmsResponse', type: 'loginCmsResponse' },
    },
  },
  soapVersion: '1.1',
  types: {
    loginCms: [{ name: 'in0', type: 'string' }],
    loginCmsResponse: [{ name: 'loginCmsReturn', type: 'string' }],
  },
  url: {
    produccion: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    testing: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
  },
};
