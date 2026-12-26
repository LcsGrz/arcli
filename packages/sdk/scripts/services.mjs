/**
 * Los servicios que trae el SDK. Lo demás sale de sus WSDL, que se bajan de `url` y quedan en
 * `src/arca/services/<servicio>/wsdl`. `writes` son las operaciones que emiten, informan o aceptan algo: no se pueden
 * cancelar. `notes` es lo que hay que saber antes de llamar a una operación. Una que no está ahí ni parece una consulta (`READS`) frena la generación.
 */
const NET = { produccion: 'https://servicios1.afip.gov.ar', testing: 'https://wswhomo.afip.gov.ar' };
const PADRON = { produccion: 'https://aws.afip.gov.ar', testing: 'https://awshomo.afip.gov.ar' };
const JAVA = { produccion: 'https://serviciosjava.afip.gob.ar', testing: 'https://fwshomo.afip.gov.ar' };

const at = (hosts, path) => ({ produccion: `${hosts.produccion}${path}`, testing: `${hosts.testing}${path}` });

export const READS =
  /^(FEParamGet|FEComp(Consultar|TotXRequest|UltimoAutorizado)$|FEXGet|FEXCheck_Permiso$|BFEGet|cgBuscar|cgConsultar|lsgConsultar|SEGGet|consultaCPEFerroviariaPorNroOperativo$|consulta$|Consulta(CantCuit|CodResp|CondRet|Historica|Obs|Rectificada)$|consultar|obtenerRemitos$|getPersona|getIdPersona|getParameter|GetAll(ByPublicacion)?$|GetPublicacion|ComprobanteConstatar$)|Consultar$|dummy$/i;

export const SERVICES = {
  djprocessorcontribuyente: {
    title: 'Presentar declaraciones juradas',
    url: at(PADRON, '/setiws/webservices/uploadPresentacionService'),
    writes: ['upload'],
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
  wsseg: {
    title: 'Seguros de caución',
    url: at(NET, '/wsseg/service.asmx'),
    writes: ['SEGAuthorize'],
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
