// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const veconsumerws: ServiceDefinition = {
  fieldNamespace: '',
  name: 'veconsumerws',
  operations: {
    consultarComunicaciones: {
      action: '',
      credential: { container: 'authRequest', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarComunicaciones',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        type: 'RequestConsultarComunicaciones',
      },
      kind: 'query',
      output: { element: 'consultarComunicacionesResponse', type: 'consultarComunicacionesResponse' },
    },
    consultarSistemasPublicadores: {
      action: '',
      credential: { container: 'authRequest', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarSistemasPublicadores',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        type: 'RequestConsultarSistemasPublicadores',
      },
      kind: 'query',
      output: { element: 'consultarSistemasPublicadoresResponse', type: 'consultarSistemasPublicadoresResponse' },
    },
    dummy: {
      action: '',
      input: { element: 'dummy', namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws', type: 'dummy' },
      kind: 'query',
      output: { element: 'dummyResponse', type: 'dummyResponse' },
    },
    consumirComunicacion: {
      action: '',
      credential: { container: 'authRequest', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consumirComunicacion',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        type: 'RequestConsumirComunicacion',
      },
      kind: 'write',
      output: { element: 'consumirComunicacionResponse', type: 'consumirComunicacionResponse' },
    },
    consultarEstados: {
      action: '',
      credential: { container: 'authRequest', cuit: 'cuitRepresentada', sign: 'sign', token: 'token' },
      input: {
        element: 'consultarEstados',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        type: 'RequestConsultarEstados',
      },
      kind: 'query',
      output: { element: 'consultarEstadosResponse', type: 'consultarEstadosResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    RequestConsultarComunicaciones: [
      { name: 'authRequest', reference: 'AuthRequest' },
      { name: 'filter', reference: 'Filter' },
    ],
    AuthRequest: [
      { name: 'token', type: 'string', namespace: 'http://core.tecno.afip.gov.ar/model/ws/types' },
      { name: 'sign', type: 'string', namespace: 'http://core.tecno.afip.gov.ar/model/ws/types' },
      { name: 'cuitRepresentada', type: 'integer', namespace: 'http://core.tecno.afip.gov.ar/model/ws/types' },
    ],
    Filter: [
      { name: 'estado', type: 'integer', nillable: true, optional: true },
      { name: 'fechaDesde', type: 'string', nillable: true },
      { name: 'fechaHasta', type: 'string', nillable: true, optional: true },
      { name: 'comunicacionIdDesde', type: 'integer', nillable: true, optional: true },
      { name: 'comunicacionIdHasta', type: 'integer', nillable: true, optional: true },
      { name: 'tieneAdjunto', type: 'boolean', nillable: true, optional: true },
      { name: 'sistemaPublicadorId', type: 'integer', nillable: true, optional: true },
      { name: 'pagina', type: 'integer', optional: true },
      { name: 'resultadosPorPagina', type: 'integer', nillable: true, optional: true },
      { name: 'referencia1', type: 'string', nillable: true, optional: true },
      { name: 'referencia2', type: 'string', nillable: true, optional: true },
    ],
    consultarComunicacionesResponse: [
      {
        name: 'RespuestaPaginada',
        reference: 'RespuestaPaginada',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws',
        optional: true,
      },
    ],
    RespuestaPaginada: [
      { name: 'pagina', type: 'integer' },
      { name: 'totalPaginas', type: 'integer' },
      { name: 'itemsPorPagina', type: 'integer' },
      { name: 'totalItems', type: 'integer' },
      { name: 'items', reference: 'Items', namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types' },
    ],
    Items: [
      {
        name: 'ComunicacionSimplificada',
        reference: 'ComunicacionSimplificada',
        list: true,
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    ComunicacionSimplificada: [
      { name: 'idComunicacion', type: 'integer' },
      { name: 'cuitDestinatario', type: 'integer' },
      { name: 'fechaPublicacion', type: 'string' },
      { name: 'fechaVencimiento', type: 'string', optional: true },
      { name: 'sistemaPublicador', type: 'integer' },
      { name: 'sistemaPublicadorDesc', type: 'string' },
      { name: 'estado', type: 'integer' },
      { name: 'estadoDesc', type: 'string' },
      { name: 'asunto', type: 'string' },
      { name: 'prioridad', type: 'integer' },
      { name: 'tieneAdjunto', type: 'boolean' },
      { name: 'referencia1', type: 'string', optional: true },
      { name: 'referencia2', type: 'string', optional: true },
    ],
    RequestConsultarSistemasPublicadores: [
      { name: 'authRequest', reference: 'AuthRequest' },
      { name: 'idSistemaPublicador', type: 'integer', optional: true },
    ],
    consultarSistemasPublicadoresResponse: [
      {
        name: 'Sistemas',
        reference: 'SistemasPublicadores',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws',
        optional: true,
      },
    ],
    SistemasPublicadores: [
      {
        name: 'Sistema',
        reference: 'Sistema',
        list: true,
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    Sistema: [
      { name: 'id', type: 'integer' },
      { name: 'descripcion', type: 'string' },
      { name: 'certCNs', type: 'string', optional: true },
      {
        name: 'subservicios',
        reference: 'Subservicios',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    Subservicios: [
      {
        name: 'Subservicio',
        reference: 'Subservicio',
        list: true,
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    Subservicio: [
      { name: 'nombre', type: 'string' },
      { name: 'descripcion', type: 'string' },
    ],
    dummy: [],
    dummyResponse: [
      {
        name: 'DummyResult',
        reference: 'DummyResult',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws',
        optional: true,
      },
    ],
    DummyResult: [
      { name: 'dbserver', type: 'string' },
      { name: 'appserver', type: 'string' },
      { name: 'authserver', type: 'string' },
    ],
    RequestConsumirComunicacion: [
      { name: 'authRequest', reference: 'AuthRequest' },
      { name: 'idComunicacion', type: 'integer' },
      { name: 'incluirAdjuntos', type: 'boolean', optional: true },
    ],
    consumirComunicacionResponse: [
      {
        name: 'Comunicacion',
        reference: 'Comunicacion',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws',
        optional: true,
      },
    ],
    Comunicacion: [
      { name: 'idComunicacion', type: 'integer' },
      { name: 'cuitDestinatario', type: 'integer' },
      { name: 'fechaPublicacion', type: 'string' },
      { name: 'fechaVencimiento', type: 'string', optional: true },
      { name: 'sistemaPublicador', type: 'integer' },
      { name: 'sistemaPublicadorDesc', type: 'string' },
      { name: 'estado', type: 'integer' },
      { name: 'estadoDesc', type: 'string' },
      { name: 'asunto', type: 'string' },
      { name: 'prioridad', type: 'integer' },
      { name: 'tieneAdjunto', type: 'boolean' },
      { name: 'referencia1', type: 'string', optional: true },
      { name: 'referencia2', type: 'string', optional: true },
      { name: 'mensaje', type: 'string' },
      { name: 'tiempoDeVida', type: 'integer' },
      { name: 'adjuntos', reference: 'Adjuntos', namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types' },
    ],
    Adjuntos: [
      {
        name: 'adjunto',
        reference: 'adjunto',
        list: true,
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    adjunto: [
      { name: 'filename', type: 'string' },
      { name: 'content', type: 'string', optional: true },
      { name: 'compressed', type: 'boolean', optional: true },
      { name: 'signed', type: 'boolean', optional: true },
      { name: 'encrypted', type: 'boolean', optional: true },
      { name: 'processed', type: 'boolean', optional: true },
      { name: 'public', type: 'boolean', optional: true },
      { name: 'md5', type: 'string', optional: true },
      { name: 'contentSize', type: 'integer' },
    ],
    RequestConsultarEstados: [{ name: 'authRequest', reference: 'AuthRequest' }],
    consultarEstadosResponse: [
      {
        name: 'Estados',
        reference: 'Estados',
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws',
        optional: true,
      },
    ],
    Estados: [
      {
        name: 'Estado',
        reference: 'Estado',
        list: true,
        namespace: 'http://ve.tecno.afip.gov.ar/domain/service/ws/types',
        optional: true,
      },
    ],
    Estado: [
      { name: 'id', type: 'integer' },
      { name: 'descripcion', type: 'string' },
    ],
  },
  url: {
    produccion: 'https://infraestructura.afip.gob.ar/ve-ws/services/veconsumer',
    testing: 'https://stable-middleware-tecno-ext.afip.gob.ar/ve-ws/services/veconsumer',
  },
};
