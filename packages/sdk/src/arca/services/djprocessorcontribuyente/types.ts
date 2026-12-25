// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface consulta {
  readonly token: string;
  readonly sign: string;
  readonly representadoCuit: string;
  readonly fileName: string;
  readonly formulario: number;
  readonly contribuyenteCuit: number;
  readonly md5: string;
}

export interface consultaPresentacionReturn {
  readonly contribuyenteCuit: number;
  readonly fechaHoraPresentacion?: string;
  readonly fileName: string;
  readonly formulario: number;
  readonly md5: string;
  readonly numeroTransaccion?: number;
}

export interface consultaResponse {
  readonly return?: consultaPresentacionReturn;
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly return?: dummyReturn;
}

export interface dummyReturn {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface presentacionFileB2B {
  readonly presentacionDataHandler: string;
  readonly fileName: string;
}

export interface upload {
  readonly token: string;
  readonly sign: string;
  readonly representadoCuit: string;
  readonly presentacion: presentacionFileB2B;
}

export interface uploadResponse {
  readonly return: number;
}

/** Presentar declaraciones juradas. */
export interface Service_djprocessorcontribuyente {
  readonly upload: Write<Omit<upload, 'representadoCuit' | 'sign' | 'token'>, uploadResponse>;
  readonly dummy: Query<dummy, dummyResponse>;
  readonly consulta: Query<Omit<consulta, 'representadoCuit' | 'sign' | 'token'>, consultaResponse>;
}
