import type { Taxpayer } from '../../modules/padron/padron';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';

import { waitForArca } from './arca-wait';
import type { InteractiveSession } from './session';

/**
 * El padrón de un CUIT con el spinner "Consultando el padrón..." (al agregar un cliente y al completar el receptor). La
 * sesión se pide recién adentro de la espera, como antes. Consultas lo pide como consulta (`query`) y va aparte.
 */
export function waitForPadron(session: () => Pick<InteractiveSession, 'arca'>, cuit: number): Promise<null | Taxpayer> {
  return waitForArca('Consultando el padrón...', () => new ArcaPadronGateway(session().arca).getTaxpayer(cuit));
}
