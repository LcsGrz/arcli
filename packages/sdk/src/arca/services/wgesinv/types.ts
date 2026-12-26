// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Anulacion {
  readonly IdDestinacion?: string;
  readonly FechaAnulacion: string;
}

export interface AprobarDespacho {
  readonly argAutentica?: Autenticacion;
  readonly argAprobarDespacho?: InAprobarDespacho;
}

export interface AprobarDespachoResponse {
  readonly AprobarDespachoResult?: RtaAprobarDespacho;
}

export interface ArrayOfAnulacion {
  readonly Anulacion?: readonly Anulacion[];
}

export interface ArrayOfCampo {
  readonly Campo?: readonly Campo[];
}

export interface ArrayOfDespachoSinDiferencia {
  readonly DespachoSinDiferencia?: readonly DespachoSinDiferencia[];
}

export interface ArrayOfErrorCabeceraVUCEA {
  readonly ErrorCabeceraVUCEA?: readonly ErrorCabeceraVUCEA[];
}

export interface ArrayOfErrorItemVUCEA {
  readonly ErrorItemVUCEA?: readonly ErrorItemVUCEA[];
}

export interface ArrayOfFormularioVUCEA {
  readonly FormularioVUCEA?: readonly FormularioVUCEA[];
}

export interface ArrayOfItem {
  readonly Item?: readonly Item[];
}

export interface ArrayOfItemVUCEA {
  readonly ItemVUCEA?: readonly ItemVUCEA[];
}

export interface ArrayOfOficializacion {
  readonly Oficializacion?: readonly Oficializacion[];
}

export interface ArrayOfPostEmbarque {
  readonly PostEmbarque?: readonly PostEmbarque[];
}

export interface ArrayOfRectificacion {
  readonly Rectificacion?: readonly Rectificacion[];
}

export interface ArrayOfRectificacionPaisDestino {
  readonly RectificacionPaisDestino?: readonly RectificacionPaisDestino[];
}

export interface ArrayOfReversion {
  readonly Reversion?: readonly Reversion[];
}

export interface ArrayOfSubItem {
  readonly SubItem?: readonly SubItem[];
}

export interface ArrayOfTercero {
  readonly Tercero?: readonly Tercero[];
}

export interface AsignarEstadoVUCEA {
  readonly argAutentica?: Autenticacion;
  readonly argAsignarEstadoVUCEA?: InAsignarEstadoVUCEA;
}

export interface AsignarEstadoVUCEAResponse {
  readonly AsignarEstadoVUCEAResult?: Recibo;
}

export interface Autenticacion {
  readonly Token: string | null;
  readonly Sign: string | null;
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
}

export interface Campo {
  readonly IdRubro: number;
  readonly IdCampo: number;
  readonly Valor?: string;
}

export interface ConsultaDespachosPendientes {
  readonly argAutentica?: Autenticacion;
  readonly argIdTransaccion: number;
}

export interface ConsultaDespachosPendientesResponse {
  readonly ConsultaDespachosPendientesResult?: RtaDespachosPendientes;
}

export interface ConsultaIdTransaccionDespacho {
  readonly argAutentica?: Autenticacion;
  readonly argIdDespacho?: string;
}

export interface ConsultaIdTransaccionDespachoResponse {
  readonly ConsultaIdTransaccionDespachoResult?: RtaIdTransaccionDespacho;
}

export interface ConsultaVUCEAPendientes {
  readonly argAutentica?: Autenticacion;
  readonly argIdTransaccion: number;
}

export interface ConsultaVUCEAPendientesResponse {
  readonly ConsultaVUCEAPendientesResult?: RtaVUCEAPendientes;
}

export interface DenegarDespacho {
  readonly argAutentica?: Autenticacion;
  readonly argDenegarDespacho?: InDenegarDespacho;
}

export interface DenegarDespachoResponse {
  readonly DenegarDespachoResult?: Recibo;
}

export interface DespachoSinDiferencia {
  readonly IdDestinacion?: string;
  readonly FechaEmbarque: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface ErrorCabeceraVUCEA {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly IdRubro: number;
  readonly IdCampo: number;
  readonly Valor?: string;
}

export interface ErrorItemVUCEA {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly NroItem: number;
  readonly IdRubro: number;
  readonly IdCampo: number;
  readonly Valor?: string;
}

export interface FormularioVUCEA {
  readonly CuitRegistro?: string;
  readonly FechaRegistro: string;
  readonly NroTramite: number;
  readonly IdTransaccionTramite: number;
  readonly IdDestinacion?: string;
  readonly Campos?: ArrayOfCampo;
  readonly ItemsVUCEA?: ArrayOfItemVUCEA;
}

export interface InAprobarDespacho {
  readonly Aduana?: string;
  readonly IdDestinacion?: string;
  readonly IdAutorizacionINV: number;
  readonly IdUsuarioDesbloqueo?: string;
}

export interface InAsignarEstadoVUCEA {
  readonly NroTramite: number;
  readonly IdTransaccionTramite: number;
  readonly IdDestinacion?: string;
  readonly Estado?: string;
  readonly ErroresCabeceraVUCEA?: ArrayOfErrorCabeceraVUCEA;
  readonly ErroresItemsVUCEA?: ArrayOfErrorItemVUCEA;
}

export interface InDenegarDespacho {
  readonly Aduana?: string;
  readonly IdDestinacion?: string;
  readonly IdUsuarioDenegacion?: string;
  readonly MotivoDenegacion?: string;
}

export interface Item {
  readonly NroItem: number;
  readonly PosicionArancelaria?: string;
  readonly CodigoUnidadDeclarada?: string;
  readonly CantidadUnidadDeclarada: number;
  readonly CodigoUnidadEstadistica?: string;
  readonly CantidadUnidadEstadistica: number;
  readonly Peso: number;
  readonly CodigoOrigenMercaderia?: string;
  readonly CodigoPaisDestinoMercaderia?: string;
  readonly CodigoMedioTransporte?: string;
  readonly CondicionVenta?: string;
  readonly Divisa?: string;
  readonly FobDivisa: number;
  readonly FobDolares: number;
  readonly InvBodegaOpc?: string;
  readonly InvVarietalOpc?: string;
  readonly InvDengeogOpc?: string;
  readonly InvCodProdOpc?: string;
  readonly InvEnvasesOpc?: string;
  readonly InvCuitMovin?: string;
  readonly InvCuitAlco?: string;
  readonly InvPaisDestino?: string;
  readonly InvNroAnalisis?: string;
  readonly InvOtrosCertExt?: string;
  readonly InvCantEmbSecu?: string;
  readonly InvVolumenAbs?: string;
  readonly ExpoNoTitOnero?: string;
  readonly MuestraExpo?: string;
  readonly SustituExp?: string;
  readonly CantidadMosto: number;
  readonly SubItems?: ArrayOfSubItem;
}

export interface ItemVUCEA {
  readonly NroItem: number;
  readonly Campos?: ArrayOfCampo;
}

export interface Oficializacion {
  readonly AduanaSalida?: string;
  readonly IdDestinacion?: string;
  readonly FechaOficializacion: string;
  readonly CuitExportador?: string;
  readonly RazonSocial?: string;
  readonly InvTransacExpo?: string;
  readonly Items?: ArrayOfItem;
  readonly Terceros?: ArrayOfTercero;
}

export interface PostEmbarque {
  readonly Aduana?: string;
  readonly IdDestinacion?: string;
  readonly FechaOficializacionOriginal: string;
  readonly FechaOficializacionPostEmbarque: string;
  readonly FechaPresentacionPostEmabarque: string;
  readonly FechaCumplido: string;
  readonly Items?: ArrayOfItem;
  readonly Terceros?: ArrayOfTercero;
}

export interface Recibo {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly DescAdicErr?: string;
}

export interface Rectificacion {
  readonly AduanaSalida?: string;
  readonly IdDestinacion?: string;
  readonly FechaOficializacion: string;
  readonly CuitExportador?: string;
  readonly RazonSocial?: string;
  readonly InvTransacExpo?: string;
  readonly Items?: ArrayOfItem;
  readonly Terceros?: ArrayOfTercero;
}

export interface RectificacionPaisDestino {
  readonly IdDestinacion?: string;
  readonly Item: number;
  readonly CodigoPais?: string;
  readonly FechaRectificacion: string;
}

export interface Reversion {
  readonly IdDestinacion?: string;
  readonly FechaReversion: string;
}

export interface RtaAprobarDespacho {
  readonly Recibo?: Recibo;
  readonly NroSecuencia: number;
}

export interface RtaDespachosPendientes {
  readonly Recibo?: Recibo;
  readonly Oficializaciones?: ArrayOfOficializacion;
  readonly SinDiferencias?: ArrayOfDespachoSinDiferencia;
  readonly PostEmbarques?: ArrayOfPostEmbarque;
  readonly Reversiones?: ArrayOfReversion;
  readonly Anulaciones?: ArrayOfAnulacion;
  readonly Rectificaciones?: ArrayOfRectificacion;
  readonly RectificacionesPaisDestino?: ArrayOfRectificacionPaisDestino;
  readonly CantidadOficializaciones: number;
  readonly CantidadSinDiferencias: number;
  readonly CantidadPostEmbarques: number;
  readonly CantidadReversiones: number;
  readonly CantidadAnulaciones: number;
  readonly CantidadRectificaciones: number;
  readonly CantidadRectificacionesPaisDestino: number;
  readonly CantidadTotal: number;
}

export interface RtaIdTransaccionDespacho {
  readonly Recibo?: Recibo;
  readonly IdTransaccion?: string;
  readonly IdVuce?: string;
}

export interface RtaVUCEAPendientes {
  readonly Recibo?: Recibo;
  readonly FormulariosVUCEA?: ArrayOfFormularioVUCEA;
  readonly CantidadFormulariosVUCEA: number;
}

export interface SubItem {
  readonly NroSubItem: number;
  readonly CodigoUnidadMedidaDeclarada?: string;
  readonly CantidadUnidadDeclarada: number;
  readonly CodigoUnidadEstadistica?: string;
  readonly CantidadUnidadEstadistica: number;
  readonly FobDivisa: number;
  readonly FobDolares: number;
  readonly SufijosValor?: string;
}

export interface Tercero {
  readonly TipoDocumento?: string;
  readonly NroDocuemnto?: string;
  readonly RazonSocial?: string;
  readonly Domicilio?: string;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: despachos que aprueba el INV. */
export interface Service_wgesinv {
  /** Aprobacion del desbloqueo del despacho. */
  readonly AprobarDespacho: Write<
    Omit<AprobarDespacho, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    AprobarDespachoResponse
  >;
  /** Denegación del Desbloqueo del despacho. */
  readonly DenegarDespacho: Write<
    Omit<DenegarDespacho, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    DenegarDespachoResponse
  >;
  /** Asignar estado del Formulario VUCEA. */
  readonly AsignarEstadoVUCEA: Write<
    Omit<AsignarEstadoVUCEA, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    AsignarEstadoVUCEAResponse
  >;
  /** Consulta de Formularios VUCEA Pendientes. Trae lo que tiene novedades sin transmitir. El manual no aclara si después de contestar las da por transmitidas, así que cuenta como escritura: guardá la respuesta. */
  readonly ConsultaVUCEAPendientes: Write<
    Omit<ConsultaVUCEAPendientes, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaVUCEAPendientesResponse
  >;
  /** Consulta Id Transaccion de un Despacho. */
  readonly ConsultaIdTransaccionDespacho: Query<
    Omit<ConsultaIdTransaccionDespacho, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaIdTransaccionDespachoResponse
  >;
  /** Consulta de Despachos Pendientes. Trae lo que tiene novedades sin transmitir. El manual no aclara si después de contestar las da por transmitidas, así que cuenta como escritura: guardá la respuesta. */
  readonly ConsultaDespachosPendientes: Write<
    Omit<ConsultaDespachosPendientes, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaDespachosPendientesResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
