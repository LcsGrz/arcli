/**
 * Los servicios que trae el SDK. Lo demás sale de sus WSDL, que se bajan de `url` y quedan en
 * `src/arca/services/<servicio>/wsdl`. `writes` son las operaciones que emiten, informan o aceptan algo: no se pueden
 * cancelar. `notes` es lo que hay que saber antes de llamar a una operación. Una que no está ahí ni parece una consulta (`READS`) frena la generación.
 * `reads` son las consultas con un nombre que `READS` no reconoce, y `writes` gana sobre `READS`: algunas se llaman `consultar` y dejan algo en ARCA. `publishedIn` va si ARCA publica el WSDL en un solo entorno.
 * `withoutCuit`, si la credencial no lo lleva.
 */
const NET = { produccion: 'https://servicios1.afip.gov.ar', testing: 'https://wswhomo.afip.gov.ar' };
const PADRON = { produccion: 'https://aws.afip.gov.ar', testing: 'https://awshomo.afip.gov.ar' };
const JAVA = { produccion: 'https://serviciosjava.afip.gob.ar', testing: 'https://fwshomo.afip.gov.ar' };

const ADUANA = { produccion: 'https://servicios3.arca.gob.ar', testing: 'https://testdia.afip.gov.ar' };

const at = (hosts, path) => ({ produccion: `${hosts.produccion}${path}`, testing: `${hosts.testing}${path}` });

export const READS =
  /^(FEParamGet|FEComp(Consultar|TotXRequest|UltimoAutorizado)$|FEXGet|FEXCheck_Permiso$|BFEGet|cgBuscar|cgConsultar|lsgConsultar|SEGGet|consultaCPEFerroviariaPorNroOperativo$|consulta$|Consulta(CantCuit|CodResp|CondRet|Historica|Obs|Rectificada)$|consultar|obtenerRemitos$|getPersona|getIdPersona|getParameter|GetAll(ByPublicacion)?$|GetPublicacion|ComprobanteConstatar$)|Consultar$|dummy$/i;

export const SERVICES = {
  djprocessorcontribuyente: {
    title: 'Presentar declaraciones juradas',
    url: at(PADRON, '/setiws/webservices/uploadPresentacionService'),
    writes: ['upload'],
  },
  'miargentina-ws': {
    title: 'Información laboral de un trabajador',
    reads: ['ObtenerInformacionLaboral'],
    url: {
      produccion: 'https://wswss.afip.gob.ar/miargentina-ws/servicios.asmx',
      testing: 'https://webserviceshomoext.afip.gob.ar/miargentina-ws/servicios.asmx',
    },
  },
  'sire-ws': {
    title: 'Certificados de retención de IVA (SIRE)',
    url: {
      produccion: 'https://ws-aplicativos-reca.afip.gob.ar/sire/ws/v1/c2005/2005',
      testing: 'https://ws-aplicativos-reca.homo.afip.gob.ar/sire/ws/v1/c2005/2005',
    },
    writes: ['anular', 'emitir'],
  },
  veconsumerws: {
    title: 'Comunicaciones del Domicilio Fiscal Electrónico',
    url: {
      produccion: 'https://infraestructura.afip.gob.ar/ve-ws/services/veconsumer',
      testing: 'https://stable-middleware-tecno-ext.afip.gob.ar/ve-ws/services/veconsumer',
    },
    notes: {
      consumirComunicacion:
        'Leer una comunicación equivale a notificarse: ARCA la da por leída y la notificación queda perfeccionada ese día, o el hábil siguiente (RG 4280, art. 7). Puede hacer correr plazos legales. `consultarComunicaciones` las lista sin abrirlas; sin abrir, quedan notificadas el lunes siguiente a la publicación.',
    },
    writes: ['consumirComunicacion'],
  },
  wDigDepFiel: {
    title: 'Aduana: avisos de digitalización del depositario fiel',
    url: at(ADUANA, '/Dia/Ws/wDigDepFiel/wDigDepFiel.asmx'),
    writes: ['AvisoDigit', 'AvisoRecepAcept'],
  },
  wEnysa: {
    title: 'Aduana: vehículos que entran y salen del país',
    reads: ['ConsultaDatosVehiculo', 'GetVersion'],
    url: at(ADUANA, '/Dia/Ws/wEnysa/wEnysa.asmx'),
    withoutCuit: true,
    writes: ['CargaDatosVehiculo', 'CargaEventoEntradaSalida', 'NotificaSalidaObservada'],
  },
  wGesTabRef: {
    title: 'Aduana: tablas de referencia',
    reads: [
      'ListaDatoComplementario',
      'DocumentosVigentes',
      'ListaArancel',
      'ListaDescripcion',
      'ListaDescripcionDecodificacion',
      'ListaEmpresas',
      'ListaLugaresOperativos',
      'ListaPaisesAduanas',
      'ListaTablasReferencia',
      'ListaTablasReferenciaServicio',
      'ListaVigencias',
    ],
    url: at(ADUANA, '/Dia/Ws/wgesTabRef/wgesTabRef.asmx'),
  },
  wconsdepfiel: {
    title: 'Aduana: legajos del depositario fiel',
    reads: ['ListaEstado', 'PndListaEndo'],
    url: at(ADUANA, '/Dia/Ws/wConsDepFiel/wConsDepFiel.asmx'),
  },
  wdepMovimientos: {
    title: 'Aduana: movimientos de depósitos',
    reads: ['WdepListaTitulosPorContenedor', 'WdepListarRutas'],
    url: at(ADUANA, '/Dia/Ws/wdepMovimientos/wdepMovimientos.asmx'),
    writes: ['WdepIngresos', 'WdepSalidas', 'WdepSalidasPorMT'],
  },
  wdiautides: {
    title: 'Aduana: precintos electrónicos de tránsito (PEMA)',
    reads: ['ConsultaContenedor', 'ConsultaDatosATA', 'ConsultaDispositivo', 'ConsultaPemaPadron'],
    url: at(ADUANA, '/Dia/Ws/WDiaUtiDES/WDiaUtiDES.asmx'),
    writes: ['ActualizaDispositivo', 'InicioCargaSuelta', 'NovedadDispositivo'],
  },
  wgesinv: {
    title: 'Aduana: despachos que aprueba el INV',
    notes: Object.fromEntries(
      ['ConsultaDespachosPendientes', 'ConsultaVUCEAPendientes'].map((name) => [
        name,
        'Trae lo que tiene novedades sin transmitir. El manual no aclara si después de contestar las da por transmitidas, así que cuenta como escritura: guardá la respuesta.',
      ]),
    ),
    reads: ['ConsultaIdTransaccionDespacho'],
    url: at(ADUANA, '/Dia/Ws/WGesINV/WGesINV.asmx'),
    writes: [
      'AprobarDespacho',
      'AsignarEstadoVUCEA',
      'ConsultaDespachosPendientes',
      'ConsultaVUCEAPendientes',
      'DenegarDespacho',
    ],
  },
  wgesprecintosdepfis: {
    title: 'Aduana: precintos electrónicos de depósitos',
    reads: ['ConsultaCemaPadron'],
    url: at(ADUANA, '/Dia/Ws/wgesprecintosdepfis/wgesprecintosdepfis.asmx'),
    writes: ['InformarEstadoPrecintos', 'IniciarMonitoreo', 'NovedadPrecinto', 'TerminarMonitoreo'],
  },
  wgestiendaslibres: {
    title: 'Aduana: tiendas libres',
    reads: ['GetMovimiento'],
    url: {
      produccion: 'https://webservicesadu.afip.gob.ar/diav2/wgestiendaslibres/wgestiendaslibres.asmx',
      testing: 'https://wsaduhomoext.afip.gob.ar/diav2/wgestiendaslibres/wgestiendaslibres.asmx',
    },
    writes: [
      'ArmarPack',
      'CambiarCodigoProducto',
      'DesarmarPack',
      'DestruirMercaderia',
      'DevolverMercaderia',
      'IngresarMercaderia',
      'RegistrarJustificacionDIFE',
      'RegistrarNotaDebitoCredito',
      'SalidaParticular',
      'TrasladarMercaderia',
      'VentaMercaderia',
    ],
  },
  ws_sr_constancia_inscripcion: {
    title: 'Constancia de inscripción',
    url: at(PADRON, '/sr-padron/webservices/personaServiceA5'),
  },
  ws_sr_padron_a10: { title: 'Padrón, alcance 10', url: at(PADRON, '/sr-padron/webservices/personaServiceA10') },
  ws_sr_padron_a100: {
    title: 'Tablas del padrón',
    url: at(PADRON, '/sr-parametros/webservices/parameterServiceA100'),
  },
  ws_sr_padron_a13: { title: 'Padrón, alcance 13', url: at(PADRON, '/sr-padron/webservices/personaServiceA13') },
  ws_sr_padron_a4: { title: 'Padrón, alcance 4', url: at(PADRON, '/sr-padron/webservices/personaServiceA4') },
  wsaa: {
    title: 'Login. Para entrar, `ArcaAccess`',
    url: {
      produccion: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
      testing: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    },
    writes: ['loginCms'],
  },
  wsagr: { title: 'Situación de un proveedor para retenerle (Reproweb)', url: at(NET, '/wsagr/wsagr.asmx') },
  wsapoc: {
    title: 'Contribuyentes apócrifos',
    notes: {
      GetAll: 'Trae la lista entera y ARCA puede tardar cerca de un minuto: pasale un `plazoMs` de 90 segundos o más.',
      GetAllByPublicacion:
        'Las fechas van como `DD/MM/AAAA`. Tarda como `GetAll`, y si recién se pidió otra lista ARCA contesta el `codigo` 300, ocupado.',
      GetPublicacionAPOC:
        'Si el CUIT no figura, `codigo` es `0` y la lista viene vacía. Otro `codigo` es un error, no una respuesta sobre el CUIT.',
    },
    url: {
      produccion: 'https://eapoc-ws.afip.gob.ar/service.asmx',
      testing: 'https://eapoc-ws-qaext.afip.gob.ar/service.asmx',
    },
  },
  wsbfe: { title: 'Bonos fiscales electrónicos', url: at(NET, '/wsbfev1/service.asmx'), writes: ['BFEAuthorize'] },
  wscdc: { title: 'Constatación de comprobantes', url: at(NET, '/WSCDC/service.asmx') },
  wscec: {
    title: 'Exportaciones de economía del conocimiento',
    publishedIn: 'produccion',
    notes: Object.fromEntries(
      ['consultarComprobantesExpoInscripcion', 'consultarComprobantesExpoPeriodo'].map((name) => [
        name,
        'Da de alta una consulta en ARCA, que puede seguir corriendo después de contestar, y no se puede repetir mientras esté pendiente. Si no hubo respuesta, buscala con `obtenerConsultas`; el resultado se trae con `consultarComprobantesExpoCodigoConsulta`.',
      ]),
    ),
    reads: ['obtenerConsultas'],
    url: at(JAVA, '/wscec/CECService'),
    writes: ['consultarComprobantesExpoInscripcion', 'consultarComprobantesExpoPeriodo'],
  },
  wscpe: {
    title: 'Carta de porte electrónica',
    url: {
      produccion: 'https://cpea-ws.afip.gob.ar/wscpe/services/soap',
      testing: 'https://cpea-ws-qaext.afip.gob.ar/wscpe/services/soap',
    },
    writes: [
      'aceptarEmisionDG',
      'aceptarEmisionDestinoDG',
      'anularCPE',
      'anularCPEEmisionDestinoDG',
      'autorizarCPEAutomotor',
      'autorizarCPEAutomotorDG',
      'autorizarCPEDuctosDG',
      'autorizarCPEEmisionDestinoDG',
      'autorizarCPEFerroviaria',
      'autorizarCPEFerroviariaDG',
      'cerrarContingenciaCPE',
      'cerrarContingenciaCPEEmisionDestinoDG',
      'confirmacionDefinitivaCPEAutomotor',
      'confirmacionDefinitivaCPEAutomotorDG',
      'confirmacionDefinitivaCPEDuctosDG',
      'confirmacionDefinitivaCPEFerroviaria',
      'confirmacionDefinitivaCPEFerroviariaDG',
      'confirmarArriboCPE',
      'descargadoDestinoCPE',
      'descargadoDestinoCPEEmisionDestinoDG',
      'desvioCPEAutomotor',
      'desvioCPEAutomotorDG',
      'desvioCPEFerroviaria',
      'desvioCPEFerroviariaDG',
      'editarCPEAutomotor',
      'editarCPEConfirmadaAutomotor',
      'editarCPEConfirmadaDuctos',
      'editarCPEConfirmadaFerroviaria',
      'editarCPEDGAutomotor',
      'editarCPEDGConfirmadaAutomotor',
      'editarCPEDGConfirmadaFerroviaria',
      'editarCPEDGDuctos',
      'editarCPEDGFerroviaria',
      'editarCPEFerroviaria',
      'informarContingencia',
      'informarContingenciaEmisionDestinoDG',
      'nuevoDestinoDestinatarioCPEAutomotor',
      'nuevoDestinoDestinatarioCPEAutomotorDG',
      'nuevoDestinoDestinatarioCPEEmisionDestinoDG',
      'nuevoDestinoDestinatarioCPEFerroviaria',
      'nuevoDestinoDestinatarioCPEFerroviariaDG',
      'rechazarEmisionDG',
      'rechazarEmisionDestinoDG',
      'rechazoCPE',
      'regresoOrigenCPEAutomotor',
      'regresoOrigenCPEAutomotorDG',
      'regresoOrigenCPEEmisionDestinoDG',
      'regresoOrigenCPEFerroviaria',
      'regresoOrigenCPEFerroviariaDG',
    ],
  },
  wscta: {
    title: 'Certificados de transferencia de automotores',
    publishedIn: 'produccion',
    reads: ['getCertificadoPDF', 'getListCertificatesByDomain'],
    url: at(JAVA, '/wscta/services/CertificadoDNRPAService'),
    writes: ['aprobarCertificado', 'rechazarCertificado'],
  },
  wsct: { title: 'Comprobantes de turismo', url: at(JAVA, '/wsct/CTService'), writes: ['autorizarComprobante'] },
  wsfe: {
    title: 'Factura electrónica A, B, C, M y FCE',
    url: at(NET, '/wsfev1/service.asmx'),
    writes: ['FECAEARegInformativo', 'FECAEASinMovimientoInformar', 'FECAEASolicitar', 'FECAESolicitar'],
  },
  wsfecred: {
    title: 'Registro de Facturas de Crédito Electrónicas',
    url: at(JAVA, '/wsfecred/FECredService'),
    writes: [
      'aceptarFECred',
      'informarCancelacionTotalFECred',
      'informarFacturaAgtDptoCltv',
      'modificarOpcionTransferencia',
      'rechazarFECred',
      'rechazarNotaDC',
    ],
  },
  wsfex: {
    title: 'Factura electrónica de exportación',
    url: at(NET, '/wsfexv1/service.asmx'),
    writes: ['FEXAuthorize'],
  },
  wsicdb: {
    title: 'Beneficios del impuesto a los débitos y créditos',
    url: at(JAVA, '/wsicdb/IcdbService'),
  },
  wsjaza: {
    title: 'Juegos de azar',
    url: at(JAVA, '/wsjaza/JAZAService'),
    writes: [
      'informarLoteME',
      'informarResumenDiaME',
      'informarResumenDiaOtros',
      'removerResumenDiaME',
      'responderSolicitudME',
    ],
  },
  wslca: {
    title: 'Liquidación de caña de azúcar',
    url: at(JAVA, '/wslca/services/soap'),
    writes: ['generarAjusteFisico', 'generarAjustePrecio', 'generarLiquidacion'],
  },
  wslpg: {
    title: 'Liquidación primaria y secundaria de granos, y certificados de depósito',
    url: at(JAVA, '/wslpg/LpgService'),
    writes: [
      'asociarLiquidacionAContrato',
      'cgAutorizar',
      // Confirma la anulación que pidió otro: el certificado queda anulado.
      'cgConfirmarAnulacion',
      'cgInformarCalidad',
      // Hasta el día 15 del mes siguiente anula en el momento, sin confirmación.
      'cgSolicitarAnulacion',
      'liquidacionAjustarContrato',
      'liquidacionAjustarUnificado',
      'liquidacionAnular',
      'liquidacionAutorizar',
      'lpgAnularContraDocumento',
      'lpgAutorizarAnticipo',
      // Contesta lo mismo que una consulta, pero cancela el anticipo.
      'lpgCancelarAnticipo',
      'lsgAjustarXCoe',
      'lsgAjustarXContrato',
      'lsgAnular',
      'lsgAnularContraDocumento',
      'lsgAsociarAContrato',
      'lsgAutorizar',
    ],
  },
  wslsp: {
    title: 'Liquidaciones del sector pecuario y avícola',
    url: at(JAVA, '/wslsp/LspService'),
    writes: ['generarAjuste', 'generarAjusteAvicola', 'generarLiquidacion', 'generarLiquidacionAvicola'],
  },
  wsltv: {
    title: 'Liquidación de tabaco verde',
    url: at(JAVA, '/wsltv/LtvService'),
    writes: ['ajustarLiquidacion', 'generarAjusteFisico', 'generarLiquidacion'],
  },
  wslum: {
    title: 'Liquidación mensual única de leche',
    url: at(JAVA, '/wslum/LumService'),
    writes: ['generarLiquidacion'],
  },
  wsmtxca: {
    // El WSDL de testing viene sin los tipos (25/12/2026): se usan los de producción.
    brokenTypes: 'testing',
    title: 'Factura electrónica con detalle de ítems',
    url: at(JAVA, '/wsmtxca/services/MTXCAService'),
    writes: [
      'autorizarAjusteIVA',
      'autorizarComprobante',
      'informarAjusteIVACAEA',
      'informarCAEANoUtilizado',
      'informarCAEANoUtilizadoPtoVta',
      'informarComprobanteCAEA',
      'solicitarCAEA',
    ],
  },
  wsremazucar: {
    title: 'Remito electrónico de azúcar',
    url: at(JAVA, '/wsremazucar/RemAzucarService'),
    writes: [
      'autorizarRemitoTitular',
      'confirmarExportacionMercaderia',
      'confirmarRecepcionMercaderia',
      'convalidarEmisor',
      'corregirConvalidacionEmisor',
      'emitirRemito',
      'generarRemito',
      'informarContingencia',
      'modificarConductor',
    ],
  },
  wsremcarne: {
    title: 'Remito electrónico cárnico',
    url: at(JAVA, '/wsremcarne/RemCarneService'),
    writes: [
      'anularRemito',
      'autorizarRemito',
      'emitirRemito',
      'generarRemito',
      'generarRemitoImporte',
      'generarRemitoRecNoCateg',
      'generarRemitoRecNoCategImporte',
      'informarContingencia',
      'modificarViaje',
      'registrarRecepcion',
    ],
  },
  wsremharina: {
    title: 'Remito electrónico de harinas de trigo',
    url: at(JAVA, '/wsremharina/RemHarinaService'),
    writes: [
      'anularRemito',
      'autorizarRemito',
      'emitirRemito',
      'generarRemito',
      'informarContingencia',
      'modificarViaje',
      'registrarExportacion',
      'registrarRecepcion',
      'registrarRedestino',
      'registrarReingreso',
    ],
  },
  wsrgiva: {
    title: 'Percepción de IVA en plataformas digitales',
    publishedIn: 'produccion',
    notes: {
      consultarConstanciaPorLote_v2:
        'Según el manual, ARCA le informa la alícuota a cada CUIT consultado con una comunicación digital. No aclara si sale una por consulta, así que cuenta como escritura.',
    },
    url: at(JAVA, '/wsrgiva/services/RegimenPercepcionIVAService'),
    writes: ['consultarConstanciaPorLote_v2'],
  },
  wsseg: {
    title: 'Seguros de caución',
    url: at(NET, '/wsseg/service.asmx'),
    writes: ['SEGAuthorize'],
  },
  wssv: {
    title: 'Aduana: seguimiento de vehículos',
    publishedIn: 'testing',
    reads: ['ListarAlarmas', 'ListarTraslado', 'ListarTrasladosActivos'],
    url: {
      produccion: 'https://wsw.afip.gob.ar/wssv/service.asmx',
      testing: 'https://wswhomo.afip.gov.ar/wssv/service.asmx',
    },
    writes: ['Reporte', 'TrasladoBegin', 'TrasladoEnd'],
  },
  wstabaco: {
    title: 'Régimen tabacalero',
    url: at(JAVA, '/wstabaco/TabacoService'),
    writes: [
      'confirmarCambioTitularSinMovFisico',
      'informarElaboracionProductos',
      'informarExistenciaInicialCata',
      'informarParametrosProductivos',
      'solicitarCambioTitularSinMovFisico',
      'solicitarCathesTabacoElaborado',
      'solicitarCathesTabacoImportado',
      'solicitarDesnaturalizacion',
      'vincularCathesTabacoElaborado',
      'vincularCathesTabacoImportado',
    ],
  },
};
