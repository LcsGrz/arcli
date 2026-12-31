import { expect, it } from 'vitest';

import { emailRetryAdvice } from '../email-retry';

const ISSUED = { environment: 'testing', number: 42, pointOfSale: 3, shortcut: 'fc' } as const;
const TO = ['cliente@ficticia.test'];
const ISSUED_TEXT = 'El comprobante ya está emitido: no lo emitas de nuevo.';

it('con el PDF guardado o sin él, dice que no se emita de nuevo y con qué comando se manda', () => {
  const advice = emailRetryAdvice(ISSUED, undefined);
  const command = 'arcli email enviar fc 42 --pv 3 --testing --email "cliente@ficticia.test"';

  expect(advice({ pdfPath: '/x/fc.pdf', to: TO })).toEqual({
    command,
    text: `${ISSUED_TEXT}\nEl PDF quedó guardado: podés mandarlo vos desde tu correo.`,
  });
  expect(advice({ to: TO })).toEqual({ command, text: ISSUED_TEXT });
});

// `cmd` no saca las comillas simples: adentro de una dirección se mandaría a `x.com'`.
it('las direcciones van entre comillas dobles', () => {
  const to = ['ana+facturas@ficticia.test', 'j_perez-1@ficticia.test'];

  expect(emailRetryAdvice(ISSUED, 'Va {numero}')({ to }).command).toBe(
    `arcli email enviar fc 42 --pv 3 --testing --email "${to.join(',')}" --asunto 'Va {numero}'`,
  );
});

it.each([
  ['comilla simple en el asunto, que cada shell escapa distinto', ISSUED, "Factura d'Ana", TO],
  ['un backtick, que cortaría el comando', ISSUED, 'Va `esto`', TO],
  ['una dirección con otros caracteres', ISSUED, undefined, ['ana!b@ficticia.test']],
  ['una dirección con apóstrofo', ISSUED, undefined, ["o'brien@ficticia.test"]],
  ['sin número', { ...ISSUED, number: null }, undefined, TO],
  ['nadie a quien mandarle: falló solo la copia propia', ISSUED, undefined, []],
])('%s: nombra el comando, sin los datos', (_name, issued, subject, to) => {
  const { command, text } = emailRetryAdvice(issued, subject)({ pdfPath: '/x/fc.pdf', to });

  expect(command).toBeUndefined();
  expect(text).toContain('También se puede con `arcli email enviar`.');
});
