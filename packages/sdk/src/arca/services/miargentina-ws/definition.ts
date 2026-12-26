// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { ServiceDefinition } from '../operation.js';

export const miargentina_ws: ServiceDefinition = {
  fieldNamespace: 'https://serviciosnet.afip.gob.ar/miargentina-ws/',
  name: 'miargentina-ws',
  operations: {
    Dummy: {
      action: 'https://serviciosnet.afip.gob.ar/miargentina-ws/Dummy',
      input: { element: 'Dummy', namespace: 'https://serviciosnet.afip.gob.ar/miargentina-ws/', type: 'Dummy' },
      kind: 'query',
      output: { element: 'DummyResponse', type: 'DummyResponse' },
    },
    ObtenerInformacionLaboral: {
      action: 'https://serviciosnet.afip.gob.ar/miargentina-ws/ObtenerInformacionLaboral',
      credential: { container: 'credencial', cuit: 'CUITrepresentada', sign: 'Sign', token: 'Token' },
      input: {
        element: 'ObtenerInformacionLaboral',
        namespace: 'https://serviciosnet.afip.gob.ar/miargentina-ws/',
        type: 'ObtenerInformacionLaboral',
      },
      kind: 'query',
      output: { element: 'ObtenerInformacionLaboralResponse', type: 'ObtenerInformacionLaboralResponse' },
    },
  },
  soapVersion: '1.2',
  types: {
    Dummy: [],
    DummyResponse: [{ name: 'DummyResult', reference: 'DummyResponseModel', optional: true }],
    DummyResponseModel: [
      { name: 'AppServer', type: 'string', optional: true },
      { name: 'DBServer', type: 'string', optional: true },
      { name: 'AuthServer', type: 'string', optional: true },
    ],
    ObtenerInformacionLaboral: [
      { name: 'credencial', reference: 'Credencial', optional: true },
      { name: 'cuil', type: 'integer' },
    ],
    Credencial: [
      { name: 'Token', type: 'string', optional: true },
      { name: 'Sign', type: 'string', optional: true },
      { name: 'CUITrepresentada', type: 'integer' },
    ],
    ObtenerInformacionLaboralResponse: [
      { name: 'ObtenerInformacionLaboralResult', reference: 'ItemRespuestaOfInformacionLaboralModel', optional: true },
    ],
    ItemRespuestaOfInformacionLaboralModel: [
      { name: 'EstadoTransaccion', reference: 'ItemRespuestaEstado', optional: true },
      { name: 'Datos', reference: 'InformacionLaboralModel', optional: true },
    ],
    ItemRespuestaEstado: [
      { name: 'Id', type: 'string', optional: true },
      { name: 'Codigo', type: 'integer' },
      { name: 'Descripcion', type: 'string', optional: true },
    ],
    InformacionLaboralModel: [
      { name: 'Cuil', type: 'integer' },
      { name: 'Nombre', type: 'string', optional: true },
      { name: 'Apellido', type: 'string', optional: true },
      { name: 'CodigoMensaje', type: 'integer' },
      { name: 'Mensaje', type: 'string', optional: true },
      { name: 'MisAportes', reference: 'ArrayOfMisAportesModel', optional: true },
      { name: 'MisAportesCasasParticulares', reference: 'ArrayOfMisAportesCasasParticularesModel', optional: true },
    ],
    ArrayOfMisAportesModel: [
      { name: 'Item', reference: 'MisAportesModel', list: true, nillable: true, optional: true },
    ],
    MisAportesModel: [
      { name: 'CodigoMensaje', type: 'integer' },
      { name: 'Mensaje', type: 'string', optional: true },
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'RazonSocial', type: 'string', optional: true },
      { name: 'FechaInicioRelacionLaboral', type: 'string', optional: true },
      { name: 'DomicilioLaboral', type: 'string', optional: true },
      { name: 'CodigoDomicilioLaboral', type: 'string', optional: true },
      { name: 'UltimaVezQueFuisteDeclaradoPorEsteEmpleador', type: 'string', optional: true },
      { name: 'ModalidadContratacion', type: 'string', optional: true },
      { name: 'EstadoAportesSeguridadSocial', type: 'string', optional: true },
      { name: 'EstadoAportesObraSocial', type: 'string', optional: true },
      { name: 'EstadoContribucionesObraSocial', type: 'string', optional: true },
    ],
    ArrayOfMisAportesCasasParticularesModel: [
      { name: 'Item', reference: 'MisAportesCasasParticularesModel', list: true, nillable: true, optional: true },
    ],
    MisAportesCasasParticularesModel: [
      { name: 'CodigoMensaje', type: 'integer' },
      { name: 'Mensaje', type: 'string', optional: true },
      { name: 'Cuit', type: 'string', optional: true },
      { name: 'RazonSocial', type: 'string', optional: true },
      { name: 'ObraSocial', type: 'string', optional: true },
      { name: 'FechaInicioRelacionLaboral', type: 'string', optional: true },
      { name: 'DomicilioLaboral', type: 'string', optional: true },
      { name: 'CategoriaProfesional', type: 'string', optional: true },
      { name: 'HorasSemanales', type: 'string', optional: true },
      { name: 'ModalidadContratacion', type: 'string', optional: true },
      { name: 'AseguradoraDeRiesgosDelTrabajo', type: 'string', optional: true },
      { name: 'UltimoPagoRegistrado', type: 'string', optional: true },
    ],
  },
  url: {
    produccion: 'https://wswss.afip.gob.ar/miargentina-ws/servicios.asmx',
    testing: 'https://webserviceshomoext.afip.gob.ar/miargentina-ws/servicios.asmx',
  },
};
