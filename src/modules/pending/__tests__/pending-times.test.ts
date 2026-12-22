import { expect, it } from 'vitest';

import { SOAP_OPERATIONS } from '../../../services/arca/soap-deadline';
import { MAX_SENDING_DELAY_MS, SENDING_EXPIRES_MS } from '../pending-times';

/**
 * La relación que evita facturar dos veces: quien guardó y mandó un comprobante terminó de esperar a ARCA antes de que
 * otro ARCLI lo dé por cortado. El SDK puede pedir el login adentro de la llamada que emite: también cuenta.
 */
it.each(['FECAESolicitar', 'FEXAuthorize'] as const)(
  '%s: guardar, mandar y esperar a ARCA entra antes de dar por cortado el envío',
  (operation) => {
    const waitingForArca = SOAP_OPERATIONS.loginCms.ms + SOAP_OPERATIONS[operation].ms;

    expect(MAX_SENDING_DELAY_MS + waitingForArca).toBeLessThan(SENDING_EXPIRES_MS);
  },
);
