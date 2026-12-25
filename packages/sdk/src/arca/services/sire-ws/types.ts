// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface anular {
  readonly token: string;
  readonly sign: string;
  readonly cuitAgente: number;
  readonly certificadoAnulacion: certificadoAnulacion;
}

export interface anularResponse {
  readonly certificadoNro: string;
  readonly codigoSeguridad: string;
}

export interface certificado {
  readonly version: number;
  readonly codigoTrazabilidad?: string;
  readonly impuesto: number;
  readonly regimen: number;
  readonly fechaRetencion: string;
  readonly condicion?: number;
  readonly imposibilidadRetencion: boolean;
  readonly motivoNoRetencion?: string;
  readonly importeRetencion: number;
  readonly importeBaseCalculo: number;
  readonly regimenExclusion: boolean;
  readonly porcentajeExclusion?: number;
  readonly fechaPublicacion?: string;
  readonly tipoComprobante: number;
  readonly fechaComprobante: string;
  readonly numeroComprobante?: string;
  readonly coe?: string;
  readonly coeOriginal?: string;
  readonly cae?: string;
  readonly importeComprobante: number;
  readonly motivoEmisionNotaCredito?: string;
  readonly cuitRetenido: number;
  readonly numeroCertificadoOriginal?: string;
  readonly fechaRetencionCertificadoOriginal?: string;
  readonly importeCertificadoOriginal?: number;
  readonly motivoAnulacion?: number;
}

export interface certificadoAnulacion {
  readonly version: number;
  readonly codigoTrazabilidad?: string;
  readonly impuesto: number;
  readonly numeroCertificado: string;
  readonly motivoAnulacion: number;
}

export interface consultarCertificadoPorComprobante {
  readonly token: string;
  readonly sign: string;
  readonly cuitAgente: string;
  readonly periodo: string;
  readonly tipoComprobante: number;
  readonly numeroComprobante: string;
}

export interface consultarCertificadoPorComprobanteResponse {
  readonly certificados?: readonly certificado[];
}

export interface consultarCertificadoPorNumero {
  readonly token: string;
  readonly sign: string;
  readonly cuitAgente: string;
  readonly numeroCertificado: string;
}

export interface consultarCertificadoPorNumeroResponse {
  readonly certificados?: readonly certificado[];
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly appserver: string | null;
  readonly authserver: string | null;
  readonly dbserver: string | null;
}

export interface emitir {
  readonly token: string;
  readonly sign: string;
  readonly cuitAgente: number;
  readonly certificado: certificado;
}

export interface emitirResponse {
  readonly certificadoNro: string;
  readonly codigoSeguridad: string;
}

/** Certificados de retención de IVA (SIRE). */
export interface Service_sire_ws {
  readonly dummy: Query<dummy, dummyResponse>;
  readonly emitir: Write<Omit<emitir, 'cuitAgente' | 'sign' | 'token'>, emitirResponse>;
  readonly anular: Write<Omit<anular, 'cuitAgente' | 'sign' | 'token'>, anularResponse>;
  readonly consultarCertificadoPorNumero: Query<
    Omit<consultarCertificadoPorNumero, 'cuitAgente' | 'sign' | 'token'>,
    consultarCertificadoPorNumeroResponse
  >;
  readonly consultarCertificadoPorComprobante: Query<
    Omit<consultarCertificadoPorComprobante, 'cuitAgente' | 'sign' | 'token'>,
    consultarCertificadoPorComprobanteResponse
  >;
}
