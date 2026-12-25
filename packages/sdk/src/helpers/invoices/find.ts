import type { ArcaServices } from '../../arca/services/index.js';
import type { QueryOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';

import { assertNoErrors, toMotivos } from './issue.js';
import type { IdentidadComprobante } from './types.js';

const NOT_FOUND = 602;

type Wsfe = Pick<ArcaServices['wsfe'], 'FECompConsultar'>;
export type FoundInvoice = NonNullable<
  NonNullable<Awaited<ReturnType<Wsfe['FECompConsultar']>>['FECompConsultarResult']>['ResultGet']
>;

/** `undefined` si ARCA no lo tiene. */
export async function findInvoice(
  wsfe: Wsfe,
  { numero, puntoVenta, tipo }: IdentidadComprobante,
  options: QueryOptions = {},
): Promise<FoundInvoice | undefined> {
  const { FECompConsultarResult: answer } = await wsfe.FECompConsultar(
    { FeCompConsReq: { CbteNro: numero, CbteTipo: tipo, PtoVta: puntoVenta } },
    options,
  );
  const errors = toMotivos(answer?.Errors?.Err);

  if (errors.some(({ codigo }) => codigo === NOT_FOUND)) return undefined;

  assertNoErrors(errors);

  // Sin el 602, que falte no quiere decir que no exista.
  if (!answer?.ResultGet) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó sin el comprobante ni un error.', { enviado: true });
  }

  return answer.ResultGet;
}
