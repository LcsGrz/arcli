import { readFileSync } from 'node:fs';
import { describe } from 'vitest';

import { fileTickets } from '../../arca/access/ticket-store.js';
import { crearArca } from '../../helpers/client.js';

import { describeArca } from './contract.js';
import { describeExports } from './contract-exports.js';

/** Lo mismo que cumple la simulada, contra ARCA testing. Emite comprobantes de prueba. Las variables, en `login.arca.ts`, y `ARCA_PV_E`, el de exportación. */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_PV_E, ARCA_TICKETS } = process.env;

describe.skipIf(!ARCA_CRT || !ARCA_KEY || !ARCA_CUIT || !ARCA_PV || !ARCA_TICKETS)('contra ARCA', () => {
  const open = () =>
    crearArca({
      certificado: readFileSync(ARCA_CRT ?? '', 'utf8'),
      clave: readFileSync(ARCA_KEY ?? '', 'utf8'),
      cuit: ARCA_CUIT ?? '',
      entorno: 'testing',
      tickets: fileTickets({ carpeta: ARCA_TICKETS ?? '' }),
    });

  describeArca('ARCA testing', open, Number(ARCA_PV));

  if (ARCA_PV_E) describeExports('ARCA testing, exportación', open, Number(ARCA_PV_E));
});
