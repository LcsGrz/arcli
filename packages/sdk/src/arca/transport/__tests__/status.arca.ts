import { describe, expect, it } from 'vitest';

import { callSoap } from '../soap.js';
import type { XmlElement } from '../xml-reader.js';

/** Contra ARCA testing, sin certificado: `bun run test:arca packages/sdk`. Los dos servidores (.NET y Java) y las dos versiones de SOAP. */
const NET = 'https://wswhomo.afip.gov.ar';

const texts = (element: XmlElement): readonly string[] =>
  element.children.length === 0 ? [element.text] : element.children.flatMap(texts);

describe('estado de los servicios de testing', () => {
  it.concurrent.each([
    ['wsfe', '1.1', `${NET}/wsfev1/service.asmx`, 'http://ar.gov.afip.dif.FEV1/', 'FEDummy'],
    ['wsfe', '1.2', `${NET}/wsfev1/service.asmx`, 'http://ar.gov.afip.dif.FEV1/', 'FEDummy'],
    ['wsfex', '1.2', `${NET}/wsfexv1/service.asmx`, 'http://ar.gov.afip.dif.fexv1/', 'FEXDummy'],
    ['wscdc', '1.2', `${NET}/WSCDC/service.asmx`, 'http://servicios1.afip.gob.ar/wscdc/', 'ComprobanteDummy'],
    [
      'wsfecred',
      '1.1',
      'https://fwshomo.afip.gov.ar/wsfecred/FECredService',
      'http://ar.gob.afip.wsfecred/FECredService/',
      undefined,
    ],
    [
      'constancia',
      '1.1',
      'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5',
      'http://a5.soap.ws.server.puc.sr/',
      'dummy',
    ],
    [
      'padrón A13',
      '1.1',
      'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA13',
      'http://a13.soap.ws.server.puc.sr/',
      'dummy',
    ],
  ] as const)('%s, SOAP %s', async (_name, soapVersion, url, namespace, operation) => {
    const answer = await callSoap({
      action: url.includes('sr-padron') ? '' : `${namespace}${operation ?? 'dummy'}`,
      ...(operation && { body: { attributes: { 'xmlns:ar': namespace }, name: `ar:${operation}` } }),
      endpoint: { soapVersion, url },
      kind: 'query',
    });

    expect(texts(answer)).toEqual(['OK', 'OK', 'OK']);
  });
});
