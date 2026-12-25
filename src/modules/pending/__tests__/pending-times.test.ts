import { expect, it } from 'vitest';

import {
  MAX_SENDING_DELAY_MS,
  PENDING_BUSY_TIMEOUT_MS,
  SENDING_EXPIRES_MS,
  VERIFY_LIMIT_MS,
} from '../../../lib/time/times';
import { SOAP_OPERATIONS } from '../../../services/arca/soap-deadline';
import { sendingTimeLeft, waitText } from '../pending-times';
import { asRead, newPending } from '../pending-transitions';

import { emissionPending } from './pending-store.fixtures';

/**
 * La relación que evita facturar dos veces: quien guardó y mandó un comprobante terminó de esperar a ARCA antes de que
 * otro ARCLI lo dé por cortado. El SDK puede pedir el login adentro de la llamada que emite: también cuenta. Y si no
 * contestó claro y eso no se pudo anotar, sigue `enviando` mientras espera la base y consulta el número.
 */
it.each(['FECAESolicitar', 'FEXAuthorize'] as const)(
  '%s: guardar, mandar, esperar a ARCA y consultar el número entra antes de dar por cortado el envío',
  (operation) => {
    const waitingForArca = SOAP_OPERATIONS.loginCms.ms + SOAP_OPERATIONS[operation].ms;

    const verifying = PENDING_BUSY_TIMEOUT_MS + VERIFY_LIMIT_MS;

    expect(MAX_SENDING_DELAY_MS + waitingForArca + verifying).toBeLessThan(SENDING_EXPIRES_MS);
  },
);

it.each([-1, 0, 1])('a los 5 minutos %+d ms, un envío está en viaje solo si todavía se lee `enviando`', (offset) => {
  const sentAt = new Date('2026-11-18T15:00:00.000Z');
  const now = new Date(sentAt.getTime() + SENDING_EXPIRES_MS + offset);
  const { estado } = asRead(newPending(emissionPending(), 'id', sentAt), now);

  expect(sendingTimeLeft(sentAt.toISOString(), now) !== undefined).toBe(estado === 'enviando');
});

it('lo que falta se dice en minutos, para arriba y nunca cero', () => {
  expect([0, 1, 60_000, 60_001, 120_000].map(waitText)).toEqual([
    '1 minuto',
    '1 minuto',
    '1 minuto',
    '2 minutos',
    '2 minutos',
  ]);
});
