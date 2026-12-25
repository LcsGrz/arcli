// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface CgAutorizacionType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly coe: number;
  readonly estado: 'AC' | 'PA' | 'AN';
  readonly fechaCertificacion: string;
  readonly pesosResumen?: CgPesosResumenType;
  readonly serviciosResumen?: CgServiciosResumenType;
  readonly planta?: CgPlantaType;
}

export interface CgAutorizarPreexistenteFusionType {
  readonly nroPlanta: number;
  readonly nroCertificadoDepositoPreexistente: number;
  readonly fechaEmisionCertificadoDepositoPreexistente: string;
  readonly pesoNeto: number;
}

export interface CgAutorizarPreexistenteType {
  readonly nroPlanta: number;
  readonly tipoCertificadoDepositoPreexistente: number;
  readonly nroCertificadoDepositoPreexistente: number;
  readonly cacCertificadoDepositoPreexistente: number;
  readonly fechaEmisionCertificadoDepositoPreexistente: string;
  readonly pesoNeto: number;
}

export interface CgAutorizarPrimariaType {
  readonly nroActDepositario: number;
  readonly ctg?: readonly CgCTGType[];
  readonly cartaPorteFerroviaria?: readonly CgCartaPorteFerroviariaType[];
  readonly descripcionTipoGrano: string;
  readonly montoAlmacenaje: number;
  readonly montoAcarreo: number;
  readonly montoGastosGenerales: number;
  readonly montoZarandeo: number;
  readonly porcentajeSecadoDe: number;
  readonly porcentajeSecadoA: number;
  readonly montoSecado: number;
  readonly montoPorCadaPuntoExceso: number;
  readonly montoOtros: number;
  readonly calidad?: CgCalidadType;
  readonly pesoNetoMermaVolatil: number;
  readonly serviciosFormaDePago?: string;
  readonly serviciosOtros?: number;
  readonly serviciosConceptosNoGravados?: number;
  readonly serviciosPercepcionesIVA?: number;
  readonly serviciosOtrasPercepciones?: number;
}

export interface CgAutorizarReqType {
  readonly auth: LpgAuthType;
  readonly cabecera: CgCabeceraAutorizarType;
  readonly primaria?: CgAutorizarPrimariaType;
  readonly retiroTransferencia?: CgAutorizarRetiroTransferenciaType;
  readonly preexistente?: CgAutorizarPreexistenteType;
  readonly preexistenteFusion?: CgAutorizarPreexistenteFusionType;
}

export interface CgAutorizarRespType {
  readonly oReturn: CgAutorizarReturnType;
}

export interface CgAutorizarRetiroTransferenciaType {
  readonly certificadoDeposito: CgCertificadoDepositoType;
  readonly nroActDepositario: number;
  readonly cuitReceptor?: number;
  readonly nroCartaPorteAUtilizar?: string;
  readonly nroCTG?: number;
  readonly descripcionCausaJudicial?: string;
}

export interface CgAutorizarReturnType {
  readonly autorizacion: CgAutorizacionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface CgBuscarCertConSaldoDisponibleReqType {
  readonly auth: LpgAuthType;
  readonly cuitDepositante: number;
  readonly codGrano: number;
  readonly campania: number;
  readonly coe?: number;
  readonly fechaEmisionDes?: string;
  readonly fechaEmisionHas?: string;
}

export interface CgBuscarCertConSaldoDisponibleRespType {
  readonly oReturn: CgBuscarCertConSaldoDisponibleReturnType;
}

export interface CgBuscarCertConSaldoDisponibleReturnType {
  readonly certificado: readonly CgCertificadoType[];
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface CgBuscarCtgReqType {
  readonly auth: LpgAuthType;
  readonly tipoCertificado: 'P' | 'R' | 'T' | 'E';
  readonly cuitDepositante: number;
  readonly nroPlanta?: number;
  readonly codGrano: number;
  readonly campania: number;
  readonly nroCtg?: number;
  readonly tipoCtg?: 'CTG' | 'FC' | 'CPE';
  readonly nroCartaPorte?: string;
  readonly fechaConfirmacionCtgDes?: string;
  readonly fechaConfirmacionCtgHas?: string;
}

export interface CgBuscarCtgRespType {
  readonly oReturn: CgBuscarCtgReturnType;
}

export interface CgBuscarCtgReturnType {
  readonly ctg: readonly CgCartaDePorteType[];
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface CgCTGType {
  readonly nroCTG: number;
  readonly nroCartaDePorte: string;
  readonly pesoNetoConfirmadoDefinitivo: number;
  readonly porcentajeSecadoHumedad: number;
  readonly importeSecado: number;
  readonly pesoNetoMermaSecado: number;
  readonly tarifaSecado: number;
  readonly importeZarandeo: number;
  readonly pesoNetoMermaZarandeo: number;
  readonly tarifaZarandeo: number;
}

export interface CgCabeceraAutorizarType {
  readonly tipoCertificado: 'P' | 'R' | 'T' | 'E';
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly nroIngBrutoDepositario: number;
  readonly titularGrano: 'P' | 'T';
  readonly cuitDepositante?: number;
  readonly nroIngBrutoDepositante?: number;
  readonly codGrano: number;
  readonly campania: number;
  readonly cuitCorredor?: number;
  readonly datosAdicionales?: string;
}

export interface CgCalidadType {
  readonly analisisMuestra: number;
  readonly nroBoletin: number;
  readonly codGrado?: string;
  readonly valorGrado?: number;
  readonly valorContProteico: number;
  readonly valorFactor?: number;
  readonly detalleMuestraAnalisis?: readonly CgDetalleMuestraAnalisisType[];
}

export interface CgCartaDePorteType {
  readonly campania: number;
  readonly nroPlanta: number;
  readonly nroCtg: number;
  readonly tipoCtg: 'CTG' | 'FC' | 'CPE';
  readonly nroCartaPorte: string;
  readonly kilosConfirmados: number;
  readonly fechaConfirmacionCtg: string;
  readonly codGrano: number;
  readonly cuitRemitenteComercial?: number;
  readonly cuitLiquida: number;
  readonly cuitCertifica: number;
}

export interface CgCartaPorteFerroviariaType {
  readonly nroCartaPorte: number;
  readonly pesoNetoConfirmadoDefinitivo: number;
  readonly porcentajeSecadoHumedad: number;
  readonly importeSecado: number;
  readonly pesoNetoMermaSecado: number;
  readonly tarifaSecado: number;
  readonly importeZarandeo: number;
  readonly pesoNetoMermaZarandeo: number;
  readonly tarifaZarandeo: number;
}

export interface CgCertificadoDepositoType {
  readonly coeCertificadoDeposito: number;
  readonly pesoNeto: number;
}

export interface CgCertificadoType {
  readonly coe: number;
  readonly tipoCertificado: 'P' | 'R' | 'T' | 'E';
  readonly campania: number;
  readonly cuitDepositante: number;
  readonly cuitDepositario: number;
  readonly nroPlanta: number;
  readonly kilosDisponibles: number;
  readonly codGrano: number;
}

export interface CgConsultarRespType {
  readonly oReturn: CgConsultarReturnType;
}

export interface CgConsultarReturnType {
  readonly autorizacion: CgAutorizacionType;
  readonly cabecera: CgCabeceraAutorizarType;
  readonly primaria?: CgAutorizarPrimariaType;
  readonly retiroTransferencia?: CgAutorizarRetiroTransferenciaType;
  readonly preexistente?: CgAutorizarPreexistenteType;
  readonly nroPlanta?: number;
  readonly cuitDepositario?: number;
  readonly alicuotaIVA?: number;
  readonly cuitRemitenteComercial?: number;
  readonly codLocalidad?: number;
  readonly codProvincia?: number;
  readonly kilosDisponible?: number;
  readonly pdf?: string;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface CgDetalleMuestraAnalisisType {
  readonly descripcionRubro: string;
  readonly tipoRubro: 'B' | 'R';
  readonly porcentaje: number;
  readonly valor: number;
}

export interface CgInformarCalidadReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly calidad: CgCalidadType;
}

export interface CgPesosResumenType {
  readonly pesoBrutoCertificado: number;
  readonly pesoMermaVolatil: number;
  readonly pesoMermaSecado: number;
  readonly pesoMermaZarandeo: number;
  readonly pesoNetoCertificado: number;
}

export interface CgPlantaType {
  readonly nroPlanta?: number;
  readonly cuitTitularPlanta?: number;
  readonly razonSocialTitularPlanta?: string;
}

export interface CgServiciosResumenType {
  readonly servicioSecado: number;
  readonly servicioZarandeo: number;
  readonly servicioOtros: number;
  readonly servicioGastosGenerales: number;
  readonly importeIVA: number;
  readonly servicioTotal: number;
}

export interface CgSolicitarAnulacionRespType {
  readonly oReturn: CgSolicitarAnulacionReturnType;
}

export interface CgSolicitarAnulacionReturnType {
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
  readonly estadoCertificado?: 'AC' | 'PA' | 'AN';
  readonly pdf?: string;
}

export interface LpgAjustarContratoRespType {
  readonly ajusteContratoReturn: LpgAjusteContratoReturnType;
}

export interface LpgAjustarUnificadoRespType {
  readonly ajusteUnifReturn: LpgAjusteUnificadoReturnType;
}

export interface LpgAjusteConsReturnType {
  readonly ajusteUnificado?: LpgAjusteUnificadoRespType;
  readonly pdf?: string;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgAjusteContratoBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly nroContrato: number;
  readonly certificados?: LpgArrCertType;
  readonly actividad: number;
  readonly codGrano: number;
  readonly cuitVendedor: number;
  readonly cuitCorredor?: number;
  readonly cuitComprador: number;
  readonly precioRefTn: number;
  readonly codGradoEnt: string;
  readonly valGradoEnt: number;
  readonly precioFleteTn: number;
  readonly codPuerto: number;
  readonly desPuertoLocalidad?: string;
  readonly codLocalidad: number;
  readonly codProv: number;
}

export interface LpgAjusteContratoReqType {
  readonly auth: LpgAuthType;
  readonly ajusteBase: LpgAjusteContratoBaseType;
  readonly ajusteCredito?: LpgAjustePorImporteType;
  readonly ajusteDebito?: LpgAjustePorImporteType;
}

export interface LpgAjusteContratoReturnType {
  readonly ajusteContrato?: LpgAjusteUnificadoRespType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgAjusteCreditoRespType {
  readonly nroOpComercial?: number;
  readonly fechaLiquidacion?: string;
  readonly precioOperacion?: number;
  readonly subTotal?: number;
  readonly importeIva?: number;
  readonly operacionConIva?: number;
  readonly totalPesoNeto?: number;
  readonly importes?: LpgArrImportesType;
  readonly deducciones?: LpgArrDeduccionRespType;
  readonly totalDeduccion?: number;
  readonly retenciones?: LpgArrRetencionRespType;
  readonly totalRetencion?: number;
  readonly totalRetencionAfip?: number;
  readonly totalOtrasRetenciones?: number;
  readonly totalNetoAPagar?: number;
  readonly totalIvaRg4310_18?: number;
  readonly totalPagoSegunCondicion?: number;
}

export interface LpgAjusteCreditoType {
  readonly certificados?: LpgArrCertPesoAjusteType;
  readonly diferenciaPesoNeto: number;
  readonly diferenciaPrecioOperacion: number;
  readonly codGrado?: string;
  readonly valGrado?: number;
  readonly factor?: number;
  readonly diferenciaPrecioFleteTn: number;
  readonly datosAdicionales?: string;
  readonly opcionales?: LpgArrOpcionalType;
  readonly conceptoImporteIva0?: string;
  readonly importeAjustarIva0?: number;
  readonly conceptoImporteIva105?: string;
  readonly importeAjustarIva105?: number;
  readonly conceptoImporteIva21?: string;
  readonly importeAjustarIva21?: number;
  readonly deducciones?: LpgArrDeduccionType;
  readonly retenciones?: LpgArrRetencionType;
}

export interface LpgAjusteDebitoRespType {
  readonly nroOpComercial?: number;
  readonly fechaLiquidacion?: string;
  readonly precioOperacion?: number;
  readonly subTotal?: number;
  readonly importeIva?: number;
  readonly operacionConIva?: number;
  readonly totalPesoNeto?: number;
  readonly importes?: LpgArrImportesType;
  readonly deducciones?: LpgArrDeduccionRespType;
  readonly totalDeduccion?: number;
  readonly retenciones?: LpgArrRetencionRespType;
  readonly totalRetencion?: number;
  readonly totalRetencionAfip?: number;
  readonly totalOtrasRetenciones?: number;
  readonly totalNetoAPagar?: number;
  readonly totalIvaRg4310_18?: number;
  readonly totalPagoSegunCondicion?: number;
}

export interface LpgAjusteDebitoType {
  readonly certificados?: LpgArrCertPesoAjusteType;
  readonly diferenciaPesoNeto: number;
  readonly diferenciaPrecioOperacion: number;
  readonly codGrado?: string;
  readonly valGrado?: number;
  readonly factor?: number;
  readonly diferenciaPrecioFleteTn: number;
  readonly datosAdicionales?: string;
  readonly opcionales?: LpgArrOpcionalType;
  readonly conceptoImporteIva0?: string;
  readonly importeAjustarIva0?: number;
  readonly conceptoImporteIva105?: string;
  readonly importeAjustarIva105?: number;
  readonly conceptoImporteIva21?: string;
  readonly importeAjustarIva21?: number;
  readonly deducciones?: LpgArrDeduccionType;
  readonly retenciones?: LpgArrRetencionType;
}

export interface LpgAjustePorContratoConsultarRespType {
  readonly ajusteContratoReturn: LpgAjusteConsReturnType;
}

export interface LpgAjustePorContratoReqType {
  readonly auth: LpgAuthType;
  readonly nroContrato: number;
}

export interface LpgAjustePorImporteType {
  readonly datosAdicionales?: string;
  readonly opcionales?: LpgArrOpcionalType;
  readonly conceptoImporteIva0?: string;
  readonly importeAjustarIva0?: number;
  readonly conceptoImporteIva105?: string;
  readonly importeAjustarIva105?: number;
  readonly conceptoImporteIva21?: string;
  readonly importeAjustarIva21?: number;
  readonly deducciones?: LpgArrDeduccionType;
  readonly retenciones?: LpgArrRetencionType;
}

export interface LpgAjusteUnifBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly coeAjustado: number;
  readonly certificados?: LpgArrCertType;
  readonly codLocalidad: number;
  readonly codProv: number;
  readonly fusion?: LpgFusionType;
}

export interface LpgAjusteUnificadoReqType {
  readonly auth: LpgAuthType;
  readonly ajusteBase: LpgAjusteUnifBaseType;
  readonly ajusteCredito?: LpgAjusteCreditoType;
  readonly ajusteDebito?: LpgAjusteDebitoType;
}

export interface LpgAjusteUnificadoRespType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly nroContrato?: number;
  readonly coeAjustado?: number;
  readonly codTipoOperacion: string;
  readonly ajusteCredito: LpgAjusteCreditoRespType;
  readonly ajusteDebito: LpgAjusteDebitoRespType;
  readonly totalesUnificados: LpgTotalesUnifcadosType;
  readonly coe?: number;
  readonly estado?: string;
}

export interface LpgAjusteUnificadoReturnType {
  readonly ajusteUnificado?: LpgAjusteUnificadoRespType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgAjusteXNroOrdenConsReqType {
  readonly auth: LpgAuthType;
  readonly ptoEmision: number;
  readonly nroOrden: number;
}

export interface LpgAjusteXNroOrdenRespType {
  readonly ajusteXNroOrdenConsReturn: LpgAjusteConsReturnType;
}

export interface LpgAjusteXcoeConsReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly pdf?: 'S' | 'N';
}

export interface LpgAjusteXcoeConsRespType {
  readonly ajusteConsReturn: LpgAjusteConsReturnType;
}

export interface LpgAnulacionBaseType {
  readonly puntoEmision: number;
  readonly nroOrden: number;
  readonly coeAnular: number;
}

export interface LpgAnulacionReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
}

export interface LpgAnulacionRespType {
  readonly anulacionReturn: LpgAnulacionReturnType;
}

export interface LpgAnulacionReturnType {
  readonly coe?: number;
  readonly resultado?: string;
  readonly pdf?: string;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgAnularContraDocumentoReqType {
  readonly auth: LpgAuthType;
  readonly anulacionBase: LpgAnulacionBaseType;
}

export interface LpgArrCertPesoAjusteType {
  readonly certificado: readonly LpgCertPesoAjusteType[];
}

export interface LpgArrCertType {
  readonly certificado: readonly LpgCertType[];
}

export interface LpgArrCodigoDescripcionType {
  readonly codigoDescripcion: readonly LpgCodigoDescripcionType[];
}

export interface LpgArrCoeType {
  readonly coe: readonly number[];
}

export interface LpgArrDeduccionRespType {
  readonly deduccionReturn: readonly LpgDeduccionReturnType[];
}

export interface LpgArrDeduccionType {
  readonly deduccion: readonly LpgDeduccionType[];
}

export interface LpgArrErrorType {
  readonly error: readonly LpgCodigoDescripcionType[];
}

export interface LpgArrEventoType {
  readonly evento: readonly LpgCodigoDescripcionType[];
}

export interface LpgArrGradoEntType {
  readonly gradoEnt: readonly LpgGradoEntType[];
}

export interface LpgArrImportesType {
  readonly importeReturn: readonly LpgImportesNetoAjustadoType[];
}

export interface LpgArrOpcionalType {
  readonly opcional: readonly LpgCodigoDescripcionType[];
}

export interface LpgArrPercepcionRespType {
  readonly percepcion: readonly LpgPercepcionReturnType[];
}

export interface LpgArrPercepcionType {
  readonly percepcion: readonly LpgPercepcionType[];
}

export interface LpgArrRetencionRespType {
  readonly retencionReturn: readonly LpgRetencionReturnType[];
}

export interface LpgArrRetencionType {
  readonly retencion: readonly LpgRetencionType[];
}

export interface LpgAsociarLiqAContratoReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly nroContrato: number;
  readonly cuitComprador: number;
  readonly cuitVendedor: number;
  readonly cuitCorredor?: number;
  readonly codGrano: number;
}

export interface LpgAsociarLiqAContratoRespType {
  readonly liquidacion: LpgLiqConsReturnType;
}

export interface LpgAuthType {
  readonly token: string;
  readonly sign: string;
  readonly cuit: number;
}

export interface LpgAutorizarAnticipoReqType {
  readonly auth: LpgAuthType;
  readonly anticipo: LpgAutorizarAnticipoType;
}

export interface LpgAutorizarAnticipoType {
  readonly liquidacion: LpgLiquidacionAnticipoBaseType;
  readonly retenciones?: LpgArrRetencionType;
  readonly deducciones?: LpgArrDeduccionType;
}

export interface LpgCampaniaReqType {
  readonly auth: LpgAuthType;
}

export interface LpgCampaniaRespType {
  readonly campaniaReturn: LpgCampaniaReturnType;
}

export interface LpgCampaniaReturnType {
  readonly campanias?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgCancelarAnticipoReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly pdf: 'S' | 'N';
}

export interface LpgCertPesoAjusteType {
  readonly coe: number;
  readonly pesoAjustado: number;
}

export interface LpgCertType {
  readonly tipoCertificadoDeposito: string;
  readonly nroCertificadoDeposito: number;
  readonly pesoNeto: number;
  readonly pesoNetoTotalCertificado?: number;
  readonly codLocalidadProcedencia: number;
  readonly codProvProcedencia: number;
  readonly campania: number;
  readonly fechaCierre: string;
}

export interface LpgCodigoDescripcionType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface LpgDeduccionReturnType {
  readonly deduccion: LpgDeduccionType;
  readonly importeIva: number;
  readonly importeDeduccion: number;
}

export interface LpgDeduccionType {
  readonly codigoConcepto: string;
  readonly detalleAclaratorio?: string;
  readonly diasAlmacenaje?: number;
  readonly precioPKGdiario?: number;
  readonly comisionGastosAdm?: number;
  readonly baseCalculo?: number;
  readonly alicuotaIva: number;
}

export interface LpgFusionType {
  readonly nroIngBrutos: number;
  readonly nroActividad: number;
}

export interface LpgGradoEntReqType {
  readonly auth: LpgAuthType;
  readonly codGrano: number;
}

export interface LpgGradoEntRespType {
  readonly gradoEntReturn: LpgGradoEntReturnType;
}

export interface LpgGradoEntReturnType {
  readonly gradoEnt?: LpgArrGradoEntType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgGradoEntType {
  readonly codigoDescripcion: LpgCodigoDescripcionType;
  readonly valor: number;
}

export interface LpgGradoRefReqType {
  readonly auth: LpgAuthType;
}

export interface LpgGradoRefRespType {
  readonly gradoRefReturn: LpgGradoRefReturnType;
}

export interface LpgGradoRefReturnType {
  readonly gradosRef?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgImportesNetoAjustadoType {
  readonly importe: number;
  readonly concepto: string;
  readonly alicuota: number;
  readonly ivaCalculado: number;
}

export interface LpgLiqConsRespType {
  readonly liqConsReturn: LpgLiqConsReturnType;
}

export interface LpgLiqConsReturnType {
  readonly liquidacion?: LpgLiquidacionBaseType;
  readonly autorizacion?: LpgLiquidacionRespType;
  readonly pdf?: string;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgLiqConsXCoeReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly pdf?: 'S' | 'N';
}

export interface LpgLiqConsXNroOrdenReqType {
  readonly auth: LpgAuthType;
  readonly ptoEmision: number;
  readonly nroOrden: number;
}

export interface LpgLiqPorContratoConsReqType {
  readonly auth: LpgAuthType;
  readonly nroContrato: number;
  readonly cuitComprador: number;
  readonly cuitVendedor: number;
  readonly cuitCorredor?: number;
  readonly codGrano: number;
}

export interface LpgLiqPorContratoConsRespType {
  readonly liqPorContratoCons: LpgLiqPorContratoConsReturnType;
}

export interface LpgLiqPorContratoConsReturnType {
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
  readonly coeRelacionados?: LpgArrCoeType;
}

export interface LpgLiqReqType {
  readonly auth: LpgAuthType;
  readonly liquidacion: LpgLiquidacionBaseType;
  readonly deducciones?: LpgArrDeduccionType;
  readonly retenciones?: LpgArrRetencionType;
  readonly percepciones?: LpgArrPercepcionType;
}

export interface LpgLiqRespType {
  readonly liqReturn: LpgLiqReturnType;
}

export interface LpgLiqReturnType {
  readonly autorizacion?: LpgLiquidacionRespType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgLiqUltNroOrdenReqType {
  readonly auth: LpgAuthType;
  readonly ptoEmision: number;
}

export interface LpgLiqUltNroOrdenRespType {
  readonly liqUltNroOrdenReturn: LpgLiqUltNroOrdenReturnType;
}

export interface LpgLiqUltNroOrdenReturnType {
  readonly nroOrden?: number;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgLiquidacionAnticipoBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly cuitComprador: number;
  readonly nroActComprador: number;
  readonly nroIngBrutoComprador: number;
  readonly codTipoOperacion: string;
  readonly nroContrato?: number;
  readonly codPuerto: number;
  readonly descPuertoLocalidad?: string;
  readonly codGrano: number;
  readonly pesoNetoSinCertificado: number;
  readonly cuitVendedor: number;
  readonly nroIngBrutoVendedor: number;
  readonly actuaCorredor?: 'S' | 'N';
  readonly liquidaCorredor: 'S' | 'N';
  readonly cuitCorredor?: number;
  readonly comisionCorredor?: number;
  readonly nroIngBrutoCorredor?: number;
  readonly fechaPrecioOperacion: string;
  readonly precioRefTn: number;
  readonly alicIvaOperacion?: number;
  readonly campaniaPpal: number;
  readonly codLocProcedencia: number;
  readonly codProvProcedencia: number;
  readonly datosAdicionales?: string;
  readonly opcionales?: LpgArrOpcionalType;
}

export interface LpgLiquidacionBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly numeroContrato?: number;
  readonly cuitComprador: number;
  readonly nroActComprador: number;
  readonly nroIngBrutoComprador: number;
  readonly codTipoOperacion: string;
  readonly esLiquidacionPropia?: 'S' | 'N';
  readonly esCanje?: 'P' | 'T' | 'N';
  readonly codPuerto: number;
  readonly desPuertoLocalidad?: string;
  readonly codGrano: number;
  readonly pesoNetoSinCertificado?: number;
  readonly codLocalidadProcedenciaSinCertificado?: number;
  readonly codProvProcedenciaSinCertificado?: number;
  readonly cuitVendedor: number;
  readonly nroIngBrutoVendedor: number;
  readonly actuaCorredor?: 'S' | 'N';
  readonly liquidaCorredor: 'S' | 'N';
  readonly cuitCorredor?: number;
  readonly comisionCorredor?: number;
  readonly nroIngBrutoCorredor?: number;
  readonly fechaPrecioOperacion: string;
  readonly precioRefTn: number;
  readonly codGradoRef?: string;
  readonly codGradoEnt?: string;
  readonly valGradoEnt?: number;
  readonly factorEnt?: number;
  readonly precioFleteTn: number;
  readonly contProteico?: number;
  readonly alicIvaOperacion?: number;
  readonly campaniaPPal: number;
  readonly codLocalidadProcedencia: number;
  readonly codProvProcedencia: number;
  readonly datosAdicionales?: string;
  readonly certificados?: LpgArrCertType;
  readonly opcionales?: LpgArrOpcionalType;
}

export interface LpgLiquidacionRespType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly codTipoOperacion: string;
  readonly codTipoAjuste?: string;
  readonly nroOpComercial?: number;
  readonly fechaLiquidacion?: string;
  readonly precioOperacion?: number;
  readonly subTotal?: number;
  readonly importeIva?: number;
  readonly operacionConIva?: number;
  readonly totalPesoNeto?: number;
  readonly percepciones?: LpgArrPercepcionRespType;
  readonly totalPercepcion?: number;
  readonly deducciones?: LpgArrDeduccionRespType;
  readonly totalDeduccion?: number;
  readonly retenciones?: LpgArrRetencionRespType;
  readonly totalRetencion?: number;
  readonly totalRetencionAfip?: number;
  readonly totalOtrasRetenciones?: number;
  readonly totalNetoAPagar?: number;
  readonly totalIvaRg4310_18?: number;
  readonly totalPagoSegunCondicion?: number;
  readonly coe?: number;
  readonly coeAjustado?: number;
  readonly numeroContrato?: number;
  readonly estado?: string;
}

export interface LpgLocalidadReqType {
  readonly auth: LpgAuthType;
  readonly codProvincia: string;
}

export interface LpgLocalidadesRespType {
  readonly localidadesReturn: LpgLocalidadesReturnType;
}

export interface LpgLocalidadesReturnType {
  readonly localidades?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgPercepcionReturnType {
  readonly descripcion?: string;
  readonly baseCalculo?: number;
  readonly alicuota?: number;
  readonly importeFinal?: number;
}

export interface LpgPercepcionType {
  readonly descripcion: string;
  readonly importeFinal: number;
}

export interface LpgProvinciasReqType {
  readonly auth: LpgAuthType;
}

export interface LpgProvinciasRespType {
  readonly provinciasReturn: LpgProvinciasReturnType;
}

export interface LpgProvinciasReturnType {
  readonly provincias?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgPuertoReqType {
  readonly auth: LpgAuthType;
}

export interface LpgPuertoRespType {
  readonly puertoReturn: LpgPuertoReturnType;
}

export interface LpgPuertoReturnType {
  readonly puertos?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgRetencionReturnType {
  readonly retencion: LpgRetencionType;
  readonly importeRetencion: number;
}

export interface LpgRetencionType {
  readonly codigoConcepto: string;
  readonly detalleAclaratorio?: string;
  readonly baseCalculo?: number;
  readonly alicuota: number;
  readonly nroCertificadoRetencion?: number;
  readonly fechaCertificadoRetencion?: string;
  readonly importeCertificadoRetencion?: number;
}

export interface LpgTipoActividadReqType {
  readonly auth: LpgAuthType;
}

export interface LpgTipoActividadRespType {
  readonly tipoActividadReturn: LpgTipoActividadReturnType;
}

export interface LpgTipoActividadReturnType {
  readonly tiposActividad?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTipoCertDepReqType {
  readonly auth: LpgAuthType;
}

export interface LpgTipoCertDepRespType {
  readonly tipoCertDepReturn: LpgTipoCertDepReturnType;
}

export interface LpgTipoCertDepReturnType {
  readonly tiposCertDep?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTipoDeduccionReqType {
  readonly auth: LpgAuthType;
}

export interface LpgTipoDeduccionRespType {
  readonly tipoDeduccionReturn: LpgTipoDeduccionReturnType;
}

export interface LpgTipoDeduccionReturnType {
  readonly tiposDeduccion?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTipoGranoReqType {
  readonly auth: LpgAuthType;
}

export interface LpgTipoGranoRespType {
  readonly tipoGranoReturn: LpgTipoGranoReturnType;
}

export interface LpgTipoGranoReturnType {
  readonly granos?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTipoOperacionReqType {
  readonly auth: LpgAuthType;
  readonly nroActLiquida: number;
}

export interface LpgTipoOperacionRespType {
  readonly tipoOperacionReturn: LpgTipoOperacionReturnType;
}

export interface LpgTipoOperacionReturnType {
  readonly tiposOperacion?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTipoRetencionReqType {
  readonly auth: LpgAuthType;
}

export interface LpgTipoRetencionRespType {
  readonly tipoRetencionReturn: LpgTipoRetencionReturnType;
}

export interface LpgTipoRetencionReturnType {
  readonly tiposRetencion?: LpgArrCodigoDescripcionType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LpgTotalesUnifcadosType {
  readonly subTotalDebCred: number;
  readonly totalBaseDeducciones: number;
  readonly subTotalGeneral: number;
  readonly ivaDeducciones: number;
  readonly iva105: number;
  readonly iva21: number;
  readonly retencionesGanancias: number;
  readonly retencionesIVA: number;
  readonly importeOtrasRetenciones: number;
  readonly importeNeto: number;
  readonly ivaRG4310_18: number;
  readonly pagoSCondicion: number;
}

export interface LsgAjustarXCoeContratoRespType {
  readonly oReturn: LsgAjustarXCoeContratoReturnType;
}

export interface LsgAjustarXCoeContratoReturnType {
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
  readonly ptoEmision?: number;
  readonly nroOrden?: number;
  readonly nroContrato?: number;
  readonly coeAjustado?: number;
  readonly coe?: number;
  readonly ajusteCredito?: LsgAjusteCredDebRespType;
  readonly ajusteDebito?: LsgAjusteCredDebRespType;
  readonly totalesUnificados?: LsgTotalesUnificadosType;
  readonly estado?: string;
}

export interface LsgAjustarXCoeReqType {
  readonly auth: LpgAuthType;
  readonly coe: number;
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly codLocalidad: number;
  readonly codProvincia: number;
  readonly ajusteCredito?: LsgAjusteBaseReqType;
  readonly ajusteDebito?: LsgAjusteBaseReqType;
  readonly fusion?: LsgFusionType;
}

export interface LsgAjustarXContratoReqType {
  readonly auth: LpgAuthType;
  readonly nroContrato: number;
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly codLocalidad: number;
  readonly codProvincia: number;
  readonly cuitComprador: number;
  readonly cuitVendedor: number;
  readonly cuitCorredor?: number;
  readonly codGrano: number;
  readonly ajusteCredito?: LsgAjusteBaseReqType;
  readonly ajusteDebito?: LsgAjusteBaseReqType;
}

export interface LsgAjusteBaseReqType {
  readonly conceptoIva0?: string;
  readonly importeAjustar0?: number;
  readonly conceptoIva10?: string;
  readonly importeAjustar10?: number;
  readonly conceptoIva21?: string;
  readonly importeAjustar21?: number;
  readonly percepcion?: readonly LsgPercepcionType[];
  readonly datosAdicionales?: string;
}

export interface LsgAjusteBaseRespType {
  readonly tipoAjuste?: string;
  readonly req: LsgAjusteBaseReqType;
  readonly coeAjustado?: number;
  readonly codLocalidad?: number;
  readonly codProvincia?: number;
  readonly totalesUnificados?: LsgTotalesUnificadosType;
  readonly estado?: string;
}

export interface LsgAjusteCredDebRespType {
  readonly nroOpComercial?: number;
  readonly fechaLiquidacion?: string;
  readonly precioOperacion?: number;
  readonly subTotal?: number;
  readonly importeIVA?: number;
  readonly totalPesoNeto?: number;
  readonly importe?: readonly LpgImportesNetoAjustadoType[];
  readonly percepcion?: readonly LsgPercepcionType[];
  readonly totalPercepcion?: number;
  readonly totalNetoAPagar?: number;
  readonly totalPagoSegunCondicion?: number;
}

export interface LsgAutorizacionRespType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly fechaLiquidacion?: string;
  readonly subTotal?: number;
  readonly importeIva?: number;
  readonly operacionConIva?: number;
  readonly coe?: number;
  readonly totalDeducciones?: number;
  readonly totalPercepciones?: number;
}

export interface LsgBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly cuitComprador: number;
  readonly nroIngBrutoComprador: number;
  readonly cuitVendedor: number;
  readonly nroActVendedor: number;
  readonly nroIngBrutoVendedor: number;
  readonly actuaCorredor?: 'S' | 'N';
  readonly liquidaCorredor: 'S' | 'N';
  readonly cuitCorredor?: number;
  readonly nroIngBrutoCorredor?: number;
  readonly codGrano: number;
  readonly pesoNetoEnTn: number;
  readonly campania: number;
  readonly fechaPrecioOperacion: string;
  readonly codPuerto: number;
  readonly descripcionPuertoLocalidad?: string;
  readonly otraLocalidad?: string;
  readonly precioReferenciaTn: number;
  readonly precioOperacionTn: number;
  readonly alicuotaIvaOperacion: number;
  readonly deduccion?: readonly LsgDeduccionType[];
  readonly percepcion?: readonly LsgPercepcionType[];
  readonly totalDeducciones?: number;
  readonly todalPercepciones?: number;
  readonly codProvinciaOperacion: number;
  readonly codLocalidadOperacion: number;
  readonly localidadEmision: string;
  readonly nroContrato?: number;
  readonly facturaPapel?: LsgFacturaPapelBaseType;
  readonly estado?: string;
  readonly datosAdicionales?: string;
}

export interface LsgConsultaRespType {
  readonly oReturn: LsgConsultaReturnType;
}

export interface LsgConsultaReturnType {
  readonly liquidaciones?: readonly LsgLiquidacionesType[];
  readonly pdf?: string;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LsgDeduccionType {
  readonly detalleAclaratoria: string;
  readonly baseCalculo: number;
  readonly alicuotaIVA: number;
}

export interface LsgFacturaPapelBaseType {
  readonly nroCAI: number;
  readonly nroFacturaPapel: number;
  readonly fechaFactura: string;
  readonly tipoComprobante: '1' | '34' | '51' | '63' | '39';
}

export interface LsgFusionType {
  readonly nroIngBrutos: number;
  readonly nroActividad: number;
}

export interface LsgLiqBaseType {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly numeroContrato?: number;
  readonly cuitComprador: number;
  readonly nroIngBrutoComprador: number;
  readonly codPuerto: number;
  readonly desPuertoLocalidad?: string;
  readonly codGrano: number;
  readonly cantidadTn: number;
  readonly cuitVendedor: number;
  readonly nroActVendedor: number;
  readonly nroIngBrutoVendedor: number;
  readonly actuaCorredor?: 'S' | 'N';
  readonly liquidaCorredor: 'S' | 'N';
  readonly cuitCorredor?: number;
  readonly nroIngBrutoCorredor?: number;
  readonly fechaPrecioOperacion: string;
  readonly precioRefTn: number;
  readonly precioOperacion: number;
  readonly alicIvaOperacion?: number;
  readonly campaniaPPal: number;
  readonly codLocalidad: number;
  readonly codProvincia: number;
  readonly deduccion?: readonly LsgDeduccionType[];
  readonly percepcion?: readonly LsgPercepcionType[];
  readonly opcionales?: LpgArrOpcionalType;
  readonly datosAdicionales?: string;
}

export interface LsgLiqReqType {
  readonly auth: LpgAuthType;
  readonly liqSecundariaBase: LsgLiqBaseType;
  readonly facturaPapel?: LsgFacturaPapelBaseType;
}

export interface LsgLiquidacionesType {
  readonly liquidacion?: LsgBaseType;
  readonly autorizacion?: LsgResp2Type;
  readonly ajuste?: LsgAjusteBaseRespType;
}

export interface LsgPercepcionType {
  readonly detalleAclaratoria: string;
  readonly baseCalculo: number;
  readonly alicuota: number;
}

export interface LsgResp2Type {
  readonly ptoEmision: number;
  readonly nroOrden: number;
  readonly fechaLiquidacion?: string;
  readonly precioOperacion?: number;
  readonly subtotal?: number;
  readonly importeIva?: number;
  readonly operacionConIva?: number;
  readonly coe?: number;
  readonly coeAjustado?: number;
  readonly datosAdicionales?: string;
}

export interface LsgRespType {
  readonly oReturn: LsgReturnType;
}

export interface LsgReturnType {
  readonly autorizacion?: LsgAutorizacionRespType;
  readonly errores?: LpgArrErrorType;
  readonly erroresFormato?: LpgArrErrorType;
  readonly eventos?: LpgArrEventoType;
}

export interface LsgTotalesUnificadosType {
  readonly subtotalCredDeb?: number;
  readonly subtotalGeneral?: number;
  readonly iva105?: number;
  readonly iva21?: number;
  readonly totalBasePercepciones?: number;
  readonly importeNeto?: number;
  readonly pagoSegunCondicion?: number;
}

export interface dummyRespType {
  readonly return: returnDummyRespType;
}

export interface returnDummyRespType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

/** Liquidación primaria y secundaria de granos, y certificados de depósito. */
export interface Service_wslpg {
  /** Metodo que permite evaluar el estado del webservice. */
  readonly dummy: Query<Readonly<Record<string, never>>, dummyRespType>;
  /** Metodo que permite autorizar una iquidacion */
  readonly liquidacionAutorizar: Write<Omit<LpgLiqReqType, 'auth'>, LpgLiqRespType>;
  /** Metodo que retorna las provincias habilitadas */
  readonly provinciasConsultar: Query<Readonly<Record<string, never>>, LpgProvinciasRespType>;
  /** Metodo que retorna las localidades vinculadas a una provincia */
  readonly localidadXProvinciaConsultar: Query<Omit<LpgLocalidadReqType, 'auth'>, LpgLocalidadesRespType>;
  /** Metodo que retorna las operaciones disponibles para determinada actividad. */
  readonly tipoOperacionXActividadConsultar: Query<Omit<LpgTipoOperacionReqType, 'auth'>, LpgTipoOperacionRespType>;
  /** Metodo que retorna los puertos habilitados */
  readonly puertoConsultar: Query<Readonly<Record<string, never>>, LpgPuertoRespType>;
  /** Metodo que retorna todas las actividades */
  readonly tipoActividadConsultar: Query<Readonly<Record<string, never>>, LpgTipoActividadRespType>;
  /** Metodo que retorna las actividades del cuit representado */
  readonly tipoActividadRepresentadoConsultar: Query<Readonly<Record<string, never>>, LpgTipoActividadRespType>;
  /** Metodo que retorna los tipos de certificados de deposito a liquidar. */
  readonly tipoCertificadoDepositoConsultar: Query<Readonly<Record<string, never>>, LpgTipoCertDepRespType>;
  /** Metodo que retorna los tipos de retenciones */
  readonly tipoRetencionConsultar: Query<Readonly<Record<string, never>>, LpgTipoRetencionRespType>;
  /** Metodo que retorna los tipos de deducciones */
  readonly tipoDeduccionConsultar: Query<Readonly<Record<string, never>>, LpgTipoDeduccionRespType>;
  /** Metodo que retorna los tipos de granos */
  readonly tipoGranoConsultar: Query<Readonly<Record<string, never>>, LpgTipoGranoRespType>;
  /** Metodo que retorna los distintos grados posibles a informar sobre el grano de referencia informado */
  readonly codigoGradoReferenciaConsultar: Query<Readonly<Record<string, never>>, LpgGradoRefRespType>;
  /** Metodo que retorna los distintos grados posibles a informar para un grano determinado e informado com mercaderia entregada. */
  readonly codigoGradoEntregadoXTipoGranoConsultar: Query<Omit<LpgGradoEntReqType, 'auth'>, LpgGradoEntRespType>;
  /** Metodo que permite consultar las campanias posibles de informar en el alta de una liquidacion */
  readonly campaniasConsultar: Query<Readonly<Record<string, never>>, LpgCampaniaRespType>;
  /** Metodo que retorna una liquidacion pasando por parametro el nro de comprobante.generado. */
  readonly liquidacionXCoeConsultar: Query<Omit<LpgLiqConsXCoeReqType, 'auth'>, LpgLiqConsRespType>;
  /** Metodo que retorna una liquidacion pasando por parametro el nro de orden. */
  readonly liquidacionXNroOrdenConsultar: Query<Omit<LpgLiqConsXNroOrdenReqType, 'auth'>, LpgLiqConsRespType>;
  /** Metodo que retorna el identificador de la ultima liquidacion enviada y autorizada */
  readonly liquidacionUltimoNroOrdenConsultar: Query<Omit<LpgLiqUltNroOrdenReqType, 'auth'>, LpgLiqUltNroOrdenRespType>;
  readonly liquidacionAnular: Write<Omit<LpgAnulacionReqType, 'auth'>, LpgAnulacionRespType>;
  readonly liquidacionAjustarUnificado: Write<Omit<LpgAjusteUnificadoReqType, 'auth'>, LpgAjustarUnificadoRespType>;
  readonly liquidacionAjustarContrato: Write<Omit<LpgAjusteContratoReqType, 'auth'>, LpgAjustarContratoRespType>;
  readonly ajusteXCoeConsultar: Query<Omit<LpgAjusteXcoeConsReqType, 'auth'>, LpgAjusteXcoeConsRespType>;
  readonly asociarLiquidacionAContrato: Write<
    Omit<LpgAsociarLiqAContratoReqType, 'auth'>,
    LpgAsociarLiqAContratoRespType
  >;
  readonly liquidacionPorContratoConsultar: Query<
    Omit<LpgLiqPorContratoConsReqType, 'auth'>,
    LpgLiqPorContratoConsRespType
  >;
  readonly ajustePorContratoConsultar: Query<
    Omit<LpgAjustePorContratoReqType, 'auth'>,
    LpgAjustePorContratoConsultarRespType
  >;
  readonly ajusteXNroOrdenConsultar: Query<Omit<LpgAjusteXNroOrdenConsReqType, 'auth'>, LpgAjusteXNroOrdenRespType>;
  readonly lsgAutorizar: Write<Omit<LsgLiqReqType, 'auth'>, LsgRespType>;
  readonly lsgConsultarXCoe: Query<Omit<LpgLiqConsXCoeReqType, 'auth'>, LsgConsultaRespType>;
  readonly lsgConsultarXNroOrden: Query<Omit<LpgLiqConsXNroOrdenReqType, 'auth'>, LsgConsultaRespType>;
  readonly lsgConsultarUltimoNroOrden: Query<Omit<LpgLiqUltNroOrdenReqType, 'auth'>, LpgLiqUltNroOrdenRespType>;
  readonly lsgAnular: Write<Omit<LpgLiqConsXCoeReqType, 'auth'>, LpgAnulacionRespType>;
  readonly lsgAjustarXCoe: Write<Omit<LsgAjustarXCoeReqType, 'auth'>, LsgAjustarXCoeContratoRespType>;
  readonly lsgAjustarXContrato: Write<Omit<LsgAjustarXContratoReqType, 'auth'>, LsgAjustarXCoeContratoRespType>;
  readonly lsgAsociarAContrato: Write<Omit<LpgAsociarLiqAContratoReqType, 'auth'>, LsgConsultaRespType>;
  readonly lsgConsultarXContrato: Query<Omit<LpgLiqPorContratoConsReqType, 'auth'>, LpgLiqPorContratoConsRespType>;
  readonly cgAutorizar: Write<Omit<CgAutorizarReqType, 'auth'>, CgAutorizarRespType>;
  readonly cgBuscarCtg: Query<Omit<CgBuscarCtgReqType, 'auth'>, CgBuscarCtgRespType>;
  readonly cgBuscarCertConSaldoDisponible: Query<
    Omit<CgBuscarCertConSaldoDisponibleReqType, 'auth'>,
    CgBuscarCertConSaldoDisponibleRespType
  >;
  readonly cgConsultarUltimoNroOrden: Query<Omit<LpgLiqUltNroOrdenReqType, 'auth'>, LpgLiqUltNroOrdenRespType>;
  readonly cgSolicitarAnulacion: Write<Omit<LpgLiqConsXCoeReqType, 'auth'>, CgSolicitarAnulacionRespType>;
  readonly cgConfirmarAnulacion: Write<Omit<LpgLiqConsXCoeReqType, 'auth'>, CgSolicitarAnulacionRespType>;
  readonly cgConsultarXCoe: Query<Omit<LpgLiqConsXCoeReqType, 'auth'>, CgConsultarRespType>;
  readonly cgConsultarXNroOrden: Query<Omit<LpgLiqConsXNroOrdenReqType, 'auth'>, CgConsultarRespType>;
  readonly cgInformarCalidad: Write<Omit<CgInformarCalidadReqType, 'auth'>, CgConsultarRespType>;
  readonly lpgAutorizarAnticipo: Write<Omit<LpgAutorizarAnticipoReqType, 'auth'>, LpgLiqRespType>;
  readonly lpgCancelarAnticipo: Write<Omit<LpgCancelarAnticipoReqType, 'auth'>, LpgLiqConsRespType>;
  readonly lpgAnularContraDocumento: Write<Omit<LpgAnularContraDocumentoReqType, 'auth'>, LpgLiqConsRespType>;
  readonly lsgAnularContraDocumento: Write<Omit<LpgAnularContraDocumentoReqType, 'auth'>, LpgLiqConsRespType>;
}
