// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface CertificadoDTO {
  readonly documentoPDF: string;
  readonly idLog: number;
}

export interface CertificatesByDomain {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentado: number;
  readonly nroDominio: string;
}

export interface ConsultarEstadoCertificadoResponseType {
  readonly idLog: number;
  readonly estado: string;
  readonly fechaAprobacion?: string;
  readonly fechaRechazo?: string;
  readonly registroSeccionalDNRPA?: string;
  readonly documentoPDF: string;
}

export interface DummyResponse {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface ListCertificatesByDomainResponseType {
  readonly idLog: number;
  readonly nroDominio: string;
  readonly cuitSolicitante: string;
  readonly nroTramite: string;
  readonly estado: string;
  readonly fechaAprobacion?: string;
  readonly fechaRechazo?: string;
  readonly registroSeccionalDNRPA?: string;
  readonly documentoPDF: string;
}

export interface aprobarCertificado {
  readonly token: string;
  readonly sign: string;
  readonly nroCertificado: number;
  readonly cuitRepresentado: number;
  readonly registroSeccionalDNRPA: string;
}

export interface aprobarCertificadoResponse {
  readonly idLog: number;
}

export interface consultarEstadoCertificado {
  readonly token: string;
  readonly sign: string;
  readonly nroCertificado: number;
  readonly cuitRepresentado: number;
  readonly nroDominio: string;
}

export interface consultarEstadoCertificadoResponse {
  readonly return: ConsultarEstadoCertificadoResponseType;
}

export interface dummyResponse {
  readonly return?: DummyResponse;
}

export interface getCertificadoPDF {
  readonly token: string;
  readonly sign: string;
  readonly nroCertificado: number;
  readonly cuitRepresentado: number;
  readonly nroDominio: string;
}

export interface getCertificadoPDFResponse {
  readonly return?: CertificadoDTO;
}

export interface getListCertificatesByDomainResponse {
  readonly return: readonly ListCertificatesByDomainResponseType[];
}

export interface rechazarCertificado {
  readonly token: string;
  readonly sign: string;
  readonly nroCertificado: number;
  readonly cuitRepresentado: number;
  readonly registroSeccionalDNRPA: string;
}

export interface rechazarCertificadoResponse {
  readonly idLog: number;
}

/** Certificados de transferencia de automotores. */
export interface Service_wscta {
  readonly dummy: Query<Readonly<Record<string, never>>, dummyResponse>;
  readonly getCertificadoPDF: Query<
    Omit<getCertificadoPDF, 'cuitRepresentado' | 'sign' | 'token'>,
    getCertificadoPDFResponse
  >;
  readonly rechazarCertificado: Write<
    Omit<rechazarCertificado, 'cuitRepresentado' | 'sign' | 'token'>,
    rechazarCertificadoResponse
  >;
  readonly aprobarCertificado: Write<
    Omit<aprobarCertificado, 'cuitRepresentado' | 'sign' | 'token'>,
    aprobarCertificadoResponse
  >;
  readonly consultarEstadoCertificado: Query<
    Omit<consultarEstadoCertificado, 'cuitRepresentado' | 'sign' | 'token'>,
    consultarEstadoCertificadoResponse
  >;
  readonly getListCertificatesByDomain: Query<
    Omit<CertificatesByDomain, 'cuitRepresentado' | 'sign' | 'token'>,
    getListCertificatesByDomainResponse
  >;
}
