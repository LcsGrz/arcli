import { expect, it } from 'vitest';

import { emailRetryAdvice } from '../email-retry';

const ISSUED = { environment: 'testing', number: 42, pointOfSale: 3, shortcut: 'fc' } as const;
const TO = ['cliente@ficticia.test'];

it('con el PDF guardado o sin él, dice que no se emita de nuevo y con qué comando se manda', () => {
  const advice = emailRetryAdvice(ISSUED, undefined);
  const command = "`arcli email enviar fc 42 --email 'cliente@ficticia.test' --pv 3 --testing`";

  expect(advice({ pdfPath: '/x/fc.pdf', to: TO })).toBe(
    `El comprobante ya está emitido: no lo emitas de nuevo.\nEl PDF quedó guardado: podés mandarlo vos desde tu correo, o con ${command}.`,
  );
  expect(advice({ to: TO })).toBe(
    `El comprobante ya está emitido: no lo emitas de nuevo.\nPara mandarlo después, con su PDF: ${command}.`,
  );
});

it.each([
  ['comilla simple, que cada shell escapa distinto', ISSUED, "Factura d'Ana", TO],
  ['un backtick, que cortaría el comando', ISSUED, 'Va `esto`', TO],
  ['sin número', { ...ISSUED, number: null }, undefined, TO],
  ['nadie a quien mandarle: falló solo la copia propia', ISSUED, undefined, []],
])('%s: el comando va sin los datos', (_name, issued, subject, to) => {
  expect(emailRetryAdvice(issued, subject)({ pdfPath: '/x/fc.pdf', to })).toContain('o con `arcli email enviar`.');
});
