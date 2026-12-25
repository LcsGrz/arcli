// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Write } from '../operation.js';

export interface loginCms {
  readonly in0: string;
}

export interface loginCmsResponse {
  readonly loginCmsReturn: string;
}

/** Login. Para entrar, `ArcaAccess`. */
export interface Service_wsaa {
  readonly loginCms: Write<loginCms, loginCmsResponse>;
}
