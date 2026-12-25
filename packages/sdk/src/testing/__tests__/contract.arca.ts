import { readFileSync } from 'node:fs';
import { describe } from 'vitest';

import { fileTickets } from '../../arca/access/ticket-store.js';
import { crearArca } from '../../helpers/client.js';

import { describeArca } from './contract.js';

/** Lo mismo que cumple la simulada, contra ARCA testing. Emite comprobantes de prueba. Las variables, en `login.arca.ts`. */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_TICKETS } = process.env;

describe.skipIf(!ARCA_CRT || !ARCA_KEY || !ARCA_CUIT || !ARCA_PV || !ARCA_TICKETS)('contra ARCA', () => {
  describeArca(
    'ARCA testing',
    () =>
      crearArca({
        certificado: readFileSync(ARCA_CRT ?? '', 'utf8'),
        clave: readFileSync(ARCA_KEY ?? '', 'utf8'),
        cuit: ARCA_CUIT ?? '',
        entorno: 'testing',
        tickets: fileTickets({ carpeta: ARCA_TICKETS ?? '' }),
      }),
    Number(ARCA_PV),
  );
});
