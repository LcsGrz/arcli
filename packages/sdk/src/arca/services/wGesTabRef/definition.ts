// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const wGesTabRef: ServiceDefinition = {
  fieldNamespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
  name: 'wGesTabRef',
  operations: {
    ListaDescripcion: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaDescripcion',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaDescripcion',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaDescripcion',
      },
      kind: 'query',
      output: { element: 'ListaDescripcionResponse', type: 'ListaDescripcionResponse' },
    },
    ListaVigencias: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaVigencias',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaVigencias',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaVigencias',
      },
      kind: 'query',
      output: { element: 'ListaVigenciasResponse', type: 'ListaVigenciasResponse' },
    },
    DocumentosVigentes: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/DocumentosVigentes',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'DocumentosVigentes',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'DocumentosVigentes',
      },
      kind: 'query',
      onlyIn: 'testing',
      output: { element: 'DocumentosVigentesResponse', type: 'DocumentosVigentesResponse' },
    },
    ListaPaisesAduanas: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaPaisesAduanas',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaPaisesAduanas',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaPaisesAduanas',
      },
      kind: 'query',
      output: { element: 'ListaPaisesAduanasResponse', type: 'ListaPaisesAduanasResponse' },
    },
    ListaEmpresas: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaEmpresas',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ListaEmpresas', namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef', type: 'ListaEmpresas' },
      kind: 'query',
      output: { element: 'ListaEmpresasResponse', type: 'ListaEmpresasResponse' },
    },
    ListaArancel: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaArancel',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: { element: 'ListaArancel', namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef', type: 'ListaArancel' },
      kind: 'query',
      output: { element: 'ListaArancelResponse', type: 'ListaArancelResponse' },
    },
    ListaLugaresOperativos: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaLugaresOperativos',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaLugaresOperativos',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaLugaresOperativos',
      },
      kind: 'query',
      output: { element: 'ListaLugaresOperativosResponse', type: 'ListaLugaresOperativosResponse' },
    },
    ListaTablasReferencia: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaTablasReferencia',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaTablasReferencia',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaTablasReferencia',
      },
      kind: 'query',
      output: { element: 'ListaTablasReferenciaResponse', type: 'ListaTablasReferenciaResponse' },
    },
    ListaTablasReferenciaServicio: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaTablasReferenciaServicio',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaTablasReferenciaServicio',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaTablasReferenciaServicio',
      },
      kind: 'query',
      output: { element: 'ListaTablasReferenciaServicioResponse', type: 'ListaTablasReferenciaServicioResponse' },
    },
    ListaDescripcionDecodificacion: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaDescripcionDecodificacion',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaDescripcionDecodificacion',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaDescripcionDecodificacion',
      },
      kind: 'query',
      output: { element: 'ListaDescripcionDecodificacionResponse', type: 'ListaDescripcionDecodificacionResponse' },
    },
    ListaDatoComplementario: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ListaDatoComplementario',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ListaDatoComplementario',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ListaDatoComplementario',
      },
      kind: 'query',
      onlyIn: 'testing',
      output: { element: 'ListaDatoComplementarioResponse', type: 'ListaDatoComplementarioResponse' },
    },
    ConsultarFechaUltAct: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/ConsultarFechaUltAct',
      credential: { container: 'Autentica', cuit: 'Cuit', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ConsultarFechaUltAct',
        namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef',
        type: 'ConsultarFechaUltAct',
      },
      kind: 'query',
      output: { element: 'ConsultarFechaUltActResponse', type: 'ConsultarFechaUltActResponse' },
    },
    Dummy: {
      action: 'ar.gov.afip.dia.serviciosweb.wgesTabRef/Dummy',
      input: { element: 'Dummy', namespace: 'ar.gov.afip.dia.serviciosweb.wgesTabRef', type: 'Dummy' },
      kind: 'query',
      output: { element: 'DummyResponse', type: 'DummyResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    ListaDescripcion: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    Autenticacion: [
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'TipoAgente', type: 'string', optional: true },
      { name: 'Rol', type: 'string', optional: true },
      { name: 'Token', type: 'string', nillable: true },
      { name: 'Sign', type: 'string', nillable: true },
    ],
    ListaDescripcionResponse: [{ name: 'ListaDescripcionResult', reference: 'Descripciones', optional: true }],
    Descripciones: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'Descripciones', reference: 'ArrayOfDescripcion', optional: true },
    ],
    ArrayOfDescripcion: [{ name: 'Descripcion', reference: 'Descripcion', list: true, nillable: true, optional: true }],
    Descripcion: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
    ],
    ListaVigencias: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaVigenciasResponse: [{ name: 'ListaVigenciasResult', reference: 'Vigencias', optional: true }],
    Vigencias: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'Vigencias', reference: 'ArrayOfVigencia', optional: true },
    ],
    ArrayOfVigencia: [{ name: 'Vigencia', reference: 'Vigencia', list: true, nillable: true, optional: true }],
    Vigencia: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
    ],
    ListaPaisesAduanas: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaPaisesAduanasResponse: [{ name: 'ListaPaisesAduanasResult', reference: 'PaisesAduanas', optional: true }],
    PaisesAduanas: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'PaisesAduanas', reference: 'ArrayOfPaisAduana', optional: true },
    ],
    ArrayOfPaisAduana: [{ name: 'PaisAduana', reference: 'PaisAduana', list: true, nillable: true, optional: true }],
    PaisAduana: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
      { name: 'Pais', type: 'string', optional: true },
      { name: 'Aduana', type: 'string', optional: true },
    ],
    ListaEmpresas: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaEmpresasResponse: [{ name: 'ListaEmpresasResult', reference: 'Empresas', optional: true }],
    Empresas: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'Empresas', reference: 'ArrayOfEmpresa', optional: true },
    ],
    ArrayOfEmpresa: [{ name: 'Empresa', reference: 'Empresa', list: true, nillable: true, optional: true }],
    Empresa: [
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'RazonSocial', type: 'string', optional: true },
    ],
    ListaArancel: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaArancelResponse: [{ name: 'ListaArancelResult', reference: 'Opciones', optional: true }],
    Opciones: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'Opciones', reference: 'ArrayOfOpcion', optional: true },
    ],
    ArrayOfOpcion: [{ name: 'Opcion', reference: 'Opcion', list: true, nillable: true, optional: true }],
    Opcion: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
      { name: 'Opcion', type: 'string', optional: true },
    ],
    ListaLugaresOperativos: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaLugaresOperativosResponse: [
      { name: 'ListaLugaresOperativosResult', reference: 'LugaresOperativos', optional: true },
    ],
    LugaresOperativos: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'LugaresOperativos', reference: 'ArrayOfLugarOperativo', optional: true },
    ],
    ArrayOfLugarOperativo: [
      { name: 'LugarOperativo', reference: 'LugarOperativo', list: true, nillable: true, optional: true },
    ],
    LugarOperativo: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
      { name: 'Aduana', type: 'string', optional: true },
      { name: 'LugarOperativo', type: 'string', optional: true },
    ],
    ListaTablasReferencia: [{ name: 'Autentica', reference: 'Autenticacion', optional: true }],
    ListaTablasReferenciaResponse: [
      { name: 'ListaTablasReferenciaResult', reference: 'TablasReferencia', optional: true },
    ],
    TablasReferencia: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'TablasReferencia', reference: 'ArrayOfTablaReferencia', optional: true },
    ],
    ArrayOfTablaReferencia: [
      { name: 'TablaReferencia', reference: 'TablaReferencia', list: true, nillable: true, optional: true },
    ],
    TablaReferencia: [
      { name: 'IdTabRef', type: 'string', optional: true },
      { name: 'TabRefDesc', type: 'string', optional: true },
      { name: 'WebMethod', type: 'string', optional: true },
    ],
    ListaTablasReferenciaServicio: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdServicio', type: 'string', optional: true },
    ],
    ListaTablasReferenciaServicioResponse: [
      { name: 'ListaTablasReferenciaServicioResult', reference: 'TablasReferencia', optional: true },
    ],
    ListaDescripcionDecodificacion: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaDescripcionDecodificacionResponse: [
      { name: 'ListaDescripcionDecodificacionResult', reference: 'DescripcionesCodificaciones', optional: true },
    ],
    DescripcionesCodificaciones: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'DescripcionesCodificaciones', reference: 'ArrayOfDescripcionCodificacion', optional: true },
    ],
    ArrayOfDescripcionCodificacion: [
      {
        name: 'DescripcionCodificacion',
        reference: 'DescripcionCodificacion',
        list: true,
        nillable: true,
        optional: true,
      },
    ],
    DescripcionCodificacion: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'CodigoIso', type: 'string', optional: true },
    ],
    ConsultarFechaUltAct: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ConsultarFechaUltActResponse: [{ name: 'ConsultarFechaUltActResult', reference: 'FechaUltAct', optional: true }],
    FechaUltAct: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'Fecha', type: 'string' },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    Dummy: [],
    DummyResponse: [{ name: 'DummyResult', reference: 'WsDummyResponse', optional: true }],
    WsDummyResponse: [
      { name: 'appserver', type: 'string', optional: true },
      { name: 'dbserver', type: 'string', optional: true },
      { name: 'authserver', type: 'string', optional: true },
    ],
    DocumentosVigentes: [{ name: 'Autentica', reference: 'Autenticacion', optional: true }],
    DocumentosVigentesResponse: [{ name: 'DocumentosVigentesResult', reference: 'VigenciasIndicador', optional: true }],
    VigenciasIndicador: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'VigenciasIndicador', reference: 'ArrayOfVigenciaIndicador', optional: true },
    ],
    ArrayOfVigenciaIndicador: [
      { name: 'VigenciaIndicador', reference: 'VigenciaIndicador', list: true, nillable: true, optional: true },
    ],
    VigenciaIndicador: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
      { name: 'Indicador', type: 'string', optional: true },
    ],
    ListaDatoComplementario: [
      { name: 'Autentica', reference: 'Autenticacion', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
    ],
    ListaDatoComplementarioResponse: [
      { name: 'ListaDatoComplementarioResult', reference: 'DatosComplementarios', optional: true },
    ],
    DatosComplementarios: [
      { name: 'CodError', type: 'integer' },
      { name: 'InfoAdicional', type: 'string', optional: true },
      { name: 'IdReferencia', type: 'string', optional: true },
      { name: 'DatosComplementarios', reference: 'ArrayOfDatoComplementario', optional: true },
    ],
    ArrayOfDatoComplementario: [
      { name: 'DatoComplementario', reference: 'DatoComplementario', list: true, nillable: true, optional: true },
    ],
    DatoComplementario: [
      { name: 'Codigo', type: 'string', optional: true },
      { name: 'Descripcion', type: 'string', optional: true },
      { name: 'VigenciaDesde', type: 'string', optional: true },
      { name: 'VigenciaHasta', type: 'string', optional: true },
      { name: 'Indicador', type: 'string', optional: true },
      { name: 'Formato', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://servicios3.arca.gob.ar/Dia/Ws/wgesTabRef/wgesTabRef.asmx',
    testing: 'https://testdia.afip.gov.ar/Dia/Ws/wgesTabRef/wgesTabRef.asmx',
  },
};
