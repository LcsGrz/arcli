// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wgesprecintosdepfis: ServiceDefinition = {
  fieldNamespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
  name: 'wgesprecintosdepfis',
  operations: {
    ConsultarPrecintosPendientes: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/ConsultarPrecintosPendientes',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultarPrecintosPendientes',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'ConsultarPrecintosPendientes',
      },
      kind: 'query',
      output: { element: 'ConsultarPrecintosPendientesResponse', type: 'ConsultarPrecintosPendientesResponse' },
    },
    IniciarMonitoreo: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/IniciarMonitoreo',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'IniciarMonitoreo',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'IniciarMonitoreo',
      },
      kind: 'write',
      output: { element: 'IniciarMonitoreoResponse', type: 'IniciarMonitoreoResponse' },
    },
    TerminarMonitoreo: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/TerminarMonitoreo',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'TerminarMonitoreo',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'TerminarMonitoreo',
      },
      kind: 'write',
      output: { element: 'TerminarMonitoreoResponse', type: 'TerminarMonitoreoResponse' },
    },
    InformarEstadoPrecintos: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/InformarEstadoPrecintos',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'InformarEstadoPrecintos',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'InformarEstadoPrecintos',
      },
      kind: 'write',
      output: { element: 'InformarEstadoPrecintosResponse', type: 'InformarEstadoPrecintosResponse' },
    },
    ConsultarPrecintos: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/ConsultarPrecintos',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultarPrecintos',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'ConsultarPrecintos',
      },
      kind: 'query',
      output: { element: 'ConsultarPrecintosResponse', type: 'ConsultarPrecintosResponse' },
    },
    NovedadPrecinto: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/NovedadPrecinto',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'NovedadPrecinto',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'NovedadPrecinto',
      },
      kind: 'write',
      output: { element: 'NovedadPrecintoResponse', type: 'NovedadPrecintoResponse' },
    },
    ConsultaCemaPadron: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/ConsultaCemaPadron',
      credential: { container: 'argAutentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultaCemaPadron',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis',
        type: 'ConsultaCemaPadron',
      },
      kind: 'query',
      output: { element: 'ConsultaCemaPadronResponse', type: 'ConsultaCemaPadronResponse' },
    },
    Dummy: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis/Dummy',
      input: { element: 'Dummy', namespace: 'ar.gov.afip.dia.serviciosweb.wgesprecintosdepfis', type: 'Dummy' },
      kind: 'query',
      output: { element: 'DummyResponse', type: 'DummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    ConsultarPrecintosPendientes: [{ name: 'argAutentica', reference: 'Autenticacion', optional: true }],
    Autenticacion: [
      { name: 'Token', type: 'string', nillable: true },
      { name: 'Sign', type: 'string', nillable: true },
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'TipoAgente', type: 'string', optional: true },
      { name: 'Rol', type: 'string', optional: true },
    ],
    ConsultarPrecintosPendientesResponse: [
      { name: 'ConsultarPrecintosPendientesResult', reference: 'RtaPrecintosPendientes', optional: true },
    ],
    RtaPrecintosPendientes: [
      { name: 'PrecintosPendientes', reference: 'ArrayOfPrecintoPendiente', optional: true },
      { name: 'Recibo', reference: 'Recibo', optional: true },
    ],
    ArrayOfPrecintoPendiente: [
      { name: 'PrecintoPendiente', reference: 'PrecintoPendiente', list: true, nillable: true, optional: true },
    ],
    PrecintoPendiente: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Estado', type: 'string', optional: true },
      { name: 'FechaEstado', type: 'string' },
    ],
    Recibo: [
      { name: 'CodErr', type: 'integer' },
      { name: 'DesError', type: 'string', optional: true },
      { name: 'DescAdicErr', type: 'string', optional: true },
    ],
    IniciarMonitoreo: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argIniciarMonitoreo', reference: 'InIniciarMonitoreo', optional: true },
    ],
    InIniciarMonitoreo: [{ name: 'IdPrecinto', reference: 'ArrayOfString', optional: true }],
    ArrayOfString: [{ name: 'string', type: 'string', list: true, nillable: true, optional: true }],
    IniciarMonitoreoResponse: [{ name: 'IniciarMonitoreoResult', reference: 'Recibo', optional: true }],
    TerminarMonitoreo: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argTerminarMonitoreo', reference: 'InTerminarMonitoreo', optional: true },
    ],
    InTerminarMonitoreo: [{ name: 'IdPrecinto', reference: 'ArrayOfString', optional: true }],
    TerminarMonitoreoResponse: [{ name: 'TerminarMonitoreoResult', reference: 'Recibo', optional: true }],
    InformarEstadoPrecintos: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argInformarEstadoPrecintos', reference: 'InInformarEstadoPrecintos', optional: true },
    ],
    InInformarEstadoPrecintos: [{ name: 'EventoPrecintos', reference: 'ArrayOfEventoPrecinto', optional: true }],
    ArrayOfEventoPrecinto: [
      { name: 'EventoPrecinto', reference: 'EventoPrecinto', list: true, nillable: true, optional: true },
    ],
    EventoPrecinto: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'CodAlarma', type: 'string', optional: true },
      { name: 'FechaEvento', type: 'string' },
    ],
    InformarEstadoPrecintosResponse: [{ name: 'InformarEstadoPrecintosResult', reference: 'Recibo', optional: true }],
    ConsultarPrecintos: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argConsultaPrecintos', reference: 'InConsultaPrecintos', optional: true },
    ],
    InConsultaPrecintos: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Estado', type: 'string', optional: true },
    ],
    ConsultarPrecintosResponse: [
      { name: 'ConsultarPrecintosResult', reference: 'RtaConsultaPrecintos', optional: true },
    ],
    RtaConsultaPrecintos: [
      { name: 'Precintos', reference: 'ArrayOfPrecinto', optional: true },
      { name: 'Recibo', reference: 'Recibo', optional: true },
    ],
    ArrayOfPrecinto: [{ name: 'Precinto', reference: 'Precinto', list: true, nillable: true, optional: true }],
    Precinto: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Estado', type: 'string', optional: true },
      { name: 'CodAlarma', type: 'string', optional: true },
      { name: 'FUltEstado', type: 'string' },
      { name: 'FUltEvento', type: 'string' },
    ],
    NovedadPrecinto: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argPrecinto', reference: 'InPrecinto', optional: true },
    ],
    InPrecinto: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Aduana', type: 'string', optional: true },
      { name: 'LugarOperativo', type: 'string', optional: true },
    ],
    NovedadPrecintoResponse: [{ name: 'NovedadPrecintoResult', reference: 'Recibo', optional: true }],
    ConsultaCemaPadron: [
      { name: 'argAutentica', reference: 'Autenticacion', optional: true },
      { name: 'argConsulta', reference: 'InConsultaCemaPadron', optional: true },
    ],
    InConsultaCemaPadron: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Aduana', type: 'string', optional: true },
      { name: 'LugarOperativo', type: 'string', optional: true },
      { name: 'EstadoPrecinto', type: 'string', optional: true },
      { name: 'EstadoAcepDepo', type: 'string', optional: true },
    ],
    ConsultaCemaPadronResponse: [
      { name: 'ConsultaCemaPadronResult', reference: 'RtaConsultaCemaPadron', optional: true },
    ],
    RtaConsultaCemaPadron: [
      { name: 'Recibo', reference: 'Recibo', optional: true },
      { name: 'Dispositivos', reference: 'ArrayOfRtaDispositivo', optional: true },
    ],
    ArrayOfRtaDispositivo: [
      { name: 'Dispositivo', reference: 'RtaDispositivo', list: true, nillable: true, optional: true },
    ],
    RtaDispositivo: [
      { name: 'IdPrecinto', type: 'string', optional: true },
      { name: 'Aduana', type: 'string', optional: true },
      { name: 'LugarOperativo', type: 'string', optional: true },
      { name: 'EstadoPrecinto', type: 'string', optional: true },
      { name: 'FechaEstado', type: 'string' },
      { name: 'EstadoAcepDepo', type: 'string', optional: true },
    ],
    Dummy: [],
    DummyResponse: [{ name: 'DummyResult', reference: 'WsDummyResponse', optional: true }],
    WsDummyResponse: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://servicios3.arca.gob.ar/Dia/Ws/wgesprecintosdepfis/wgesprecintosdepfis.asmx',
    testing: 'https://testdia.afip.gov.ar/Dia/Ws/wgesprecintosdepfis/wgesprecintosdepfis.asmx',
  },
};
