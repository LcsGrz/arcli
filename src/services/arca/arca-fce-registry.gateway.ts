import type { Arca } from '@arcasdk/core';

import { asArray } from '../../lib/arrays/as-array';
import {
  type FceRegistryGateway,
  type FceRegistryState,
  type FceRegistryStateEntry,
  type FceRegistryVoucherId,
  latestFceRegistryState,
} from '../../modules/fce/fce-registry';

import { FCE_NOT_AUTHORIZED } from './arca-fce-obligation.gateway';
import { rethrowIfNotAuthorized } from './not-authorized';

/** wsfecred `consultarHistorialEstadosComprobante`: "No existe el comprobante indicado". */
const VOUCHER_NOT_FOUND = 1105;

export class ArcaFceRegistryGateway implements FceRegistryGateway {
  public constructor(private readonly arca: Arca) {}

  public async getVoucherState(id: FceRegistryVoucherId): Promise<FceRegistryState | undefined> {
    let output: Awaited<ReturnType<Arca['wsfecredService']['consultarHistorialEstadosComprobante']>>;

    try {
      output = await this.arca.wsfecredService.consultarHistorialEstadosComprobante({
        idComprobante: { CUITEmisor: id.cuit, codTipoCmp: id.arcaType, nroCmp: id.number, ptoVta: id.pointOfSale },
      });
    } catch (error) {
      return rethrowIfNotAuthorized(error, FCE_NOT_AUTHORIZED);
    }

    const result = output.consultarHistorialEstadosComprobanteReturn;
    const errors = asArray(result.arrayErrores?.codigoDescripcion);

    if (errors.some((item) => Number(item.codigo) === VOUCHER_NOT_FOUND)) {
      return undefined;
    }

    // Sin codigo propio: quien consulta lo convierte en un aviso, nunca sale como error del comando.
    if (errors.length > 0) {
      throw new Error(
        `ARCA no informó el estado en el Registro de FCE: ${errors.map((item) => `${item.codigo} ${item.descripcion}`).join('; ')}`,
      );
    }

    return latestFceRegistryState(
      asArray<FceRegistryStateEntry>(result.arrayHistorialEstados?.estadoHistorico as FceRegistryStateEntry[]),
    );
  }
}
