// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AceptarEmisionDGRequest {
  readonly auth: Auth;
  readonly solicitud: AceptarEmisionDGSolicitud;
}

export interface AceptarEmisionDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface AceptarEmisionDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
}

export interface AceptarEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: AceptarEmisionDestinoDGSolicitud;
}

export interface AceptarEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface AceptarEmisionDestinoDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cuitDestino: number;
  readonly cartaPorte: CartaPorte;
}

export interface AnularCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: AnularCPEEmisionDestinoDGSolicitud;
}

export interface AnularCPEEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface AnularCPEEmisionDestinoDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly cuitDestino: number;
  readonly anulacionMotivo?: number;
  readonly anulacionObservaciones?: string;
}

export interface AnularCPERequest {
  readonly auth: Auth;
  readonly solicitud: AnularCPESolicitud;
}

export interface AnularCPEResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface AnularCPESolicitud {
  readonly cartaPorte: CartaPorte;
  readonly anulacionMotivo?: number;
  readonly anulacionObservaciones?: string;
}

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutorizarAutomotorDGSolicitud {
  readonly cabecera: CabeceraAutomotorDGSolicitud;
  readonly origen: OrigenAutomotorDGSolicitud;
  readonly intervinientes?: IntervinientesAutomotorDGSolicitud;
  readonly datosCarga: DatosCargaAutomotorDGSolicitud;
  readonly destino: DestinoAutomotorDGSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorDGSolicitud;
  readonly observaciones?: string;
}

export interface AutorizarAutomotorSolicitud {
  readonly cabecera: CabeceraAutomotorSolicitud;
  readonly origen: OrigenAutomotorSolicitud;
  readonly correspondeRetiroProductor: boolean;
  readonly esSolicitanteCampo: boolean;
  readonly retiroProductor?: RetiroProductorSolicitud;
  readonly intervinientes?: IntervinientesSolicitud;
  readonly datosCarga: DatosCargaAutomotorSolicitud;
  readonly destino: DestinoSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorSolicitud;
  readonly observaciones?: string;
}

export interface AutorizarCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarAutomotorDGSolicitud;
}

export interface AutorizarCPEAutomotorDGResponse {
  readonly respuesta: DetalleAutomotorDGRespuesta;
}

export interface AutorizarCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarAutomotorSolicitud;
}

export interface AutorizarCPEAutomotorResponse {
  readonly respuesta: DetalleAutomotorRespuesta;
}

export interface AutorizarCPEDuctosDGRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarDuctosDGSolicitud;
}

export interface AutorizarCPEDuctosDGResponse {
  readonly respuesta: DetalleDuctosDGRespuesta;
}

export interface AutorizarCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarEmisionDestinoDGSolicitud;
}

export interface AutorizarCPEEmisionDestinoDGResponse {
  readonly respuesta: DetalleEmisionDestinoDGRespuesta;
}

export interface AutorizarCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarFerroviariaDGSolicitud;
}

export interface AutorizarCPEFerroviariaDGResponse {
  readonly respuesta: DetalleFerroviariaDGRespuesta;
}

export interface AutorizarCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: AutorizarFerroviariaSolicitud;
}

export interface AutorizarCPEFerroviariaResponse {
  readonly respuesta: DetalleFerroviariaRespuesta;
}

export interface AutorizarDuctosDGSolicitud {
  readonly cabecera: CabeceraDuctosDGSolicitud;
  readonly origen: OrigenDuctosDGSolicitud;
  readonly intervinientes: IntervinientesDuctosDGSolicitud;
  readonly datosCarga: DatosCargaDuctosDGSolicitud;
  readonly destino: DestinoDuctosDGSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly observaciones?: string;
}

export interface AutorizarEmisionDestinoDGSolicitud {
  readonly cabecera: CabeceraAutomotorDGSolicitud;
  readonly origen: OrigenEmisionDestinoDGSolicitud;
  readonly intervinientes?: IntervinientesAutomotorDGSolicitud;
  readonly datosCarga: DatosCargaAutomotorDGSolicitud;
  readonly destino: DestinoEmisionDestinoDGSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorDGSolicitud;
  readonly observaciones?: string;
}

export interface AutorizarFerroviariaDGSolicitud {
  readonly cabecera: CabeceraFerroviariaDGSolicitud;
  readonly origen: OrigenFerroviariaDGSolicitud;
  readonly intervinientes?: IntervinientesFerroviariaDGSolicitud;
  readonly datosCarga: DatosCargaFerroviariaDGSolicitud;
  readonly destino: DestinoFerroviariaDGSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly transporte: TransporteFerroviariaDGSolicitud;
  readonly observaciones?: string;
}

export interface AutorizarFerroviariaSolicitud {
  readonly cabecera: CabeceraSolicitud;
  readonly correspondeRetiroProductor: boolean;
  readonly retiroProductor?: RetiroProductorSolicitud;
  readonly intervinientes?: IntervinientesSolicitud;
  readonly datosCarga: DatosCargaFerroviariaSolicitud;
  readonly destino: DestinoSolicitud;
  readonly destinatario: DestinatarioSolicitud;
  readonly transporte: TransporteFerroviariaSolicitud;
  readonly observaciones?: string;
}

export interface CPEDGPendienteActivacionRespuesta {
  readonly tipoCartaPorte?: number;
  readonly sucursal?: number;
  readonly nroOrden?: number;
  readonly cuitSolicitante?: number;
  readonly fechaPartida?: string;
}

export interface CPEEmitidasDestinoDGRespuesta {
  readonly tipoCartaPorte?: number;
  readonly sucursal?: number;
  readonly nroOrden?: number;
  readonly cuitSolicitante?: number;
  readonly fechaPartida?: string;
}

export interface CPEResumenRespuesta {
  readonly tipoCartaPorte?: number;
  readonly nroCTG?: number;
  readonly fechaPartida?: string;
  readonly estado?: string;
  readonly fechaUltimaModificacion?: string;
}

export interface CabeceraAutomotorDGSolicitud {
  readonly tipoCP: number;
  readonly sucursal: number;
  readonly nroOrden: number;
}

export interface CabeceraAutomotorSolicitud {
  readonly tipoCP: number;
  readonly cuitSolicitante: number;
  readonly sucursal: number;
  readonly nroOrden: number;
}

export interface CabeceraDuctosDGSolicitud {
  readonly sucursal: number;
  readonly nroOrden: number;
}

export interface CabeceraFerroviariaDGSolicitud {
  readonly sucursal: number;
  readonly nroOrden: number;
}

export interface CabeceraRespuesta {
  readonly tipoCartaPorte?: number;
  readonly sucursal?: number;
  readonly nroOrden?: number;
  readonly nroCTG?: number;
  readonly fechaEmision?: string;
  readonly estado?: string;
  readonly fechaInicioEstado?: string;
  readonly fechaVencimiento?: string;
  readonly observaciones?: string;
  readonly anulacionMotivo?: number;
  readonly anulacionObservaciones?: string;
}

export interface CabeceraSolicitud {
  readonly sucursal: number;
  readonly nroOrden: number;
  readonly planta: number;
}

export interface CartaPorte {
  readonly tipoCPE: number;
  readonly sucursal: number;
  readonly nroOrden: number;
}

export interface CartaPorteFerroviariaResumenRespuesta {
  readonly fecha?: string;
  readonly cuitTransportista?: number;
  readonly cuitTransportistaTramo2?: number;
  readonly nroOperativo?: number;
  readonly cartaPorte?: readonly ConsultaOperativoCPEFerroviariaRespuesta[];
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface CartaPorteRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface CerrarContingenciaCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: CerrarContingenciaEmisionDestinoDGSolicitud;
}

export interface CerrarContingenciaCPEEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface CerrarContingenciaCPERequest {
  readonly auth: Auth;
  readonly solicitud: CerrarContingenciaFerroviariaSolicitud;
}

export interface CerrarContingenciaCPEResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface CerrarContingenciaEmisionDestinoDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly cuitDestino: number;
  readonly concepto: string;
  readonly reactivacionDestino?: ReactivacionDestinoFerroviariaSolicitud;
  readonly motivoDesactivacionCP?: DesactivacionSolicitud;
}

export interface CerrarContingenciaFerroviariaSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly concepto: string;
  readonly reactivacionDestino?: ReactivacionDestinoFerroviariaSolicitud;
  readonly motivoDesactivacionCP?: DesactivacionSolicitud;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionGrano {
  readonly codigo: string;
  readonly descripcion: string;
  readonly grano: number;
}

export interface ConfirmacionAutomotorDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly pesoBrutoDescarga: number;
  readonly pesoTaraDescarga: number;
}

export interface ConfirmacionAutomotorSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly intervinientes?: IntervConfirmacionAutomotorSolicitud;
  readonly pesoBrutoDescarga: number;
  readonly pesoTaraDescarga: number;
}

export interface ConfirmacionDefinitivaCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmacionAutomotorDGSolicitud;
}

export interface ConfirmacionDefinitivaCPEAutomotorDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmacionDefinitivaCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmacionAutomotorSolicitud;
}

export interface ConfirmacionDefinitivaCPEAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmacionDefinitivaCPEDuctosDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmacionDuctosDGSolicitud;
}

export interface ConfirmacionDefinitivaCPEDuctosDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmacionDefinitivaCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmacionFerroviariaDGSolicitud;
}

export interface ConfirmacionDefinitivaCPEFerroviariaDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmacionDefinitivaCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmacionFerroviariaSolicitud;
}

export interface ConfirmacionDefinitivaCPEFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmacionDuctosDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly pesoBrutoDescarga: number;
}

export interface ConfirmacionFerroviariaDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly pesoBrutoDescarga: number;
  readonly pesoTaraDescarga: number;
  readonly ramalDescarga: Ramal;
}

export interface ConfirmacionFerroviariaSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly intervinientes?: IntervConfirmacionFerroviariaSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly pesoBrutoDescarga: number;
  readonly pesoTaraDescarga: number;
  readonly ramalDescarga: Ramal;
}

export interface ConfirmarArriboCPERequest {
  readonly auth: Auth;
  readonly solicitud: ConfirmarArriboSolicitud;
}

export interface ConfirmarArriboCPEResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface ConfirmarArriboSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
}

export interface ConsultaCPEFerroviariaPorNroOperativoRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultaCPEFerroviariaPorNroOperativoSolicitud;
}

export interface ConsultaCPEFerroviariaPorNroOperativoResponse {
  readonly respuesta: CartaPorteFerroviariaResumenRespuesta;
}

export interface ConsultaCPEFerroviariaPorNroOperativoSolicitud {
  readonly nroOperativo: number;
}

export interface ConsultaOperativoCPEFerroviariaRespuesta {
  readonly nroCTG?: number;
  readonly nroVagon?: string;
  readonly grano?: number;
  readonly nroPrecinto?: readonly string[];
  readonly pesoBruto?: number;
  readonly pesoTara?: number;
}

export interface ConsultarAutomotorDGSolicitud {
  readonly cartaPorte?: CartaPorte;
  readonly cuitSolicitante?: number;
  readonly cuitTitularPlanta?: number;
  readonly nroCTG?: number;
}

export interface ConsultarAutomotorSolicitud {
  readonly cuitSolicitante?: number;
  readonly cartaPorte?: CartaPorte;
  readonly nroCTG?: number;
}

export interface ConsultarCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarAutomotorDGSolicitud;
}

export interface ConsultarCPEAutomotorDGResponse {
  readonly respuesta: DetalleAutomotorDGRespuesta;
}

export interface ConsultarCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarAutomotorSolicitud;
}

export interface ConsultarCPEAutomotorResponse {
  readonly respuesta: DetalleAutomotorRespuesta;
}

export interface ConsultarCPEDGPendienteActivacionRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarCPEDGPendienteActivacionSolicitud;
}

export interface ConsultarCPEDGPendienteActivacionResponse {
  readonly respuesta: ConsultarCPEDGPendienteActivacionRespuesta;
}

export interface ConsultarCPEDGPendienteActivacionRespuesta {
  readonly cartaPorte?: readonly CPEDGPendienteActivacionRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCPEDGPendienteActivacionSolicitud {
  readonly planta: number;
}

export interface ConsultarCPEDuctosRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarDuctosSolicitud;
}

export interface ConsultarCPEDuctosResponse {
  readonly respuesta: DetalleDuctosDGRespuesta;
}

export interface ConsultarCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarEmisionDestinoDGSolicitud;
}

export interface ConsultarCPEEmisionDestinoDGResponse {
  readonly respuesta: DetalleEmisionDestinoDGRespuesta;
}

export interface ConsultarCPEEmitidasDestinoDGPendientesActivacionRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarCPEEmitidasDestinoDGPendientesActivacionSolicitud;
}

export interface ConsultarCPEEmitidasDestinoDGPendientesActivacionResponse {
  readonly respuesta: ConsultarCPEEmitidasDestinoDGPendientesActivacionRespuesta;
}

export interface ConsultarCPEEmitidasDestinoDGPendientesActivacionRespuesta {
  readonly cartaPorte?: readonly CPEEmitidasDestinoDGRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCPEEmitidasDestinoDGPendientesActivacionSolicitud {
  readonly planta: number;
}

export interface ConsultarCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarFerroviariaDGSolicitud;
}

export interface ConsultarCPEFerroviariaDGResponse {
  readonly respuesta: DetalleFerroviariaDGRespuesta;
}

export interface ConsultarCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarFerroviariaSolicitud;
}

export interface ConsultarCPEFerroviariaResponse {
  readonly respuesta: DetalleFerroviariaRespuesta;
}

export interface ConsultarCPEPPendientesDeResolucionRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarCPEPPendientesDeResolucionSolicitud;
}

export interface ConsultarCPEPPendientesDeResolucionResponse {
  readonly respuesta: ConsultarCPEPPendientesDeResolucionRespuesta;
}

export interface ConsultarCPEPPendientesDeResolucionRespuesta {
  readonly cartaPorte?: readonly CPEResumenRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCPEPPendientesDeResolucionSolicitud {
  readonly perfil: 'S' | 'D';
  readonly planta?: number;
}

export interface ConsultarCPEPorDestinoRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarCPEPorDestinoSolicitud;
}

export interface ConsultarCPEPorDestinoResponse {
  readonly respuesta: ConsultarCPEPorDestinoRespuesta;
}

export interface ConsultarCPEPorDestinoRespuesta {
  readonly cartaPorte?: readonly CPEResumenRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCPEPorDestinoSolicitud {
  readonly planta: number;
  readonly fechaPartidaDesde: string;
  readonly fechaPartidaHasta: string;
  readonly tipoCartaPorte?: number;
}

export interface ConsultarCategoriasSemillasRequest {
  readonly auth: Auth;
}

export interface ConsultarCategoriasSemillasResponse {
  readonly respuesta: ConsultarCategoriasSemillasRespuesta;
}

export interface ConsultarCategoriasSemillasRespuesta {
  readonly categoria?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarDerivadosGranariosRequest {
  readonly auth: Auth;
}

export interface ConsultarDerivadosGranariosResponse {
  readonly respuesta: ConsultarDerivadosGranariosRespuesta;
}

export interface ConsultarDerivadosGranariosRespuesta {
  readonly derivadoGranario?: readonly DerivadoGranario[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarDomiciliosPorCUITRequest {
  readonly auth: Auth;
  readonly cuit: number;
}

export interface ConsultarDomiciliosPorCUITResponse {
  readonly respuesta: ConsultarDomiciliosPorCUITRespuesta;
}

export interface ConsultarDomiciliosPorCUITRespuesta {
  readonly domicilio?: readonly DomicilioPUCRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarDuctosSolicitud {
  readonly cartaPorte?: CartaPorte;
  readonly cuitSolicitante?: number;
  readonly nroCTG?: number;
}

export interface ConsultarEmisionDestinoDGSolicitud {
  readonly cartaPorte?: CartaPorte;
  readonly cuitSolicitante?: number;
  readonly cuitTitularPlanta?: number;
  readonly nroCTG?: number;
}

export interface ConsultarFerroviariaDGSolicitud {
  readonly cartaPorte?: CartaPorte;
  readonly cuitSolicitante?: number;
  readonly cuitTitularPlanta?: number;
  readonly nroCTG?: number;
}

export interface ConsultarFerroviariaSolicitud {
  readonly cuitSolicitante?: number;
  readonly cartaPorte?: CartaPorte;
  readonly nroCTG?: number;
}

export interface ConsultarLocalidadesPorProvinciaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLocalidadesPorProvinciaSolicitud;
}

export interface ConsultarLocalidadesPorProvinciaResponse {
  readonly respuesta: ConsultarLocalidadesPorProvinciaRespuesta;
}

export interface ConsultarLocalidadesPorProvinciaRespuesta {
  readonly localidad?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarLocalidadesPorProvinciaSolicitud {
  readonly codProvincia: number;
}

export interface ConsultarLocalidadesProductorRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLocalidadesProductorSolicitud;
}

export interface ConsultarLocalidadesProductorResponse {
  readonly respuesta: ConsultarLocalidadesProductorRespuesta;
}

export interface ConsultarLocalidadesProductorRespuesta {
  readonly localidad?: readonly LocalidadProductor[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarLocalidadesProductorSolicitud {
  readonly cuit: number;
}

export interface ConsultarPlantasDGRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarPlantasDGSolicitud;
}

export interface ConsultarPlantasDGResponse {
  readonly respuesta: ConsultarPlantasDGRespuesta;
}

export interface ConsultarPlantasDGRespuesta {
  readonly planta?: readonly PlantaDGResponse[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarPlantasDGSolicitud {
  readonly cuit: number;
}

export interface ConsultarPlantasRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarPlantasSolicitud;
}

export interface ConsultarPlantasResponse {
  readonly respuesta: ConsultarPlantasRespuesta;
}

export interface ConsultarPlantasRespuesta {
  readonly planta?: readonly PlantaResponse[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarPlantasSolicitud {
  readonly cuit: number;
}

export interface ConsultarProvinciasRequest {
  readonly auth: Auth;
}

export interface ConsultarProvinciasResponse {
  readonly respuesta: ConsultarProvinciasRespuesta;
}

export interface ConsultarProvinciasRespuesta {
  readonly provincia?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarRenspaRequest {
  readonly auth: Auth;
  readonly cuit: number;
  readonly codProvincia: number;
}

export interface ConsultarRenspaResponse {
  readonly respuesta: ConsultarRenspaRespuesta;
}

export interface ConsultarRenspaRespuesta {
  readonly renspa?: readonly Renspa[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarTiposEmbalajeRequest {
  readonly auth: Auth;
}

export interface ConsultarTiposEmbalajeResponse {
  readonly respuesta: ConsultarTiposEmbalajeRespuesta;
}

export interface ConsultarTiposEmbalajeRespuesta {
  readonly tipoEmbalaje?: readonly TipoEmbalajeUnidadMedida[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarTiposGranoRequest {
  readonly auth: Auth;
}

export interface ConsultarTiposGranoResponse {
  readonly respuesta: ConsultarTiposGranoRespuesta;
}

export interface ConsultarTiposGranoRespuesta {
  readonly grano?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarUltNroOrdenRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarUltNroOrdenSolicitud;
}

export interface ConsultarUltNroOrdenResponse {
  readonly respuesta: ConsultarUltNroOrdenRespuesta;
}

export interface ConsultarUltNroOrdenRespuesta {
  readonly nroOrden?: number;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarUltNroOrdenSolicitud {
  readonly sucursal: number;
  readonly tipoCPE: number;
}

export interface ConsultarUnidadesMedidaRequest {
  readonly auth: Auth;
}

export interface ConsultarUnidadesMedidaResponse {
  readonly respuesta: ConsultarUnidadesMedidaRespuesta;
}

export interface ConsultarUnidadesMedidaRespuesta {
  readonly unidadMedida?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarVariedadesSemillasRequest {
  readonly auth: Auth;
  readonly codGrano?: number;
}

export interface ConsultarVariedadesSemillasResponse {
  readonly respuesta: ConsultarVariedadesSemillasRespuesta;
}

export interface ConsultarVariedadesSemillasRespuesta {
  readonly variedad?: readonly CodigoDescripcionGrano[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface Coordenada {
  readonly grados?: string;
  readonly minutos?: string;
  readonly segundos?: string;
  readonly coordenada?: string;
}

export interface CoordenadasGPS {
  readonly latitud?: Coordenada;
  readonly longitud?: Coordenada;
  readonly ubicacionGeoreferencial?: string;
}

export interface CoordenadasGPSRespuesta {
  readonly latitud?: string;
  readonly longitud?: string;
  readonly ubicacionGeoreferencial?: string;
}

export interface CoordenadasGPSSolicitud {
  readonly latitud: GMS;
  readonly longitud: GMS;
  readonly ubicacionGeoreferencial?: string;
}

export interface DatosCargaAutomotorDGRespuesta {
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly pesoBruto?: number;
  readonly pesoTara?: number;
  readonly pesoBrutoDescarga?: number;
  readonly pesoTaraDescarga?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida?: number;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaAutomotorDGSolicitud {
  readonly codGrano: number;
  readonly codDerivadoGranario: number;
  readonly pesoBruto: number;
  readonly pesoTara: number;
  readonly tipoEmbalaje: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida: number;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaAutomotorRespuesta {
  readonly codGrano?: number;
  readonly semilla?: Semilla;
  readonly pesoBruto?: number;
  readonly pesoTara?: number;
  readonly cosecha?: number;
  readonly pesoBrutoDescarga?: number;
  readonly pesoTaraDescarga?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida?: number;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly lote?: string;
}

export interface DatosCargaAutomotorSolicitud {
  readonly codGrano: number;
  readonly cosecha: number;
  readonly semilla?: Semilla;
  readonly pesoBruto: number;
  readonly pesoTara: number;
}

export interface DatosCargaDuctosDGRespuesta {
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly cosecha?: number;
  readonly pesoBrutoDescarga?: number;
  readonly pesoTaraDescarga?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida?: number;
  readonly pesoBruto?: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaDuctosDGSolicitud {
  readonly codGrano: number;
  readonly codDerivadoGranario: number;
  readonly pesoBruto: number;
  readonly tipoEmbalaje: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaFerroviariaDGSolicitud {
  readonly codGrano: number;
  readonly codDerivadoGranario: number;
  readonly pesoBruto: number;
  readonly pesoTara: number;
  readonly tipoEmbalaje: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida: number;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaFerroviariaRespuesta {
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly cosecha?: number;
  readonly pesoBruto?: number;
  readonly pesoTara?: number;
  readonly pesoBrutoDescarga?: number;
  readonly pesoTaraDescarga?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly unidadMedida?: number;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly lote?: string;
  readonly fechaLote?: string;
}

export interface DatosCargaFerroviariaSolicitud {
  readonly codGrano: number;
  readonly cosecha: number;
  readonly pesoBruto: number;
  readonly pesoTara: number;
}

export interface DerivadoGranario {
  readonly granoPadre: number;
  readonly granoPadreDescripcion: string;
  readonly codigo: number;
  readonly descripcion: string;
}

export interface DesactivacionSolicitud {
  readonly concepto: string;
  readonly descripcion?: string;
}

export interface DescargadoDestinoCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: DescargadoDestinoCPEEmisionDestinoDGSolicitud;
}

export interface DescargadoDestinoCPEEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DescargadoDestinoCPEEmisionDestinoDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cuitDestino: number;
  readonly cartaPorte: CartaPorte;
}

export interface DescargadoDestinoCPERequest {
  readonly auth: Auth;
  readonly solicitud: DescargadoDestinoCPESolicitud;
}

export interface DescargadoDestinoCPEResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DescargadoDestinoCPESolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
}

export interface DestinatarioRespuesta {
  readonly cuit?: number;
}

export interface DestinatarioSolicitud {
  readonly cuit: number;
}

export interface DestinoAutomotorDGSolicitud {
  readonly cuit: number;
  readonly planta?: number;
  readonly domicilioDestino: DomicilioPUC;
}

export interface DestinoDuctosDGRespuesta {
  readonly cuit?: number;
  readonly codProvincia?: number;
  readonly codLocalidad?: number;
  readonly planta?: number;
  readonly domicilioDestino?: string;
  readonly fechaHoraInicioEnvio?: string;
  readonly fechaHoraFinEnvio?: string;
}

export interface DestinoDuctosDGSolicitud {
  readonly cuit: number;
  readonly planta: number;
  readonly domicilioDestino: DomicilioPUC;
  readonly fechaHoraInicioEnvio: string;
  readonly fechaHoraFinEnvio: string;
}

export interface DestinoEmisionDestinoDGSolicitud {
  readonly cuit: number;
  readonly planta: number;
  readonly domicilioDestino: DomicilioPUC;
}

export interface DestinoEmisionDestinoRespuesta {
  readonly cuit?: number;
  readonly planta?: number;
  readonly domicilioDestino?: string;
  readonly cuitTitularPlanta?: number;
}

export interface DestinoFerroviariaDGSolicitud {
  readonly cuit: number;
  readonly planta: number;
  readonly domicilioDestino: DomicilioPUC;
}

export interface DestinoRespuesta {
  readonly cuit?: number;
  readonly codProvincia?: number;
  readonly codLocalidad?: number;
  readonly planta?: number;
  readonly plantaObservaciones?: string;
  readonly domicilioDestino?: string;
}

export interface DestinoSolicitud {
  readonly cuit: number;
  readonly esDestinoCampo: boolean;
  readonly codProvincia: number;
  readonly codLocalidad: number;
  readonly planta?: number;
}

export interface DesvioAutomotorDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly destino: DesvioDestinoAutomotorDGSolicitud;
  readonly transporte: TransporteAutomotorModificaDGSolicitud;
}

export interface DesvioAutomotorSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly destino: DesvioDestinoAutomotorSolicitud;
  readonly transporte: TransporteAutomotorModificaSolicitud;
}

export interface DesvioCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: DesvioAutomotorDGSolicitud;
}

export interface DesvioCPEAutomotorDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DesvioCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: DesvioAutomotorSolicitud;
}

export interface DesvioCPEAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DesvioCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: DesvioFerroviariaDGSolicitud;
}

export interface DesvioCPEFerroviariaDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DesvioCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: DesvioFerroviariaSolicitud;
}

export interface DesvioCPEFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface DesvioDestinoAutomotorDGSolicitud {
  readonly cuit: number;
  readonly planta?: number;
  readonly domicilioDestino: DomicilioPUC;
}

export interface DesvioDestinoAutomotorSolicitud {
  readonly cuit: number;
  readonly codProvincia: number;
  readonly codLocalidad: number;
  readonly planta: number;
  readonly esDestinoCampo: boolean;
}

export interface DesvioDestinoFerroviariaDGSolicitud {
  readonly cuit: number;
  readonly planta: number;
  readonly domicilioDestino: DomicilioPUC;
}

export interface DesvioDestinoFerroviariaSolicitud {
  readonly cuit: number;
  readonly codProvincia: number;
  readonly codLocalidad: number;
  readonly planta: number;
}

export interface DesvioFerroviariaDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly destino: DesvioDestinoFerroviariaDGSolicitud;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
}

export interface DesvioFerroviariaSolicitud {
  readonly cuitSolicitante?: number;
  readonly cartaPorte: CartaPorte;
  readonly destino: DesvioDestinoFerroviariaSolicitud;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
}

export interface DetalleAutomotorDGRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenAutomotorDGRespuesta;
  readonly intervinientes?: IntervinientesAutomotorDGRespuesta;
  readonly datosCarga?: DatosCargaAutomotorDGRespuesta;
  readonly destino?: DestinoRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly transporte?: TransporteAutomotorDGRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DetalleAutomotorRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenAutomotorRespuesta;
  readonly correspondeRetiroProductor?: boolean;
  readonly retiroProductor?: RetiroProductorRespuesta;
  readonly intervinientes?: IntervinientesAutomotorRespuesta;
  readonly datosCarga?: DatosCargaAutomotorRespuesta;
  readonly destino?: DestinoRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly transporte?: TransporteAutomotorRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DetalleContingenciaSolicitud {
  readonly concepto: string;
  readonly descripcion?: string;
}

export interface DetalleDuctosDGRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenDuctosDGRespuesta;
  readonly intervinientes?: IntervinientesDuctosDGRespuesta;
  readonly datosCarga?: DatosCargaDuctosDGRespuesta;
  readonly destino?: DestinoDuctosDGRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DetalleEmisionDestinoDGRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenEmisionDestinoDGRespuesta;
  readonly intervinientes?: IntervinientesAutomotorDGRespuesta;
  readonly datosCarga?: DatosCargaAutomotorDGRespuesta;
  readonly destino?: DestinoEmisionDestinoRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly transporte?: TransporteAutomotorDGRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DetalleFerroviariaDGRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenFerroviariaRespuesta;
  readonly intervinientes?: IntervinientesFerroviariaRespuesta;
  readonly datosCarga?: DatosCargaFerroviariaRespuesta;
  readonly destino?: DestinoRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly transporte?: TransporteFerroviariaRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DetalleFerroviariaRespuesta {
  readonly cabecera?: CabeceraRespuesta;
  readonly origen?: OrigenFerroviariaRespuesta;
  readonly correspondeRetiroProductor?: boolean;
  readonly retiroProductor?: RetiroProductorRespuesta;
  readonly intervinientes?: IntervinientesFerroviariaRespuesta;
  readonly datosCarga?: DatosCargaFerroviariaRespuesta;
  readonly destino?: DestinoRespuesta;
  readonly destinatario?: DestinatarioRespuesta;
  readonly transporte?: TransporteFerroviariaRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface DomicilioPUC {
  readonly tipo: number;
  readonly orden: number;
}

export interface DomicilioPUCRespuesta {
  readonly tipo: number;
  readonly orden: number;
  readonly descripcion: string;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EditarActivaAutomotorSolicitud {
  readonly nroCTG: number;
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitDestinatario: number;
  readonly cuitChofer: number;
  readonly cuitTransportista: number;
  readonly destino: DestinoSolicitud;
  readonly cosecha?: number;
  readonly pesoBruto: number;
  readonly codGrano: number;
  readonly dominio?: readonly string[];
  readonly kmRecorrer?: number;
  readonly tarifa?: number;
  readonly observaciones?: string;
}

export interface EditarActivaDGAutomotorSolicitud {
  readonly nroCTG: number;
  readonly cuitTransportista?: number;
  readonly cuitChofer?: number;
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly unidadMedida?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly intervinientes?: IntervinientesAutomotorDGSolicitud;
  readonly destino?: DestinoAutomotorDGSolicitud;
  readonly cuitDestinatario?: number;
  readonly tarifa?: number;
  readonly cuitPagadorFlete: number;
  readonly cuitIntermediarioFlete?: number;
  readonly kmRecorrer: number;
  readonly pesoBruto?: number;
  readonly dominio?: readonly string[];
  readonly observaciones?: string;
}

export interface EditarActivaDGDuctosSolicitud {
  readonly nroCTG: number;
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly unidadMedida?: number;
  readonly tipoEmbalaje?: number;
  readonly intervinientes?: IntervinientesDuctosDGModificacionActivaSolicitud;
  readonly cuitDestinatario?: number;
  readonly observaciones?: string;
}

export interface EditarActivaDGFerroviariaSolicitud {
  readonly nroCTG: number;
  readonly cuitTransportista?: number;
  readonly cuitConductor?: number;
  readonly cuitTransportistaTramo2?: number;
  readonly cuitConductorTramo2?: number;
  readonly nroVagon?: number;
  readonly nroPrecinto: readonly string[];
  readonly nroOperativo: number;
  readonly ramal: Ramal;
  readonly codGrano?: number;
  readonly codDerivadoGranario?: number;
  readonly unidadMedida?: number;
  readonly tipoEmbalaje?: number;
  readonly otroEmbalaje?: string;
  readonly cantidadUnidades?: number;
  readonly kgLitroM3?: number;
  readonly intervinientes?: IntervinientesFerroviariaDGSolicitud;
  readonly cuitDestinatario?: number;
  readonly destino?: DestinoFerroviariaDGSolicitud;
  readonly tarifa?: number;
  readonly cuitPagadorFlete: number;
  readonly cuitIntermediarioFlete?: number;
  readonly kmRecorrer: number;
  readonly pesoBruto?: number;
  readonly observaciones?: string;
}

export interface EditarActivaFerroviariaSolicitud {
  readonly nroCTG: number;
  readonly cuitDestinatario?: number;
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitTransportista?: number;
  readonly destino?: DestinoSolicitud;
  readonly nroVagon?: number;
  readonly pesoBruto: number;
  readonly codGrano: number;
}

export interface EditarCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: EditarActivaAutomotorSolicitud;
}

export interface EditarCPEAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaAutomotorDgRequest {
  readonly auth: Auth;
  readonly solicitud: EditarCPEConfirmadaAutomotorDgSolicitud;
}

export interface EditarCPEConfirmadaAutomotorDgResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaAutomotorDgSolicitud {
  readonly nroCTG: number;
  readonly intervinientes?: IntervEditarConfirmadaAutomotorDgSolicitud;
  readonly observaciones?: string;
}

export interface EditarCPEConfirmadaAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: EditarCPEConfirmadaAutomotorSolicitud;
}

export interface EditarCPEConfirmadaAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaAutomotorSolicitud {
  readonly nroCTG: number;
  readonly intervinientes: IntervEditarConfirmadaAutomotorSolicitud;
}

export interface EditarCPEConfirmadaDuctosRequest {
  readonly auth: Auth;
  readonly solicitud: EditarCPEConfirmadaDuctosSolicitud;
}

export interface EditarCPEConfirmadaDuctosResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaDuctosSolicitud {
  readonly nroCTG: number;
  readonly intervinientes?: IntervEditarConfirmadaAutomotorDgSolicitud;
  readonly observaciones?: string;
}

export interface EditarCPEConfirmadaFerroviariaDgRequest {
  readonly auth: Auth;
  readonly solicitud: EditarCPEConfirmadaFerroviariaDgSolicitud;
}

export interface EditarCPEConfirmadaFerroviariaDgResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaFerroviariaDgSolicitud {
  readonly nroCTG: number;
  readonly intervinientes?: IntervEditarConfirmadaFerroviariaDgSolicitud;
  readonly observaciones?: string;
}

export interface EditarCPEConfirmadaFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: EditarCPEConfirmadaFerroviariaSolicitud;
}

export interface EditarCPEConfirmadaFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEConfirmadaFerroviariaSolicitud {
  readonly nroCTG: number;
  readonly intervinientes: IntervEditarConfirmadaFerroviariaSolicitud;
}

export interface EditarCPEDGAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: EditarActivaDGAutomotorSolicitud;
}

export interface EditarCPEDGAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEDGDuctosRequest {
  readonly auth: Auth;
  readonly solicitud: EditarActivaDGDuctosSolicitud;
}

export interface EditarCPEDGDuctosResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEDGFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: EditarActivaDGFerroviariaSolicitud;
}

export interface EditarCPEDGFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface EditarCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: EditarActivaFerroviariaSolicitud;
}

export interface EditarCPEFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
}

export interface GMS {
  readonly grados: string;
  readonly minutos: string;
  readonly segundos: string;
}

export interface InformarContingenciaEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: InformarContingenciaEmisionDestinoDGSolicitud;
}

export interface InformarContingenciaEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface InformarContingenciaEmisionDestinoDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly cuitDestino: number;
  readonly contingencia: DetalleContingenciaSolicitud;
}

export interface InformarContingenciaRequest {
  readonly auth: Auth;
  readonly solicitud: InformarContingenciaSolicitud;
}

export interface InformarContingenciaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface InformarContingenciaSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly contingencia: DetalleContingenciaSolicitud;
}

export interface IntervConfirmacionAutomotorSolicitud {
  readonly cuitRepresentanteRecibidor?: number;
}

export interface IntervConfirmacionFerroviariaSolicitud {
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRepresentanteRecibidor?: number;
}

export interface IntervEditarConfirmadaAutomotorDgSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervEditarConfirmadaAutomotorSolicitud {
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialProductor?: number;
}

export interface IntervEditarConfirmadaFerroviariaDgSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervEditarConfirmadaFerroviariaSolicitud {
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialProductor?: number;
}

export interface IntervinientesAutomotorDGRespuesta {
  readonly cuitRemitenteComercial?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesAutomotorDGSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesAutomotorRespuesta {
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRepresentanteEntregador?: number;
  readonly cuitRepresentanteRecibidor?: number;
}

export interface IntervinientesDuctosDGModificacionActivaSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesDuctosDGRespuesta {
  readonly cuitRemitenteComercial?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesDuctosDGSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesFerroviariaDGSolicitud {
  readonly cuitRemitenteComercial?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
  readonly cuitMercadoATermino?: number;
}

export interface IntervinientesFerroviariaRespuesta {
  readonly cuitRemitenteComercial?: number;
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRepresentanteEntregador?: number;
  readonly cuitRepresentanteRecibidor?: number;
  readonly cuitComisionista?: number;
  readonly cuitCorredor?: number;
}

export interface IntervinientesSolicitud {
  readonly cuitRemitenteComercialVentaPrimaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria?: number;
  readonly cuitRemitenteComercialVentaSecundaria2?: number;
  readonly cuitMercadoATermino?: number;
  readonly cuitCorredorVentaPrimaria?: number;
  readonly cuitCorredorVentaSecundaria?: number;
  readonly cuitRepresentanteEntregador?: number;
  readonly cuitRepresentanteRecibidor?: number;
}

export interface LocalidadProductor {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly coordenadas?: readonly CoordenadasGPS[];
}

export interface Metadata {
  readonly servidor?: string;
  readonly fechaHora?: string;
}

export interface NuevoDestinoDestinatarioAutomotorDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly destino: DestinoAutomotorDGSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorModificaDGSolicitud;
}

export interface NuevoDestinoDestinatarioAutomotorSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly destino: DestinoSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorModificaSolicitud;
}

export interface NuevoDestinoDestinatarioCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: NuevoDestinoDestinatarioAutomotorDGSolicitud;
}

export interface NuevoDestinoDestinatarioCPEAutomotorDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface NuevoDestinoDestinatarioCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: NuevoDestinoDestinatarioAutomotorSolicitud;
}

export interface NuevoDestinoDestinatarioCPEAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface NuevoDestinoDestinatarioCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: NuevoDestinoDestinatarioEmisionDestinoDGSolicitud;
}

export interface NuevoDestinoDestinatarioCPEEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface NuevoDestinoDestinatarioCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: NuevoDestinoDestinatarioFerroviariaDGSolicitud;
}

export interface NuevoDestinoDestinatarioCPEFerroviariaDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface NuevoDestinoDestinatarioCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: NuevoDestinoDestinatarioFerroviariaSolicitud;
}

export interface NuevoDestinoDestinatarioCPEFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface NuevoDestinoDestinatarioEmisionDestinoDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly cuitDestino: number;
  readonly destino: DestinoAutomotorDGSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly transporte: TransporteAutomotorModificaDGSolicitud;
}

export interface NuevoDestinoDestinatarioFerroviariaDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly destino: DestinoFerroviariaDGSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
}

export interface NuevoDestinoDestinatarioFerroviariaSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly destino: DestinoSolicitud;
  readonly destinatario?: DestinatarioSolicitud;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
}

export interface OrigenAutomotorDGRespuesta {
  readonly esUsuarioIndustria: boolean;
  readonly planta?: number;
  readonly plantaObservaciones?: string;
  readonly cuitTitularPlanta?: number;
  readonly domicilioOrigen?: string;
  readonly cuitOrigen?: number;
}

export interface OrigenAutomotorDGSolicitud {
  readonly esUsuarioIndustria: boolean;
  readonly planta?: number;
  readonly cuitTitularPlanta?: number;
  readonly domicilioOrigen: DomicilioPUC;
}

export interface OrigenAutomotorRespuesta {
  readonly cuit?: number;
  readonly codProvincia?: number;
  readonly codLocalidad?: number;
  readonly nroRenspa?: string;
  readonly domicilio?: string;
  readonly planta?: number;
  readonly plantaAFIP?: string;
  readonly coordenadasGPS?: CoordenadasGPSRespuesta;
}

export interface OrigenAutomotorSolicitud {
  readonly operador?: OrigenOperadorAutomotorSolicitud;
  readonly productor?: OrigenProductorAutomotorSolicitud;
}

export interface OrigenDuctosDGRespuesta {
  readonly esUsuarioIndustria: boolean;
  readonly planta?: number;
  readonly cuitTitularPlanta?: number;
  readonly domicilioOrigen: string;
  readonly cuitOrigen?: number;
}

export interface OrigenDuctosDGSolicitud {
  readonly esUsuarioIndustria: boolean;
  readonly planta: number;
  readonly cuitTitularPlanta?: number;
  readonly domicilioOrigen: DomicilioPUC;
}

export interface OrigenEmisionDestinoDGRespuesta {
  readonly planta?: number;
  readonly domicilioOrigen: string;
  readonly cuitOrigen?: number;
}

export interface OrigenEmisionDestinoDGSolicitud {
  readonly cuitOrigen: number;
  readonly planta: number;
  readonly domicilioOrigen: DomicilioPUC;
}

export interface OrigenFerroviariaDGSolicitud {
  readonly esUsuarioIndustria: boolean;
  readonly planta: number;
  readonly cuitTitularPlanta?: number;
  readonly domicilioOrigen: DomicilioPUC;
}

export interface OrigenFerroviariaRespuesta {
  readonly cuit?: number;
  readonly esUsuarioIndustria?: boolean;
  readonly codProvincia?: number;
  readonly codLocalidad?: number;
  readonly domicilio?: string;
  readonly planta?: number;
  readonly cuitTitularPlanta?: number;
}

export interface OrigenOperadorAutomotorSolicitud {
  readonly codProvincia: number;
  readonly codLocalidad: number;
  readonly planta: number;
}

export interface OrigenProductorAutomotorSolicitud {
  readonly codProvincia: number;
  readonly codLocalidad: number;
  readonly nroRenspa?: string;
  readonly coordenadasGPS?: CoordenadasGPSSolicitud;
}

export interface PlantaDGResponse {
  readonly nroPlanta?: number;
  readonly actividad?: number;
  readonly conPlantaDG?: string;
  readonly sinPlantaDG?: string;
}

export interface PlantaResponse {
  readonly nroPlanta?: number;
  readonly codProvincia?: number;
  readonly codLocalidad?: number;
  readonly latitud?: string;
  readonly longitud?: string;
  readonly ubicacionGeoreferencial?: string;
}

export interface Ramal {
  readonly codigo: number;
  readonly descripcion?: string;
}

export interface ReactivacionDestinoFerroviariaSolicitud {
  readonly cuitTransportista?: number;
  readonly nroOperativo?: number;
}

export interface RechazarEmisionDGRequest {
  readonly auth: Auth;
  readonly solicitud: RechazarEmisionDGSolicitud;
}

export interface RechazarEmisionDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RechazarEmisionDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
}

export interface RechazarEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: RechazarEmisionDestinoDGSolicitud;
}

export interface RechazarEmisionDestinoDGSolicitud {
  readonly cuitSolicitante: number;
  readonly cuitDestino: number;
  readonly cartaPorte: CartaPorte;
}

export interface RechazoCPERequest {
  readonly auth: Auth;
  readonly solicitud: RechazoCPESolicitud;
}

export interface RechazoCPEResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RechazoCPESolicitud {
  readonly cuitSolicitante: number;
  readonly cartaPorte: CartaPorte;
  readonly rechazoMotivo?: number;
  readonly rechazoObservaciones?: string;
}

export interface RegresoOrigenAutomotorDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly transporte: TransporteAutomotorModificaDGSolicitud;
  readonly planta?: number;
  readonly domicilioDestino?: DomicilioPUC;
  readonly cuitDestinatario?: number;
}

export interface RegresoOrigenAutomotorSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly transporte: TransporteAutomotorModificaSolicitud;
}

export interface RegresoOrigenCPEAutomotorDGRequest {
  readonly auth: Auth;
  readonly solicitud: RegresoOrigenAutomotorDGSolicitud;
}

export interface RegresoOrigenCPEAutomotorDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RegresoOrigenCPEAutomotorRequest {
  readonly auth: Auth;
  readonly solicitud: RegresoOrigenAutomotorSolicitud;
}

export interface RegresoOrigenCPEAutomotorResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RegresoOrigenCPEEmisionDestinoDGRequest {
  readonly auth: Auth;
  readonly solicitud: RegresoOrigenEmisionDestinoDGSolicitud;
}

export interface RegresoOrigenCPEEmisionDestinoDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RegresoOrigenCPEFerroviariaDGRequest {
  readonly auth: Auth;
  readonly solicitud: RegresoOrigenFerroviariaDGSolicitud;
}

export interface RegresoOrigenCPEFerroviariaDGResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RegresoOrigenCPEFerroviariaRequest {
  readonly auth: Auth;
  readonly solicitud: RegresoOrigenFerroviariaSolicitud;
}

export interface RegresoOrigenCPEFerroviariaResponse {
  readonly respuesta: CartaPorteRespuesta;
}

export interface RegresoOrigenEmisionDestinoDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly cuitDestino: number;
  readonly transporte: TransporteAutomotorModificaDGSolicitud;
  readonly planta?: number;
}

export interface RegresoOrigenFerroviariaDGSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
  readonly planta?: number;
  readonly domicilioDestino?: DomicilioPUC;
  readonly cuitDestinatario: number;
}

export interface RegresoOrigenFerroviariaSolicitud {
  readonly cartaPorte: CartaPorte;
  readonly transporte: TransporteFerroviariaModificaSolicitud;
}

export interface Renspa {
  readonly nroRenspa: string;
  readonly descripcion: string;
}

export interface RetiroProductorRespuesta {
  readonly cuitRemitenteComercialProductor?: number;
}

export interface RetiroProductorSolicitud {
  readonly cuitRemitenteComercialProductor: number;
}

export interface Semilla {
  readonly presentacionInase: number;
  readonly categoriaSemilla: number;
  readonly variedadSemilla?: number;
}

export interface TipoEmbalajeUnidadMedida {
  readonly codigo: string;
  readonly descripcion: string;
  readonly unidadMedida?: readonly CodigoDescripcion[];
}

export interface TransporteAutomotorDGRespuesta {
  readonly cuitTransportista: number;
  readonly dominio?: readonly string[];
  readonly fechaHoraPartida: string;
  readonly kmRecorrer: number;
  readonly cuitChofer: number;
  readonly tarifa?: number;
  readonly tarifaReferencia?: number;
  readonly cuitPagadorFlete?: number;
  readonly cuitIntermediarioFlete?: number;
}

export interface TransporteAutomotorDGSolicitud {
  readonly cuitTransportista: number;
  readonly dominio: readonly string[];
  readonly fechaHoraPartida: string;
  readonly kmRecorrer: number;
  readonly cuitChofer: number;
  readonly tarifa?: number;
  readonly cuitPagadorFlete: number;
  readonly cuitIntermediarioFlete?: number;
}

export interface TransporteAutomotorModificaDGSolicitud {
  readonly fechaHoraPartida: string;
  readonly kmRecorrer: number;
}

export interface TransporteAutomotorModificaSolicitud {
  readonly fechaHoraPartida: string;
  readonly kmRecorrer: number;
  readonly codigoTurno?: string;
}

export interface TransporteAutomotorRespuesta {
  readonly cuitTransportista?: number;
  readonly dominio?: readonly string[];
  readonly fechaHoraPartida?: string;
  readonly kmRecorrer?: number;
  readonly codigoTurno?: string;
  readonly cuitChofer?: number;
  readonly tarifaReferencia?: number;
  readonly tarifa?: number;
  readonly cuitPagadorFlete?: number;
  readonly cuitIntermediarioFlete?: number;
  readonly mercaderiaFumigada?: boolean;
}

export interface TransporteAutomotorSolicitud {
  readonly cuitTransportista: number;
  readonly dominio: readonly string[];
  readonly fechaHoraPartida: string;
  readonly kmRecorrer: number;
  readonly codigoTurno?: string;
  readonly cuitChofer: number;
  readonly tarifa?: number;
  readonly cuitPagadorFlete: number;
  readonly cuitIntermediarioFlete?: number;
  readonly mercaderiaFumigada: boolean;
}

export interface TransporteFerroviariaDGSolicitud {
  readonly cuitTransportista: number;
  readonly cuitTransportistaTramo2?: number;
  readonly nroVagon: number;
  readonly nroPrecinto: readonly string[];
  readonly nroOperativo: number;
  readonly ramal: Ramal;
  readonly fechaHoraPartidaTren: string;
  readonly kmRecorrer: number;
  readonly cuitConductor?: number;
  readonly cuitConductorTramo2?: number;
  readonly tarifa?: number;
  readonly cuitPagadorFlete: number;
  readonly cuitIntermediarioFlete?: number;
}

export interface TransporteFerroviariaModificaSolicitud {
  readonly ramal: Ramal;
  readonly fechaHoraPartidaTren: string;
  readonly kmRecorrer: number;
}

export interface TransporteFerroviariaRespuesta {
  readonly cuitTransportista?: number;
  readonly cuitTransportistaTramo2?: number;
  readonly nroVagon?: number;
  readonly nroPrecinto?: readonly string[];
  readonly nroOperativo?: number;
  readonly ramal?: Ramal;
  readonly fechaHoraPartidaTren?: string;
  readonly kmRecorrer?: number;
  readonly cuitPagadorFlete?: number;
  readonly cuitConductor?: number;
  readonly cuitConductorTramo2?: number;
  readonly tarifa?: number;
  readonly cuitIntermediarioFlete?: number;
  readonly mercaderiaFumigada?: boolean;
}

export interface TransporteFerroviariaSolicitud {
  readonly cuitTransportista: number;
  readonly cuitTransportistaTramo2?: number;
  readonly nroVagon: number;
  readonly nroPrecinto: readonly string[];
  readonly nroOperativo: number;
  readonly ramal: Ramal;
  readonly fechaHoraPartidaTren: string;
  readonly kmRecorrer: number;
  readonly cuitPagadorFlete?: number;
  readonly mercaderiaFumigada: boolean;
}

/** Carta de porte electrónica. */
export interface Service_wscpe {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponse>;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponse>;
  readonly consultarCategoriasSemillas: Query<Readonly<Record<string, never>>, ConsultarCategoriasSemillasResponse>;
  readonly consultarVariedadesSemillas: Query<
    Omit<ConsultarVariedadesSemillasRequest, 'auth'>,
    ConsultarVariedadesSemillasResponse
  >;
  readonly consultarCPEDGPendienteActivacion: Query<
    Omit<ConsultarCPEDGPendienteActivacionRequest, 'auth'>,
    ConsultarCPEDGPendienteActivacionResponse
  >;
  readonly consultarCPEEmitidasDestinoDGPendientesActivacion: Query<
    Omit<ConsultarCPEEmitidasDestinoDGPendientesActivacionRequest, 'auth'>,
    ConsultarCPEEmitidasDestinoDGPendientesActivacionResponse
  >;
  readonly consultarTiposEmbalaje: Query<Readonly<Record<string, never>>, ConsultarTiposEmbalajeResponse>;
  readonly consultarUnidadesMedida: Query<Readonly<Record<string, never>>, ConsultarUnidadesMedidaResponse>;
  readonly consultarDerivadosGranarios: Query<Readonly<Record<string, never>>, ConsultarDerivadosGranariosResponse>;
  readonly consultarLocalidadesPorProvincia: Query<
    Omit<ConsultarLocalidadesPorProvinciaRequest, 'auth'>,
    ConsultarLocalidadesPorProvinciaResponse
  >;
  readonly consultarDomiciliosPorCUIT: Query<
    Omit<ConsultarDomiciliosPorCUITRequest, 'auth'>,
    ConsultarDomiciliosPorCUITResponse
  >;
  readonly consultarLocalidadesProductor: Query<
    Omit<ConsultarLocalidadesProductorRequest, 'auth'>,
    ConsultarLocalidadesProductorResponse
  >;
  readonly consultarTiposGrano: Query<Readonly<Record<string, never>>, ConsultarTiposGranoResponse>;
  readonly consultarUltNroOrden: Query<Omit<ConsultarUltNroOrdenRequest, 'auth'>, ConsultarUltNroOrdenResponse>;
  readonly informarContingencia: Write<Omit<InformarContingenciaRequest, 'auth'>, InformarContingenciaResponse>;
  readonly informarContingenciaEmisionDestinoDG: Write<
    Omit<InformarContingenciaEmisionDestinoDGRequest, 'auth'>,
    InformarContingenciaEmisionDestinoDGResponse
  >;
  readonly anularCPE: Write<Omit<AnularCPERequest, 'auth'>, AnularCPEResponse>;
  readonly anularCPEEmisionDestinoDG: Write<
    Omit<AnularCPEEmisionDestinoDGRequest, 'auth'>,
    AnularCPEEmisionDestinoDGResponse
  >;
  readonly confirmarArriboCPE: Write<Omit<ConfirmarArriboCPERequest, 'auth'>, ConfirmarArriboCPEResponse>;
  readonly rechazoCPE: Write<Omit<RechazoCPERequest, 'auth'>, RechazoCPEResponse>;
  readonly descargadoDestinoCPE: Write<Omit<DescargadoDestinoCPERequest, 'auth'>, DescargadoDestinoCPEResponse>;
  readonly descargadoDestinoCPEEmisionDestinoDG: Write<
    Omit<DescargadoDestinoCPEEmisionDestinoDGRequest, 'auth'>,
    DescargadoDestinoCPEEmisionDestinoDGResponse
  >;
  readonly aceptarEmisionDG: Write<Omit<AceptarEmisionDGRequest, 'auth'>, AceptarEmisionDGResponse>;
  readonly rechazarEmisionDG: Write<Omit<RechazarEmisionDGRequest, 'auth'>, RechazarEmisionDGResponse>;
  readonly aceptarEmisionDestinoDG: Write<
    Omit<AceptarEmisionDestinoDGRequest, 'auth'>,
    AceptarEmisionDestinoDGResponse
  >;
  readonly rechazarEmisionDestinoDG: Write<Omit<RechazarEmisionDestinoDGRequest, 'auth'>, RechazarEmisionDGResponse>;
  readonly consultarCPEPorDestino: Query<Omit<ConsultarCPEPorDestinoRequest, 'auth'>, ConsultarCPEPorDestinoResponse>;
  readonly consultarCPEPPendientesDeResolucion: Query<
    Omit<ConsultarCPEPPendientesDeResolucionRequest, 'auth'>,
    ConsultarCPEPPendientesDeResolucionResponse
  >;
  readonly cerrarContingenciaCPE: Write<Omit<CerrarContingenciaCPERequest, 'auth'>, CerrarContingenciaCPEResponse>;
  readonly cerrarContingenciaCPEEmisionDestinoDG: Write<
    Omit<CerrarContingenciaCPEEmisionDestinoDGRequest, 'auth'>,
    CerrarContingenciaCPEEmisionDestinoDGResponse
  >;
  readonly consultarPlantas: Query<Omit<ConsultarPlantasRequest, 'auth'>, ConsultarPlantasResponse>;
  readonly consultarPlantasDG: Query<Omit<ConsultarPlantasDGRequest, 'auth'>, ConsultarPlantasDGResponse>;
  readonly autorizarCPEFerroviaria: Write<
    Omit<AutorizarCPEFerroviariaRequest, 'auth'>,
    AutorizarCPEFerroviariaResponse
  >;
  readonly autorizarCPEFerroviariaDG: Write<
    Omit<AutorizarCPEFerroviariaDGRequest, 'auth'>,
    AutorizarCPEFerroviariaDGResponse
  >;
  readonly consultarCPEFerroviaria: Query<
    Omit<ConsultarCPEFerroviariaRequest, 'auth'>,
    ConsultarCPEFerroviariaResponse
  >;
  readonly consultarCPEFerroviariaDG: Query<
    Omit<ConsultarCPEFerroviariaDGRequest, 'auth'>,
    ConsultarCPEFerroviariaDGResponse
  >;
  readonly consultarCPEAutomotorDG: Query<
    Omit<ConsultarCPEAutomotorDGRequest, 'auth'>,
    ConsultarCPEAutomotorDGResponse
  >;
  readonly consultarCPEEmisionDestinoDG: Query<
    Omit<ConsultarCPEEmisionDestinoDGRequest, 'auth'>,
    ConsultarCPEEmisionDestinoDGResponse
  >;
  readonly consultarCPEDuctos: Query<Omit<ConsultarCPEDuctosRequest, 'auth'>, ConsultarCPEDuctosResponse>;
  readonly nuevoDestinoDestinatarioCPEFerroviaria: Write<
    Omit<NuevoDestinoDestinatarioCPEFerroviariaRequest, 'auth'>,
    NuevoDestinoDestinatarioCPEFerroviariaResponse
  >;
  readonly nuevoDestinoDestinatarioCPEFerroviariaDG: Write<
    Omit<NuevoDestinoDestinatarioCPEFerroviariaDGRequest, 'auth'>,
    NuevoDestinoDestinatarioCPEFerroviariaDGResponse
  >;
  readonly nuevoDestinoDestinatarioCPEAutomotorDG: Write<
    Omit<NuevoDestinoDestinatarioCPEAutomotorDGRequest, 'auth'>,
    NuevoDestinoDestinatarioCPEAutomotorDGResponse
  >;
  readonly nuevoDestinoDestinatarioCPEEmisionDestinoDG: Write<
    Omit<NuevoDestinoDestinatarioCPEEmisionDestinoDGRequest, 'auth'>,
    NuevoDestinoDestinatarioCPEEmisionDestinoDGResponse
  >;
  readonly regresoOrigenCPEFerroviaria: Write<
    Omit<RegresoOrigenCPEFerroviariaRequest, 'auth'>,
    RegresoOrigenCPEFerroviariaResponse
  >;
  readonly desvioCPEFerroviaria: Write<Omit<DesvioCPEFerroviariaRequest, 'auth'>, DesvioCPEFerroviariaResponse>;
  readonly desvioCPEFerroviariaDG: Write<Omit<DesvioCPEFerroviariaDGRequest, 'auth'>, DesvioCPEFerroviariaDGResponse>;
  readonly desvioCPEAutomotorDG: Write<Omit<DesvioCPEAutomotorDGRequest, 'auth'>, DesvioCPEAutomotorDGResponse>;
  readonly confirmacionDefinitivaCPEFerroviaria: Write<
    Omit<ConfirmacionDefinitivaCPEFerroviariaRequest, 'auth'>,
    ConfirmacionDefinitivaCPEFerroviariaResponse
  >;
  readonly confirmacionDefinitivaCPEFerroviariaDG: Write<
    Omit<ConfirmacionDefinitivaCPEFerroviariaDGRequest, 'auth'>,
    ConfirmacionDefinitivaCPEFerroviariaDGResponse
  >;
  readonly confirmacionDefinitivaCPEAutomotorDG: Write<
    Omit<ConfirmacionDefinitivaCPEAutomotorDGRequest, 'auth'>,
    ConfirmacionDefinitivaCPEAutomotorDGResponse
  >;
  readonly confirmacionDefinitivaCPEDuctosDG: Write<
    Omit<ConfirmacionDefinitivaCPEDuctosDGRequest, 'auth'>,
    ConfirmacionDefinitivaCPEDuctosDGResponse
  >;
  readonly consultaCPEFerroviariaPorNroOperativo: Query<
    Omit<ConsultaCPEFerroviariaPorNroOperativoRequest, 'auth'>,
    ConsultaCPEFerroviariaPorNroOperativoResponse
  >;
  readonly editarCPEFerroviaria: Write<Omit<EditarCPEFerroviariaRequest, 'auth'>, EditarCPEFerroviariaResponse>;
  readonly editarCPEDGFerroviaria: Write<Omit<EditarCPEDGFerroviariaRequest, 'auth'>, EditarCPEDGFerroviariaResponse>;
  readonly editarCPEDGAutomotor: Write<Omit<EditarCPEDGAutomotorRequest, 'auth'>, EditarCPEDGAutomotorResponse>;
  readonly editarCPEDGDuctos: Write<Omit<EditarCPEDGDuctosRequest, 'auth'>, EditarCPEDGDuctosResponse>;
  readonly editarCPEConfirmadaFerroviaria: Write<
    Omit<EditarCPEConfirmadaFerroviariaRequest, 'auth'>,
    EditarCPEConfirmadaFerroviariaResponse
  >;
  readonly autorizarCPEAutomotor: Write<Omit<AutorizarCPEAutomotorRequest, 'auth'>, AutorizarCPEAutomotorResponse>;
  readonly autorizarCPEAutomotorDG: Write<
    Omit<AutorizarCPEAutomotorDGRequest, 'auth'>,
    AutorizarCPEAutomotorDGResponse
  >;
  readonly autorizarCPEDuctosDG: Write<Omit<AutorizarCPEDuctosDGRequest, 'auth'>, AutorizarCPEDuctosDGResponse>;
  readonly autorizarCPEEmisionDestinoDG: Write<
    Omit<AutorizarCPEEmisionDestinoDGRequest, 'auth'>,
    AutorizarCPEEmisionDestinoDGResponse
  >;
  readonly consultarCPEAutomotor: Query<Omit<ConsultarCPEAutomotorRequest, 'auth'>, ConsultarCPEAutomotorResponse>;
  readonly nuevoDestinoDestinatarioCPEAutomotor: Write<
    Omit<NuevoDestinoDestinatarioCPEAutomotorRequest, 'auth'>,
    NuevoDestinoDestinatarioCPEAutomotorResponse
  >;
  readonly regresoOrigenCPEAutomotor: Write<
    Omit<RegresoOrigenCPEAutomotorRequest, 'auth'>,
    RegresoOrigenCPEAutomotorResponse
  >;
  readonly regresoOrigenCPEAutomotorDG: Write<
    Omit<RegresoOrigenCPEAutomotorDGRequest, 'auth'>,
    RegresoOrigenCPEAutomotorDGResponse
  >;
  readonly regresoOrigenCPEFerroviariaDG: Write<
    Omit<RegresoOrigenCPEFerroviariaDGRequest, 'auth'>,
    RegresoOrigenCPEFerroviariaDGResponse
  >;
  readonly regresoOrigenCPEEmisionDestinoDG: Write<
    Omit<RegresoOrigenCPEEmisionDestinoDGRequest, 'auth'>,
    RegresoOrigenCPEEmisionDestinoDGResponse
  >;
  readonly desvioCPEAutomotor: Write<Omit<DesvioCPEAutomotorRequest, 'auth'>, DesvioCPEAutomotorResponse>;
  readonly confirmacionDefinitivaCPEAutomotor: Write<
    Omit<ConfirmacionDefinitivaCPEAutomotorRequest, 'auth'>,
    ConfirmacionDefinitivaCPEAutomotorResponse
  >;
  readonly editarCPEAutomotor: Write<Omit<EditarCPEAutomotorRequest, 'auth'>, EditarCPEAutomotorResponse>;
  readonly editarCPEConfirmadaAutomotor: Write<
    Omit<EditarCPEConfirmadaAutomotorRequest, 'auth'>,
    EditarCPEConfirmadaAutomotorResponse
  >;
  readonly editarCPEDGConfirmadaAutomotor: Write<
    Omit<EditarCPEConfirmadaAutomotorDgRequest, 'auth'>,
    EditarCPEConfirmadaAutomotorDgResponse
  >;
  readonly editarCPEDGConfirmadaFerroviaria: Write<
    Omit<EditarCPEConfirmadaFerroviariaDgRequest, 'auth'>,
    EditarCPEConfirmadaFerroviariaDgResponse
  >;
  readonly editarCPEConfirmadaDuctos: Write<
    Omit<EditarCPEConfirmadaDuctosRequest, 'auth'>,
    EditarCPEConfirmadaDuctosResponse
  >;
  readonly consultarRenspa: Query<Omit<ConsultarRenspaRequest, 'auth'>, ConsultarRenspaResponse>;
}
