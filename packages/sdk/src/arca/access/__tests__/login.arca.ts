import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { callSoap } from '../../transport/soap.js';
import type { XmlElement } from '../../transport/xml-reader.js';
import { ArcaAccess } from '../access.js';
import { fileTickets } from '../ticket-store.js';

/**
 * Login real en ARCA testing y una consulta con ese ticket: el último comprobante autorizado de wsfe. No emite nada.
 * Se saltea sin estas variables: `ARCA_CRT` y `ARCA_KEY` (rutas), `ARCA_CUIT`, `ARCA_PV` y `ARCA_TICKETS` (la carpeta
 * donde guardar el ticket, para poder repetirla).
 *
 * Usa un ticket de wsfe: si ARCLI ya tiene uno vigente con el mismo certificado, da `TICKET_EN_USO`; y al revés, ARCLI
 * no puede entrar a wsfe de testing hasta que venza este. Mejor con un certificado aparte.
 */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_TICKETS } = process.env;
const NAMESPACE = 'http://ar.gov.afip.dif.FEV1/';

const names = (element: XmlElement): readonly string[] => [element.name, ...element.children.flatMap(names)];

it.skipIf(!ARCA_CRT || !ARCA_KEY || !ARCA_CUIT || !ARCA_PV || !ARCA_TICKETS)(
  'entra a ARCA testing y consulta wsfe con el ticket',
  async () => {
    const access = new ArcaAccess({
      certificado: readFileSync(ARCA_CRT ?? '', 'utf8'),
      clave: readFileSync(ARCA_KEY ?? '', 'utf8'),
      entorno: 'testing',
      tickets: fileTickets({ carpeta: ARCA_TICKETS ?? '' }),
    });
    const { sign, token } = await access.ticket('wsfe');
    const answer = await callSoap({
      action: `${NAMESPACE}FECompUltimoAutorizado`,
      body: {
        attributes: { xmlns: NAMESPACE },
        children: [
          {
            children: [
              { name: 'Token', text: token },
              { name: 'Sign', text: sign },
              { name: 'Cuit', text: ARCA_CUIT ?? '' },
            ],
            name: 'Auth',
          },
          { name: 'PtoVta', text: ARCA_PV ?? '' },
          { name: 'CbteTipo', text: '11' },
        ],
        name: 'FECompUltimoAutorizado',
      },
      endpoint: { soapVersion: '1.2', url: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx' },
      kind: 'query',
    });

    expect(names(answer)).toContain('CbteNro');
    expect(names(answer)).not.toContain('Errors');
  },
);
