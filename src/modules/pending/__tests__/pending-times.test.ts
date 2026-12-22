import { expect, it } from 'vitest';

import { SOAP_OPERATIONS } from '../../../services/arca/soap-deadline';
import { MAX_SENDING_DELAY_MS, PENDING_BUSY_TIMEOUT_MS, SENDING_EXPIRES_MS, VERIFY_LIMIT_MS } from '../pending-times';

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
