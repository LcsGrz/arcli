// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wscta: ServiceDefinition = {
  fieldNamespace: '',
  name: 'wscta',
  operations: {
    dummy: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/dummy',
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
    getCertificadoPDF: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/getCertificadoPDF',
      credential: { cuit: 'cuitRepresentado', sign: 'sign', token: 'token' },
      input: {
        element: 'getCertificadoPDF',
        namespace: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/',
        type: 'getCertificadoPDF',
      },
      kind: 'query',
      output: { element: 'getCertificadoPDFResponse', type: 'getCertificadoPDFResponse' },
    },
    rechazarCertificado: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/rechazarCertificado',
      credential: { cuit: 'cuitRepresentado', sign: 'sign', token: 'token' },
      input: {
        element: 'rechazarCertificado',
        namespace: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/',
        type: 'rechazarCertificado',
      },
      kind: 'write',
      output: { element: 'rechazarCertificadoResponse', type: 'rechazarCertificadoResponse' },
    },
    aprobarCertificado: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/aprobarCertificado',
      credential: { cuit: 'cuitRepresentado', sign: 'sign', token: 'token' },
      input: {
        element: 'aprobarCertificado',
        namespace: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/',
        type: 'aprobarCertificado',
      },
      kind: 'write',
      output: { element: 'aprobarCertificadoResponse', type: 'aprobarCertificadoResponse' },
    },
    consultarEstadoCertificado: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/consultarEstadoCertificado',
      credential: { cuit: 'cuitRepresentado', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarEstadoCertificado',
        namespace: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/',
        type: 'consultarEstadoCertificado',
      },
      kind: 'query',
      output: { element: 'consultarEstadoCertificadoResponse', type: 'consultarEstadoCertificadoResponse' },
    },
    getListCertificatesByDomain: {
      action: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/getListCertificatesByDomain',
      credential: { cuit: 'cuitRepresentado', sign: 'sign', token: 'token' },
      input: {
        element: 'CertificatesByDomain',
        namespace: 'http://impl.service.cta.afip.gov.ar/CertificadoDNRPAService/',
        type: 'CertificatesByDomain',
      },
      kind: 'query',
      output: { element: 'getListCertificatesByDomainResponse', type: 'getListCertificatesByDomainResponse' },
    },
  },
  soapVersion: '1.1',
  types: {
    dummyResponse: [{ name: 'return', reference: 'DummyResponse', optional: true }],
    DummyResponse: [
      { name: 'appserver', type: 'string' },
      { name: 'authserver', type: 'string' },
      { name: 'dbserver', type: 'string' },
    ],
    getCertificadoPDF: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'nroCertificado', type: 'integer' },
      { name: 'cuitRepresentado', type: 'integer' },
      { name: 'nroDominio', type: 'string' },
    ],
    getCertificadoPDFResponse: [{ name: 'return', reference: 'CertificadoDTO', optional: true }],
    CertificadoDTO: [
      { name: 'documentoPDF', type: 'string' },
      { name: 'idLog', type: 'integer' },
    ],
    rechazarCertificado: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'nroCertificado', type: 'integer' },
      { name: 'cuitRepresentado', type: 'integer' },
      { name: 'registroSeccionalDNRPA', type: 'string' },
    ],
    rechazarCertificadoResponse: [{ name: 'idLog', type: 'integer' }],
    aprobarCertificado: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'nroCertificado', type: 'integer' },
      { name: 'cuitRepresentado', type: 'integer' },
      { name: 'registroSeccionalDNRPA', type: 'string' },
    ],
    aprobarCertificadoResponse: [{ name: 'idLog', type: 'integer' }],
    consultarEstadoCertificado: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'nroCertificado', type: 'integer' },
      { name: 'cuitRepresentado', type: 'integer' },
      { name: 'nroDominio', type: 'string' },
    ],
    consultarEstadoCertificadoResponse: [{ name: 'return', reference: 'ConsultarEstadoCertificadoResponseType' }],
    ConsultarEstadoCertificadoResponseType: [
      { name: 'idLog', type: 'integer' },
      { name: 'estado', type: 'string' },
      { name: 'fechaAprobacion', type: 'string', optional: true },
      { name: 'fechaRechazo', type: 'string', optional: true },
      { name: 'registroSeccionalDNRPA', type: 'string', optional: true },
      { name: 'documentoPDF', type: 'string' },
    ],
    CertificatesByDomain: [
      { name: 'token', type: 'string' },
      { name: 'sign', type: 'string' },
      { name: 'cuitRepresentado', type: 'integer' },
      { name: 'nroDominio', type: 'string' },
    ],
    getListCertificatesByDomainResponse: [
      { name: 'return', reference: 'ListCertificatesByDomainResponseType', list: true },
    ],
    ListCertificatesByDomainResponseType: [
      { name: 'idLog', type: 'integer' },
      { name: 'nroDominio', type: 'string' },
      { name: 'cuitSolicitante', type: 'string' },
      { name: 'nroTramite', type: 'string' },
      { name: 'estado', type: 'string' },
      { name: 'fechaAprobacion', type: 'string', optional: true },
      { name: 'fechaRechazo', type: 'string', optional: true },
      { name: 'registroSeccionalDNRPA', type: 'string', optional: true },
      { name: 'documentoPDF', type: 'string' },
    ],
  },
  url: {
    produccion: 'https://serviciosjava.afip.gob.ar/wscta/services/CertificadoDNRPAService',
    testing: 'https://fwshomo.afip.gov.ar/wscta/services/CertificadoDNRPAService',
  },
};
