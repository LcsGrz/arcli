<!-- Generado por `bun run --filter @arcli/sdk referencia`. No se edita a mano. -->

# Referencia de los servicios de ARCA

Las operaciones de esta página son las de ARCA, con sus nombres y sin nada agregado. Se usan desde `arca.servicios` o con `createServices`. Lo que agrega ARCLI está en la [referencia de las ayudas](ayudas.md).

**Escribe** es que emite, informa, acepta o anula algo en ARCA: no se puede cancelar, no se reintenta solo y no está con `soloLectura`. En "Recibe" va lo que se pasa, sin la credencial, que la agrega el SDK; `[]` es una lista y `?`, que es opcional. El detalle de cada campo está en los tipos, y lo muestra el editor.

## `djprocessorcontribuyente`

Presentar declaraciones juradas. Probado contra ARCA testing: solo el estado.

| Operación  | Qué hace    | Recibe                                               |
| ---------- | ----------- | ---------------------------------------------------- |
| `upload`   | **Escribe** | `presentacion`                                       |
| `dummy`    | Consulta    |                                                      |
| `consulta` | Consulta    | `fileName`, `formulario`, `contribuyenteCuit`, `md5` |

## `miargentina-ws`

Información laboral de un trabajador. Probado contra ARCA testing: solo el estado.

| Operación                   | Qué hace | Recibe |
| --------------------------- | -------- | ------ |
| `Dummy`                     | Consulta |        |
| `ObtenerInformacionLaboral` | Consulta | `cuil` |

## `sire-ws`

Certificados de retención de IVA (SIRE). Probado contra ARCA testing: solo el estado.

| Operación                            | Qué hace    | Recibe                                            |
| ------------------------------------ | ----------- | ------------------------------------------------- |
| `dummy`                              | Consulta    |                                                   |
| `emitir`                             | **Escribe** | `certificado`                                     |
| `anular`                             | **Escribe** | `certificadoAnulacion`                            |
| `consultarCertificadoPorNumero`      | Consulta    | `numeroCertificado`                               |
| `consultarCertificadoPorComprobante` | Consulta    | `periodo`, `tipoComprobante`, `numeroComprobante` |

## `veconsumerws`

Comunicaciones del Domicilio Fiscal Electrónico. Probado contra ARCA testing: todo, menos leer una.

| Operación                       | Qué hace    | Recibe                               |
| ------------------------------- | ----------- | ------------------------------------ |
| `consultarComunicaciones`       | Consulta    | `filter`                             |
| `consultarSistemasPublicadores` | Consulta    | `idSistemaPublicador?`               |
| `dummy`                         | Consulta    |                                      |
| `consumirComunicacion`          | **Escribe** | `idComunicacion`, `incluirAdjuntos?` |
| `consultarEstados`              | Consulta    |                                      |

**`consumirComunicacion`.** Leer una comunicación equivale a notificarse: ARCA la da por leída y la notificación queda perfeccionada ese día, o el hábil siguiente (RG 4280, art. 7). Puede hacer correr plazos legales. `consultarComunicaciones` las lista sin abrirlas; sin abrir, quedan notificadas el lunes siguiente a la publicación.

## `wDigDepFiel`

Aduana: avisos de digitalización del depositario fiel. Probado contra ARCA testing: solo el estado.

| Operación         | Qué hace    | Recibe                                                                                                                                                                                                                              |
| ----------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AvisoRecepAcept` | **Escribe** | `nroLegajo?`, `cuitDeclarante?`, `cuitPSAD?`, `cuitIE?`, `codigo?`, `fechaHoraAcept`, `ticket?`, `sigea?`, `nroGuia?`, `fechaGeneracion`, `indLugarFisico?`, `idEnvio?`, `fechaDespacho`, `cantFojas`, `nroReferencia?`, `hashing?` |
| `AvisoDigit`      | **Escribe** | `nroLegajo?`, `cuitDeclarante?`, `cuitPSAD?`, `cuitIE?`, `cuitATA?`, `codigo?`, `url?`, `familias?`, `ticket?`, `hashing?`, `cantidadTotal`, `sigea?`, `nroReferencia?`                                                             |
| `Dummy`           | Consulta    |                                                                                                                                                                                                                                     |

## `wEnysa`

Aduana: vehículos que entran y salen del país. Probado contra ARCA testing: solo el estado.

| Operación                  | Qué hace    | Recibe                                                                          |
| -------------------------- | ----------- | ------------------------------------------------------------------------------- |
| `CargaDatosVehiculo`       | **Escribe** | `datosVehiculo?`                                                                |
| `CargaEventoEntradaSalida` | **Escribe** | `eventoEntradaSalida?`                                                          |
| `NotificaSalidaObservada`  | **Escribe** | `salidaObservada?`                                                              |
| `ConsultaDatosVehiculo`    | Consulta    | `anioFormulario?`, `tipoTransaccion?`, `aduanaFormulario?`, `numeroFormulario?` |
| `GetVersion`               | Consulta    |                                                                                 |
| `Dummy`                    | Consulta    |                                                                                 |

## `wGesTabRef`

Aduana: tablas de referencia. Probado contra ARCA testing: solo el estado.

| Operación                        | Qué hace                  | Recibe          |
| -------------------------------- | ------------------------- | --------------- |
| `ListaDescripcion`               | Consulta                  | `IdReferencia?` |
| `ListaVigencias`                 | Consulta                  | `IdReferencia?` |
| `DocumentosVigentes`             | Consulta, solo en testing |                 |
| `ListaPaisesAduanas`             | Consulta                  | `IdReferencia?` |
| `ListaEmpresas`                  | Consulta                  | `IdReferencia?` |
| `ListaArancel`                   | Consulta                  | `IdReferencia?` |
| `ListaLugaresOperativos`         | Consulta                  | `IdReferencia?` |
| `ListaTablasReferencia`          | Consulta                  |                 |
| `ListaTablasReferenciaServicio`  | Consulta                  | `IdServicio?`   |
| `ListaDescripcionDecodificacion` | Consulta                  | `IdReferencia?` |
| `ListaDatoComplementario`        | Consulta, solo en testing | `IdReferencia?` |
| `ConsultarFechaUltAct`           | Consulta                  | `IdReferencia?` |
| `Dummy`                          | Consulta                  |                 |

## `wconsdepfiel`

Aduana: legajos del depositario fiel. Probado contra ARCA testing: solo el estado.

| Operación      | Qué hace | Recibe               |
| -------------- | -------- | -------------------- |
| `PndListaEndo` | Consulta | `argInPndListaEndo?` |
| `ListaEstado`  | Consulta | `argInListaEstado?`  |
| `Dummy`        | Consulta |                      |

## `wdepMovimientos`

Aduana: movimientos de depósitos. Probado contra ARCA testing: solo el estado.

| Operación                       | Qué hace    | Recibe                              |
| ------------------------------- | ----------- | ----------------------------------- |
| `WdepIngresos`                  | **Escribe** | `argwdepIngresos?`                  |
| `WdepSalidas`                   | **Escribe** | `argwdepSalidas?`                   |
| `WdepSalidasPorMT`              | **Escribe** | `argwdepSalidas?`                   |
| `WdepListarRutas`               | Consulta    | `argwdepListarRutas?`               |
| `WdepListaTitulosPorContenedor` | Consulta    | `argwdepListaTitulosPorContenedor?` |
| `Dummy`                         | Consulta    |                                     |

## `wdiautides`

Aduana: precintos electrónicos de tránsito (PEMA). Probado contra ARCA testing: solo el estado.

| Operación              | Qué hace    | Recibe                         |
| ---------------------- | ----------- | ------------------------------ |
| `ConsultaDispositivo`  | Consulta    | `argIdentificadorDispositivo?` |
| `ConsultaContenedor`   | Consulta    | `argContenedor?`               |
| `ActualizaDispositivo` | **Escribe** | `argDispositivo?`              |
| `InicioCargaSuelta`    | **Escribe** | `argInicioCargaSuelta?`        |
| `ConsultaDatosATA`     | Consulta    | `argCuitATA?`                  |
| `NovedadDispositivo`   | **Escribe** | `argNovedadDispositivo?`       |
| `ConsultaPemaPadron`   | Consulta    | `argConsultaPemaPadron?`       |
| `Dummy`                | Consulta    |                                |

## `wgesinv`

Aduana: despachos que aprueba el INV. Probado contra ARCA testing: solo el estado.

| Operación                       | Qué hace    | Recibe                   |
| ------------------------------- | ----------- | ------------------------ |
| `AprobarDespacho`               | **Escribe** | `argAprobarDespacho?`    |
| `DenegarDespacho`               | **Escribe** | `argDenegarDespacho?`    |
| `AsignarEstadoVUCEA`            | **Escribe** | `argAsignarEstadoVUCEA?` |
| `ConsultaVUCEAPendientes`       | **Escribe** | `argIdTransaccion`       |
| `ConsultaIdTransaccionDespacho` | Consulta    | `argIdDespacho?`         |
| `ConsultaDespachosPendientes`   | **Escribe** | `argIdTransaccion`       |
| `Dummy`                         | Consulta    |                          |

**`ConsultaDespachosPendientes`.** Trae lo que tiene novedades sin transmitir. El manual no aclara si después de contestar las da por transmitidas, así que cuenta como escritura: guardá la respuesta.

**`ConsultaVUCEAPendientes`.** Trae lo que tiene novedades sin transmitir. El manual no aclara si después de contestar las da por transmitidas, así que cuenta como escritura: guardá la respuesta.

## `wgesprecintosdepfis`

Aduana: precintos electrónicos de depósitos. Probado contra ARCA testing: solo el estado.

| Operación                      | Qué hace    | Recibe                        |
| ------------------------------ | ----------- | ----------------------------- |
| `ConsultarPrecintosPendientes` | Consulta    |                               |
| `IniciarMonitoreo`             | **Escribe** | `argIniciarMonitoreo?`        |
| `TerminarMonitoreo`            | **Escribe** | `argTerminarMonitoreo?`       |
| `InformarEstadoPrecintos`      | **Escribe** | `argInformarEstadoPrecintos?` |
| `ConsultarPrecintos`           | Consulta    | `argConsultaPrecintos?`       |
| `NovedadPrecinto`              | **Escribe** | `argPrecinto?`                |
| `ConsultaCemaPadron`           | Consulta    | `argConsulta?`                |
| `Dummy`                        | Consulta    |                               |

## `wgestiendaslibres`

Aduana: tiendas libres. Probado contra ARCA testing: solo el estado.

| Operación                    | Qué hace    | Recibe                                 |
| ---------------------------- | ----------- | -------------------------------------- |
| `IngresarMercaderia`         | **Escribe** | `argIngresarMercaderiaParams?`         |
| `VentaMercaderia`            | **Escribe** | `argVentaMercaderiaParams?`            |
| `TrasladarMercaderia`        | **Escribe** | `argTrasladarMercaderiaParams?`        |
| `DestruirMercaderia`         | **Escribe** | `argDestruirMercaderiaParams?`         |
| `DevolverMercaderia`         | **Escribe** | `argDevolverMercaderiaParams?`         |
| `RegistrarNotaDebitoCredito` | **Escribe** | `argRegistrarNotaDebitoCreditoParams?` |
| `ArmarPack`                  | **Escribe** | `argArmarPackParams?`                  |
| `DesarmarPack`               | **Escribe** | `argDesarmarPackParams?`               |
| `CambiarCodigoProducto`      | **Escribe** | `argCambiarCodigoProductoParams?`      |
| `RegistrarJustificacionDIFE` | **Escribe** | `argRegistrarJustificacionDIFEParams?` |
| `ConsultarStock`             | Consulta    | `argConsultarStockParams?`             |
| `ConsultarMovimientos`       | Consulta    | `argConsultarMovimientosParams?`       |
| `GetMovimiento`              | Consulta    | `argConsultarMovimientosParams?`       |
| `ConsultarPack`              | Consulta    | `argConsultarPackParams?`              |
| `ConsultarDIFE`              | Consulta    | `argConsultarDIFEParams?`              |
| `SalidaParticular`           | **Escribe** | `argSalidaParticularParams?`           |
| `Dummy`                      | Consulta    |                                        |

## `ws_sr_constancia_inscripcion`

Constancia de inscripción. Probado contra ARCA testing: solo el estado.

| Operación           | Qué hace                  | Recibe        |
| ------------------- | ------------------------- | ------------- |
| `getPersona`        | Consulta                  | `idPersona`   |
| `getPersonaList`    | Consulta                  | `idPersona[]` |
| `getPersona_v2`     | Consulta                  | `idPersona`   |
| `dummy`             | Consulta                  |               |
| `getPersona_v3`     | Consulta, solo en testing | `idPersona`   |
| `getPersonaList_v3` | Consulta, solo en testing | `idPersona[]` |
| `getPersonaList_v2` | Consulta                  | `idPersona[]` |

## `ws_sr_padron_a10`

Padrón, alcance 10. Probado contra ARCA testing: solo el estado.

| Operación    | Qué hace | Recibe      |
| ------------ | -------- | ----------- |
| `getPersona` | Consulta | `idPersona` |
| `dummy`      | Consulta |             |

## `ws_sr_padron_a100`

Tablas del padrón. Probado contra ARCA testing: solo el estado.

| Operación                      | Qué hace | Recibe           |
| ------------------------------ | -------- | ---------------- |
| `dummy`                        | Consulta |                  |
| `getParameterCollectionByName` | Consulta | `collectionName` |

## `ws_sr_padron_a13`

Padrón, alcance 13. Probado contra ARCA testing: solo el estado.

| Operación                     | Qué hace | Recibe      |
| ----------------------------- | -------- | ----------- |
| `dummy`                       | Consulta |             |
| `getIdPersonaListByDocumento` | Consulta | `documento` |
| `getPersona`                  | Consulta | `idPersona` |
| `getPersonaV2`                | Consulta | `idPersona` |

## `ws_sr_padron_a4`

Padrón, alcance 4. Probado contra ARCA testing: solo el estado.

| Operación    | Qué hace | Recibe      |
| ------------ | -------- | ----------- |
| `dummy`      | Consulta |             |
| `getPersona` | Consulta | `idPersona` |

## `wsaa`

Login. Para entrar, `ArcaAccess`. Probado contra ARCA testing: todo.

| Operación  | Qué hace    | Recibe |
| ---------- | ----------- | ------ |
| `loginCms` | **Escribe** | `in0`  |

## `wsagr`

Situación de un proveedor para retenerle (Reproweb). Probado contra ARCA testing: solo el estado.

| Operación             | Qué hace | Recibe                |
| --------------------- | -------- | --------------------- |
| `Consulta`            | Consulta | `Periodo?`, `Cuit[]?` |
| `ConsultaHistorica`   | Consulta | `Periodo?`, `Cuit[]?` |
| `ConsultaRectificada` | Consulta | `Periodo?`            |
| `ConsultaCondRet`     | Consulta | `Periodo?`, `Cuit[]?` |
| `ConsultaCodResp`     | Consulta |                       |
| `ConsultaCantCuit`    | Consulta |                       |
| `ConsultaObs`         | Consulta |                       |
| `dummy`               | Consulta |                       |

## `wsapoc`

Contribuyentes apócrifos. Probado contra ARCA testing: todo.

| Operación             | Qué hace | Recibe             |
| --------------------- | -------- | ------------------ |
| `Dummy`               | Consulta |                    |
| `GetAll`              | Consulta |                    |
| `GetPublicacionAPOC`  | Consulta | `cuit`             |
| `GetAllByPublicacion` | Consulta | `desde?`, `hasta?` |

**`GetAll`.** Trae la lista entera y ARCA puede tardar cerca de un minuto: pasale un `plazoMs` de 90 segundos o más.

**`GetAllByPublicacion`.** Las fechas van como `DD/MM/AAAA`. Tarda como `GetAll`, y si recién se pidió otra lista ARCA contesta el `codigo` 300, ocupado.

**`GetPublicacionAPOC`.** Si el CUIT no figura, `codigo` es `0` y la lista viene vacía. Otro `codigo` es un error, no una respuesta sobre el CUIT.

## `wsbfe`

Bonos fiscales electrónicos. Probado contra ARCA testing: todo.

| Operación                          | Qué hace    | Recibe                |
| ---------------------------------- | ----------- | --------------------- |
| `BFEAuthorize`                     | **Escribe** | `Cmp?`                |
| `BFEGetCMP`                        | Consulta    | `Cmp?`                |
| `BFEGetPARAM_Tipo_doc`             | Consulta    |                       |
| `BFEGetPARAM_Tipo_IVA`             | Consulta    |                       |
| `BFEGetPARAM_Tipo_Opc`             | Consulta    |                       |
| `BFEGetPARAM_Zonas`                | Consulta    |                       |
| `BFEGetPARAM_Tipo_Cbte`            | Consulta    |                       |
| `BFEGetPARAM_UMed`                 | Consulta    |                       |
| `BFEGetPARAM_NCM`                  | Consulta    |                       |
| `BFEGetPARAM_MON`                  | Consulta    |                       |
| `BFEGetLast_CMP`                   | Consulta    |                       |
| `BFEDummy`                         | Consulta    |                       |
| `BFEGetLast_ID`                    | Consulta    |                       |
| `BFEGetCotizacion`                 | Consulta    | `MonId?`, `FchCotiz?` |
| `BFEGetPARAM_CondicionIvaReceptor` | Consulta    | `ClaseCmp?`           |

## `wscdc`

Constatación de comprobantes. Probado contra ARCA testing: todo.

| Operación                        | Qué hace | Recibe    |
| -------------------------------- | -------- | --------- |
| `ComprobantesModalidadConsultar` | Consulta |           |
| `ComprobantesTipoConsultar`      | Consulta |           |
| `DocumentosTipoConsultar`        | Consulta |           |
| `OpcionalesTipoConsultar`        | Consulta |           |
| `ComprobanteConstatar`           | Consulta | `CmpReq?` |
| `ComprobanteDummy`               | Consulta |           |

## `wscec`

Exportaciones de economía del conocimiento. Probado contra ARCA testing: nada.

| Operación                                 | Qué hace    | Recibe                      |
| ----------------------------------------- | ----------- | --------------------------- |
| `dummy`                                   | Consulta    |                             |
| `obtenerConsultas`                        | Consulta    | `filtro`, `pagina`          |
| `consultarComprobantesExpoInscripcion`    | **Escribe** | `cuit`, `pagina`            |
| `consultarComprobantesExpoPeriodo`        | **Escribe** | `cuit`, `periodo`, `pagina` |
| `consultarComprobantesExpoCodigoConsulta` | Consulta    | `codigoConsulta`, `pagina`  |

**`consultarComprobantesExpoInscripcion`.** Da de alta una consulta en ARCA, que puede seguir corriendo después de contestar, y no se puede repetir mientras esté pendiente. Si no hubo respuesta, buscala con `obtenerConsultas`; el resultado se trae con `consultarComprobantesExpoCodigoConsulta`.

**`consultarComprobantesExpoPeriodo`.** Da de alta una consulta en ARCA, que puede seguir corriendo después de contestar, y no se puede repetir mientras esté pendiente. Si no hubo respuesta, buscala con `obtenerConsultas`; el resultado se trae con `consultarComprobantesExpoCodigoConsulta`.

## `wscpe`

Carta de porte electrónica. Probado contra ARCA testing: solo el estado.

| Operación                                           | Qué hace    | Recibe                 |
| --------------------------------------------------- | ----------- | ---------------------- |
| `dummy`                                             | Consulta    |                        |
| `consultarProvincias`                               | Consulta    |                        |
| `consultarCategoriasSemillas`                       | Consulta    |                        |
| `consultarVariedadesSemillas`                       | Consulta    | `codGrano?`            |
| `consultarCPEDGPendienteActivacion`                 | Consulta    | `solicitud`            |
| `consultarCPEEmitidasDestinoDGPendientesActivacion` | Consulta    | `solicitud`            |
| `consultarTiposEmbalaje`                            | Consulta    |                        |
| `consultarUnidadesMedida`                           | Consulta    |                        |
| `consultarDerivadosGranarios`                       | Consulta    |                        |
| `consultarLocalidadesPorProvincia`                  | Consulta    | `solicitud`            |
| `consultarDomiciliosPorCUIT`                        | Consulta    | `cuit`                 |
| `consultarLocalidadesProductor`                     | Consulta    | `solicitud`            |
| `consultarTiposGrano`                               | Consulta    |                        |
| `consultarUltNroOrden`                              | Consulta    | `solicitud`            |
| `informarContingencia`                              | **Escribe** | `solicitud`            |
| `informarContingenciaEmisionDestinoDG`              | **Escribe** | `solicitud`            |
| `anularCPE`                                         | **Escribe** | `solicitud`            |
| `anularCPEEmisionDestinoDG`                         | **Escribe** | `solicitud`            |
| `confirmarArriboCPE`                                | **Escribe** | `solicitud`            |
| `rechazoCPE`                                        | **Escribe** | `solicitud`            |
| `descargadoDestinoCPE`                              | **Escribe** | `solicitud`            |
| `descargadoDestinoCPEEmisionDestinoDG`              | **Escribe** | `solicitud`            |
| `aceptarEmisionDG`                                  | **Escribe** | `solicitud`            |
| `rechazarEmisionDG`                                 | **Escribe** | `solicitud`            |
| `aceptarEmisionDestinoDG`                           | **Escribe** | `solicitud`            |
| `rechazarEmisionDestinoDG`                          | **Escribe** | `solicitud`            |
| `consultarCPEPorDestino`                            | Consulta    | `solicitud`            |
| `consultarCPEPPendientesDeResolucion`               | Consulta    | `solicitud`            |
| `cerrarContingenciaCPE`                             | **Escribe** | `solicitud`            |
| `cerrarContingenciaCPEEmisionDestinoDG`             | **Escribe** | `solicitud`            |
| `consultarPlantas`                                  | Consulta    | `solicitud`            |
| `consultarPlantasDG`                                | Consulta    | `solicitud`            |
| `autorizarCPEFerroviaria`                           | **Escribe** | `solicitud`            |
| `autorizarCPEFerroviariaDG`                         | **Escribe** | `solicitud`            |
| `consultarCPEFerroviaria`                           | Consulta    | `solicitud`            |
| `consultarCPEFerroviariaDG`                         | Consulta    | `solicitud`            |
| `consultarCPEAutomotorDG`                           | Consulta    | `solicitud`            |
| `consultarCPEEmisionDestinoDG`                      | Consulta    | `solicitud`            |
| `consultarCPEDuctos`                                | Consulta    | `solicitud`            |
| `nuevoDestinoDestinatarioCPEFerroviaria`            | **Escribe** | `solicitud`            |
| `nuevoDestinoDestinatarioCPEFerroviariaDG`          | **Escribe** | `solicitud`            |
| `nuevoDestinoDestinatarioCPEAutomotorDG`            | **Escribe** | `solicitud`            |
| `nuevoDestinoDestinatarioCPEEmisionDestinoDG`       | **Escribe** | `solicitud`            |
| `regresoOrigenCPEFerroviaria`                       | **Escribe** | `solicitud`            |
| `desvioCPEFerroviaria`                              | **Escribe** | `solicitud`            |
| `desvioCPEFerroviariaDG`                            | **Escribe** | `solicitud`            |
| `desvioCPEAutomotorDG`                              | **Escribe** | `solicitud`            |
| `confirmacionDefinitivaCPEFerroviaria`              | **Escribe** | `solicitud`            |
| `confirmacionDefinitivaCPEFerroviariaDG`            | **Escribe** | `solicitud`            |
| `confirmacionDefinitivaCPEAutomotorDG`              | **Escribe** | `solicitud`            |
| `confirmacionDefinitivaCPEDuctosDG`                 | **Escribe** | `solicitud`            |
| `consultaCPEFerroviariaPorNroOperativo`             | Consulta    | `solicitud`            |
| `editarCPEFerroviaria`                              | **Escribe** | `solicitud`            |
| `editarCPEDGFerroviaria`                            | **Escribe** | `solicitud`            |
| `editarCPEDGAutomotor`                              | **Escribe** | `solicitud`            |
| `editarCPEDGDuctos`                                 | **Escribe** | `solicitud`            |
| `editarCPEConfirmadaFerroviaria`                    | **Escribe** | `solicitud`            |
| `autorizarCPEAutomotor`                             | **Escribe** | `solicitud`            |
| `autorizarCPEAutomotorDG`                           | **Escribe** | `solicitud`            |
| `autorizarCPEDuctosDG`                              | **Escribe** | `solicitud`            |
| `autorizarCPEEmisionDestinoDG`                      | **Escribe** | `solicitud`            |
| `consultarCPEAutomotor`                             | Consulta    | `solicitud`            |
| `nuevoDestinoDestinatarioCPEAutomotor`              | **Escribe** | `solicitud`            |
| `regresoOrigenCPEAutomotor`                         | **Escribe** | `solicitud`            |
| `regresoOrigenCPEAutomotorDG`                       | **Escribe** | `solicitud`            |
| `regresoOrigenCPEFerroviariaDG`                     | **Escribe** | `solicitud`            |
| `regresoOrigenCPEEmisionDestinoDG`                  | **Escribe** | `solicitud`            |
| `desvioCPEAutomotor`                                | **Escribe** | `solicitud`            |
| `confirmacionDefinitivaCPEAutomotor`                | **Escribe** | `solicitud`            |
| `editarCPEAutomotor`                                | **Escribe** | `solicitud`            |
| `editarCPEConfirmadaAutomotor`                      | **Escribe** | `solicitud`            |
| `editarCPEDGConfirmadaAutomotor`                    | **Escribe** | `solicitud`            |
| `editarCPEDGConfirmadaFerroviaria`                  | **Escribe** | `solicitud`            |
| `editarCPEConfirmadaDuctos`                         | **Escribe** | `solicitud`            |
| `consultarRenspa`                                   | Consulta    | `cuit`, `codProvincia` |

## `wsct`

Comprobantes de turismo. Probado contra ARCA testing: todo, menos las monedas.

| Operación                              | Qué hace    | Recibe                                                           |
| -------------------------------------- | ----------- | ---------------------------------------------------------------- |
| `dummy`                                | Consulta    |                                                                  |
| `autorizarComprobante`                 | **Escribe** | `comprobanteRequest`                                             |
| `consultarUltimoComprobanteAutorizado` | Consulta    | `codigoTipoComprobante`, `numeroPuntoVenta`                      |
| `consultarComprobanteTipoPVentaNro`    | Consulta    | `codigoTipoComprobante`, `numeroPuntoVenta`, `numeroComprobante` |
| `consultarPuntosVenta`                 | Consulta    |                                                                  |
| `consultarTiposComprobantes`           | Consulta    |                                                                  |
| `consultarMonedas`                     | Consulta    |                                                                  |
| `consultarCotizacion`                  | Consulta    | `codigoMoneda`, `fechaCotizacion`                                |
| `consultarTiposDocumento`              | Consulta    |                                                                  |
| `consultarPaises`                      | Consulta    |                                                                  |
| `consultarCUITsPaises`                 | Consulta    |                                                                  |
| `consultarTiposIVA`                    | Consulta    |                                                                  |
| `consultarTiposDatosAdicionales`       | Consulta    |                                                                  |
| `consultarTiposTributo`                | Consulta    |                                                                  |
| `consultarCondicionesIVA`              | Consulta    |                                                                  |
| `consultarNovedades`                   | Consulta    |                                                                  |
| `consultarFormasPago`                  | Consulta    |                                                                  |
| `consultarTiposItem`                   | Consulta    |                                                                  |
| `consultarCodigosItemTurismo`          | Consulta    |                                                                  |
| `consultarRelacionEmisorReceptor`      | Consulta    |                                                                  |
| `consultarTiposCuenta`                 | Consulta    |                                                                  |
| `consultarTiposTarjeta`                | Consulta    | `formaPago`                                                      |

## `wscta`

Certificados de transferencia de automotores. Probado contra ARCA testing: nada.

| Operación                     | Qué hace    | Recibe                                     |
| ----------------------------- | ----------- | ------------------------------------------ |
| `dummy`                       | Consulta    |                                            |
| `getCertificadoPDF`           | Consulta    | `nroCertificado`, `nroDominio`             |
| `rechazarCertificado`         | **Escribe** | `nroCertificado`, `registroSeccionalDNRPA` |
| `aprobarCertificado`          | **Escribe** | `nroCertificado`, `registroSeccionalDNRPA` |
| `consultarEstadoCertificado`  | Consulta    | `nroCertificado`, `nroDominio`             |
| `getListCertificatesByDomain` | Consulta    | `nroDominio`                               |

## `wsfe`

Factura electrónica A, B, C, M y FCE. Probado contra ARCA testing: todo, menos informar con CAEA.

| Operación                        | Qué hace    | Recibe                |
| -------------------------------- | ----------- | --------------------- |
| `FECAESolicitar`                 | **Escribe** | `FeCAEReq?`           |
| `FECompTotXRequest`              | Consulta    |                       |
| `FEDummy`                        | Consulta    |                       |
| `FECompUltimoAutorizado`         | Consulta    | `PtoVta`, `CbteTipo`  |
| `FECompConsultar`                | Consulta    | `FeCompConsReq?`      |
| `FECAEARegInformativo`           | **Escribe** | `FeCAEARegInfReq?`    |
| `FECAEASolicitar`                | **Escribe** | `Periodo`, `Orden`    |
| `FECAEASinMovimientoConsultar`   | Consulta    | `CAEA?`, `PtoVta`     |
| `FECAEASinMovimientoInformar`    | **Escribe** | `PtoVta`, `CAEA?`     |
| `FECAEAConsultar`                | Consulta    | `Periodo`, `Orden`    |
| `FEParamGetCotizacion`           | Consulta    | `MonId?`, `FchCotiz?` |
| `FEParamGetTiposTributos`        | Consulta    |                       |
| `FEParamGetTiposMonedas`         | Consulta    |                       |
| `FEParamGetTiposIva`             | Consulta    |                       |
| `FEParamGetTiposOpcional`        | Consulta    |                       |
| `FEParamGetTiposConcepto`        | Consulta    |                       |
| `FEParamGetPtosVenta`            | Consulta    |                       |
| `FEParamGetTiposCbte`            | Consulta    |                       |
| `FEParamGetCondicionIvaReceptor` | Consulta    | `ClaseCmp?`           |
| `FEParamGetTiposDoc`             | Consulta    |                       |
| `FEParamGetTiposPaises`          | Consulta    |                       |
| `FEParamGetActividades`          | Consulta    |                       |

## `wsfecred`

Registro de Facturas de Crédito Electrónicas. Probado contra ARCA testing: las consultas.

| Operación                              | Qué hace    | Recibe                                                                                                                                                                                                                                                                                        |
| -------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dummy`                                | Consulta    |                                                                                                                                                                                                                                                                                               |
| `consultarComprobantes`                | Consulta    | `rolCUITRepresentada`, `CUITContraparte?`, `codTipoCmp?`, `estadoCmp?`, `fecha?`, `codCtaCte?`, `estadoCtaCte?`, `nroPagina?`                                                                                                                                                                 |
| `rechazarNotaDC`                       | **Escribe** | `idComprobante`, `arrayMotivosRechazo`                                                                                                                                                                                                                                                        |
| `consultarCtasCtes`                    | Consulta    | `rolCUITRepresentada`, `CUITContraparte?`, `fecha?`, `estadoCtaCte?`, `nroPagina?`, `opcionTransferencia?`                                                                                                                                                                                    |
| `consultarCtaCte`                      | Consulta    | `idCtaCte`                                                                                                                                                                                                                                                                                    |
| `informarCancelacionTotalFECred`       | **Escribe** | `idCtaCte`, `arrayFormasCancelacion`, `importeCancelacion`                                                                                                                                                                                                                                    |
| `aceptarFECred`                        | **Escribe** | `idCtaCte`, `arrayConfirmarNotasDC?`, `arrayFormasCancelacion?`, `arrayRetenciones?`, `arrayAjustesOperacion?`, `tipoCancelacion?`, `importeCancelado?`, `importeTotalRetPesos?`, `importeEmbargoPesos?`, `saldoAceptado`, `codMoneda`, `cotizacionMonedaUlt`, `informaCBU?`, `CBUComprador?` |
| `rechazarFECred`                       | **Escribe** | `idCtaCte`, `arrayMotivosRechazo`                                                                                                                                                                                                                                                             |
| `informarFacturaAgtDptoCltv`           | **Escribe** | `idCtaCte`, `ctaAgente`                                                                                                                                                                                                                                                                       |
| `consultarFacturasAgtDptoCltv`         | Consulta    | `idCtaCte?`, `filtroFecha?`                                                                                                                                                                                                                                                                   |
| `consultarCuentasEnAgtDptoCltv`        | Consulta    |                                                                                                                                                                                                                                                                                               |
| `consultarObligadoRecepcion`           | Consulta    | `cuitConsultada`                                                                                                                                                                                                                                                                              |
| `consultarTiposRetenciones`            | Consulta    |                                                                                                                                                                                                                                                                                               |
| `consultarTiposMotivosRechazo`         | Consulta    |                                                                                                                                                                                                                                                                                               |
| `consultarTiposFormasCancelacion`      | Consulta    |                                                                                                                                                                                                                                                                                               |
| `obtenerRemitos`                       | Consulta    | `idComprobante`                                                                                                                                                                                                                                                                               |
| `consultarHistorialEstadosComprobante` | Consulta    | `idComprobante`                                                                                                                                                                                                                                                                               |
| `consultarHistorialEstadosCtaCte`      | Consulta    | `idCtaCte`                                                                                                                                                                                                                                                                                    |
| `consultarTiposAjustesOperacion`       | Consulta    |                                                                                                                                                                                                                                                                                               |
| `consultarMontoObligadoRecepcion`      | Consulta    | `cuitConsultada`, `fechaEmision`                                                                                                                                                                                                                                                              |
| `modificarOpcionTransferencia`         | **Escribe** | `idCtaCte`, `opcionTransferencia`                                                                                                                                                                                                                                                             |

## `wsfex`

Factura electrónica de exportación. Probado contra ARCA testing: todo.

| Operación                        | Qué hace    | Recibe                    |
| -------------------------------- | ----------- | ------------------------- |
| `FEXAuthorize`                   | **Escribe** | `Cmp?`                    |
| `FEXGetCMP`                      | Consulta    | `Cmp?`                    |
| `FEXGetPARAM_Cbte_Tipo`          | Consulta    |                           |
| `FEXGetPARAM_Tipo_Expo`          | Consulta    |                           |
| `FEXGetPARAM_Incoterms`          | Consulta    |                           |
| `FEXGetPARAM_Idiomas`            | Consulta    |                           |
| `FEXGetPARAM_UMed`               | Consulta    |                           |
| `FEXGetPARAM_DST_pais`           | Consulta    |                           |
| `FEXGetPARAM_DST_CUIT`           | Consulta    |                           |
| `FEXGetPARAM_MON`                | Consulta    |                           |
| `FEXGetPARAM_MON_CON_COTIZACION` | Consulta    | `Fecha_CTZ?`              |
| `FEXGetLast_CMP`                 | Consulta    |                           |
| `FEXDummy`                       | Consulta    |                           |
| `FEXGetPARAM_Ctz`                | Consulta    | `Mon_id?`, `FchCotiz?`    |
| `FEXGetLast_ID`                  | Consulta    |                           |
| `FEXGetPARAM_PtoVenta`           | Consulta    |                           |
| `FEXCheck_Permiso`               | Consulta    | `ID_Permiso?`, `Dst_merc` |
| `FEXGetPARAM_Opcionales`         | Consulta    |                           |
| `FEXGetPARAM_Actividades`        | Consulta    |                           |

## `wsicdb`

Beneficios del impuesto a los débitos y créditos. Probado contra ARCA testing: solo el estado.

| Operación                       | Qué hace | Recibe      |
| ------------------------------- | -------- | ----------- |
| `dummy`                         | Consulta |             |
| `consultarNovedadesPorFecha`    | Consulta | `solicitud` |
| `consultarEstadoCuentaPorFecha` | Consulta | `solicitud` |
| `consultarBeneficios`           | Consulta |             |
| `consultarEstados`              | Consulta |             |
| `consultarEnteExentoLey25413`   | Consulta | `solicitud` |
| `consultarInscriptosRegistro`   | Consulta |             |
| `consultarEntesExentosLey25413` | Consulta |             |

## `wsjaza`

Juegos de azar. Probado contra ARCA testing: solo el estado.

| Operación                  | Qué hace    | Recibe                                                                                                                                                    |
| -------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dummy`                    | Consulta    |                                                                                                                                                           |
| `informarResumenDiaME`     | **Escribe** | `nroPuntoExplotacion`, `fechaPresentacion`, `nroPresentacion`, `detalleMaquinaElectronica`                                                                |
| `informarResumenDiaOtros`  | **Escribe** | `nroPuntoExplotacion`, `fechaPresentacion`, `nroPresentacion`, `arrayDetallePartidasBingo?`, `arrayCajasConsolidadaMesasVivas?`, `cajaConsolidadaBingos?` |
| `consultarMEInformada`     | Consulta    | `nroPuntoExplotacion`, `fechaPresentacion`, `idMaquina`                                                                                                   |
| `consultarIdsMEInformadas` | Consulta    | `nroPuntoExplotacion`, `fechaPresentacion?`                                                                                                               |
| `consultarIdsMEPendientes` | Consulta    | `nroPuntoExplotacion`                                                                                                                                     |
| `removerResumenDiaME`      | **Escribe** | `nroPuntoExplotacion`, `fechaPresentacion`, `idMaquina`                                                                                                   |
| `responderSolicitudME`     | **Escribe** | `idSolicitud`, `estado`, `detalleMaquinaElectronica?`                                                                                                     |
| `consultarResumenDiaOtros` | Consulta    | `nroPuntoExplotacion`, `fechaPresentacion`                                                                                                                |
| `informarLoteME`           | **Escribe** | `ptoExplotacion`, `arrayME`                                                                                                                               |
| `consultarLoteME`          | Consulta    | `ptoExplotacion`, `nroLoteDesde?`, `nroLoteHasta?`, `fechaDesde?`, `fechaHasta?`                                                                          |

## `wslca`

Liquidación de caña de azúcar. Probado contra ARCA testing: solo el estado.

| Operación                                | Qué hace    | Recibe      |
| ---------------------------------------- | ----------- | ----------- |
| `dummy`                                  | Consulta    |             |
| `consultarProvincias`                    | Consulta    |             |
| `consultarLocalidadesPorProvincia`       | Consulta    | `solicitud` |
| `consultarPuntosVenta`                   | Consulta    |             |
| `consultarUltimoNroComprobantePorPtoVta` | Consulta    | `solicitud` |
| `consultarTiposComprobante`              | Consulta    |             |
| `consultarCondicionesVenta`              | Consulta    |             |
| `consultarMediosPago`                    | Consulta    |             |
| `consultarOtrosConceptos`                | Consulta    |             |
| `consultarTributos`                      | Consulta    |             |
| `generarLiquidacion`                     | **Escribe** | `solicitud` |
| `consultarLiquidacionPorNroComprobante`  | Consulta    | `solicitud` |
| `generarAjustePrecio`                    | **Escribe** | `solicitud` |
| `generarAjusteFisico`                    | **Escribe** | `solicitud` |

## `wslpg`

Liquidación primaria y secundaria de granos, y certificados de depósito. Probado contra ARCA testing: solo el estado.

| Operación                                 | Qué hace    | Recibe                                                                                                                                                                      |
| ----------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dummy`                                   | Consulta    |                                                                                                                                                                             |
| `liquidacionAutorizar`                    | **Escribe** | `liquidacion`, `deducciones?`, `retenciones?`, `percepciones?`                                                                                                              |
| `provinciasConsultar`                     | Consulta    |                                                                                                                                                                             |
| `localidadXProvinciaConsultar`            | Consulta    | `codProvincia`                                                                                                                                                              |
| `tipoOperacionXActividadConsultar`        | Consulta    | `nroActLiquida`                                                                                                                                                             |
| `puertoConsultar`                         | Consulta    |                                                                                                                                                                             |
| `tipoActividadConsultar`                  | Consulta    |                                                                                                                                                                             |
| `tipoActividadRepresentadoConsultar`      | Consulta    |                                                                                                                                                                             |
| `tipoCertificadoDepositoConsultar`        | Consulta    |                                                                                                                                                                             |
| `tipoRetencionConsultar`                  | Consulta    |                                                                                                                                                                             |
| `tipoDeduccionConsultar`                  | Consulta    |                                                                                                                                                                             |
| `tipoGranoConsultar`                      | Consulta    |                                                                                                                                                                             |
| `codigoGradoReferenciaConsultar`          | Consulta    |                                                                                                                                                                             |
| `codigoGradoEntregadoXTipoGranoConsultar` | Consulta    | `codGrano`                                                                                                                                                                  |
| `campaniasConsultar`                      | Consulta    |                                                                                                                                                                             |
| `liquidacionXCoeConsultar`                | Consulta    | `coe`, `pdf?`                                                                                                                                                               |
| `liquidacionXNroOrdenConsultar`           | Consulta    | `ptoEmision`, `nroOrden`                                                                                                                                                    |
| `liquidacionUltimoNroOrdenConsultar`      | Consulta    | `ptoEmision`                                                                                                                                                                |
| `liquidacionAnular`                       | **Escribe** | `coe`                                                                                                                                                                       |
| `liquidacionAjustarUnificado`             | **Escribe** | `ajusteBase`, `ajusteCredito?`, `ajusteDebito?`                                                                                                                             |
| `liquidacionAjustarContrato`              | **Escribe** | `ajusteBase`, `ajusteCredito?`, `ajusteDebito?`                                                                                                                             |
| `ajusteXCoeConsultar`                     | Consulta    | `coe`, `pdf?`                                                                                                                                                               |
| `asociarLiquidacionAContrato`             | **Escribe** | `coe`, `nroContrato`, `cuitComprador`, `cuitVendedor`, `cuitCorredor?`, `codGrano`                                                                                          |
| `liquidacionPorContratoConsultar`         | Consulta    | `nroContrato`, `cuitComprador`, `cuitVendedor`, `cuitCorredor?`, `codGrano`                                                                                                 |
| `ajustePorContratoConsultar`              | Consulta    | `nroContrato`                                                                                                                                                               |
| `ajusteXNroOrdenConsultar`                | Consulta    | `ptoEmision`, `nroOrden`                                                                                                                                                    |
| `lsgAutorizar`                            | **Escribe** | `liqSecundariaBase`, `facturaPapel?`                                                                                                                                        |
| `lsgConsultarXCoe`                        | Consulta    | `coe`, `pdf?`                                                                                                                                                               |
| `lsgConsultarXNroOrden`                   | Consulta    | `ptoEmision`, `nroOrden`                                                                                                                                                    |
| `lsgConsultarUltimoNroOrden`              | Consulta    | `ptoEmision`                                                                                                                                                                |
| `lsgAnular`                               | **Escribe** | `coe`, `pdf?`                                                                                                                                                               |
| `lsgAjustarXCoe`                          | **Escribe** | `coe`, `ptoEmision`, `nroOrden`, `codLocalidad`, `codProvincia`, `ajusteCredito?`, `ajusteDebito?`, `fusion?`                                                               |
| `lsgAjustarXContrato`                     | **Escribe** | `nroContrato`, `ptoEmision`, `nroOrden`, `codLocalidad`, `codProvincia`, `cuitComprador`, `cuitVendedor`, `cuitCorredor?`, `codGrano`, `ajusteCredito?`, `ajusteDebito?`    |
| `lsgAsociarAContrato`                     | **Escribe** | `coe`, `nroContrato`, `cuitComprador`, `cuitVendedor`, `cuitCorredor?`, `codGrano`                                                                                          |
| `lsgConsultarXContrato`                   | Consulta    | `nroContrato`, `cuitComprador`, `cuitVendedor`, `cuitCorredor?`, `codGrano`                                                                                                 |
| `cgAutorizar`                             | **Escribe** | `cabecera`, `primaria?`, `retiroTransferencia?`, `preexistente?`, `preexistenteFusion?`                                                                                     |
| `cgBuscarCtg`                             | Consulta    | `tipoCertificado`, `cuitDepositante`, `nroPlanta?`, `codGrano`, `campania`, `nroCtg?`, `tipoCtg?`, `nroCartaPorte?`, `fechaConfirmacionCtgDes?`, `fechaConfirmacionCtgHas?` |
| `cgBuscarCertConSaldoDisponible`          | Consulta    | `cuitDepositante`, `codGrano`, `campania`, `coe?`, `fechaEmisionDes?`, `fechaEmisionHas?`                                                                                   |
| `cgConsultarUltimoNroOrden`               | Consulta    | `ptoEmision`                                                                                                                                                                |
| `cgSolicitarAnulacion`                    | **Escribe** | `coe`, `pdf?`                                                                                                                                                               |
| `cgConfirmarAnulacion`                    | **Escribe** | `coe`, `pdf?`                                                                                                                                                               |
| `cgConsultarXCoe`                         | Consulta    | `coe`, `pdf?`                                                                                                                                                               |
| `cgConsultarXNroOrden`                    | Consulta    | `ptoEmision`, `nroOrden`                                                                                                                                                    |
| `cgInformarCalidad`                       | **Escribe** | `coe`, `calidad`                                                                                                                                                            |
| `lpgAutorizarAnticipo`                    | **Escribe** | `anticipo`                                                                                                                                                                  |
| `lpgCancelarAnticipo`                     | **Escribe** | `coe`, `ptoEmision`, `nroOrden`, `pdf`                                                                                                                                      |
| `lpgAnularContraDocumento`                | **Escribe** | `anulacionBase`                                                                                                                                                             |
| `lsgAnularContraDocumento`                | **Escribe** | `anulacionBase`                                                                                                                                                             |

## `wslsp`

Liquidaciones del sector pecuario y avícola. Probado contra ARCA testing: solo el estado.

| Operación                                | Qué hace    | Recibe      |
| ---------------------------------------- | ----------- | ----------- |
| `dummy`                                  | Consulta    |             |
| `consultarProvincias`                    | Consulta    |             |
| `consultarLocalidadesPorProvincia`       | Consulta    | `solicitud` |
| `consultarPuntosVenta`                   | Consulta    |             |
| `consultarUltimoNroComprobantePorPtoVta` | Consulta    | `solicitud` |
| `consultarOperaciones`                   | Consulta    |             |
| `consultarTiposComprobante`              | Consulta    |             |
| `consultarTiposLiquidacion`              | Consulta    |             |
| `consultarCaracteresParticipante`        | Consulta    |             |
| `consultarCategorias`                    | Consulta    |             |
| `consultarCategoriasPorMotivo`           | Consulta    | `solicitud` |
| `consultarMotivos`                       | Consulta    |             |
| `consultarRazas`                         | Consulta    |             |
| `consultarCortes`                        | Consulta    |             |
| `consultarGastos`                        | Consulta    |             |
| `consultarTributos`                      | Consulta    |             |
| `generarLiquidacion`                     | **Escribe** | `solicitud` |
| `consultarLiquidacionPorNroComprobante`  | Consulta    | `solicitud` |
| `generarAjuste`                          | **Escribe** | `solicitud` |
| `consultarConceptosAvicola`              | Consulta    |             |
| `generarLiquidacionAvicola`              | **Escribe** | `solicitud` |
| `consultarLiquidacionAvicolaPorNroComp`  | Consulta    | `solicitud` |
| `generarAjusteAvicola`                   | **Escribe** | `solicitud` |

## `wsltv`

Liquidación de tabaco verde. Probado contra ARCA testing: solo el estado.

| Operación                                            | Qué hace    | Recibe      |
| ---------------------------------------------------- | ----------- | ----------- |
| `dummy`                                              | Consulta    |             |
| `consultarProvincias`                                | Consulta    |             |
| `consultarPuntosVentas`                              | Consulta    |             |
| `consultarCondicionesVenta`                          | Consulta    |             |
| `consultarDepositosAcopio`                           | Consulta    |             |
| `consultarUltimoComprobanteXPuntoVenta`              | Consulta    | `solicitud` |
| `consultarVariedadesClasesTabaco`                    | Consulta    |             |
| `consultarRetencionesTabacaleras`                    | Consulta    |             |
| `consultarTributos`                                  | Consulta    |             |
| `consultarLiquidacionXCAE`                           | Consulta    | `solicitud` |
| `consultarLiquidacionXNroComprobante`                | Consulta    | `solicitud` |
| `generarLiquidacion`                                 | **Escribe** | `solicitud` |
| `ajustarLiquidacion`                                 | **Escribe** | `solicitud` |
| `consultarTotalesDeClasesPorComprobantesParaAjustar` | Consulta    | `solicitud` |
| `generarAjusteFisico`                                | **Escribe** | `solicitud` |

## `wslum`

Liquidación mensual única de leche. Probado contra ARCA testing: solo el estado.

| Operación                                | Qué hace    | Recibe      |
| ---------------------------------------- | ----------- | ----------- |
| `dummy`                                  | Consulta    |             |
| `consultarProvincias`                    | Consulta    |             |
| `consultarLocalidadesPorProvincia`       | Consulta    | `solicitud` |
| `generarLiquidacion`                     | **Escribe** | `solicitud` |
| `consultarPuntosVenta`                   | Consulta    |             |
| `consultarBonificacionesPenalizaciones`  | Consulta    |             |
| `consultarOtrosImpuestos`                | Consulta    |             |
| `consultarLiquidacionPorCae`             | Consulta    | `solicitud` |
| `consultarLiquidacionPorNroComprobante`  | Consulta    | `solicitud` |
| `consultarUltimoNroComprobantePorPtoVta` | Consulta    | `solicitud` |

## `wsmtxca`

Factura electrónica con detalle de ítems. Probado contra ARCA testing: todo, menos CAEA.

| Operación                              | Qué hace    | Recibe                                       |
| -------------------------------------- | ----------- | -------------------------------------------- |
| `dummy`                                | Consulta    |                                              |
| `autorizarComprobante`                 | **Escribe** | `comprobanteCAERequest`                      |
| `solicitarCAEA`                        | **Escribe** | `solicitudCAEA`                              |
| `informarComprobanteCAEA`              | **Escribe** | `comprobanteCAEARequest`                     |
| `consultarUltimoComprobanteAutorizado` | Consulta    | `consultaUltimoComprobanteAutorizadoRequest` |
| `consultarComprobante`                 | Consulta    | `consultaComprobanteRequest`                 |
| `consultarTiposComprobante`            | Consulta    |                                              |
| `consultarTiposDocumento`              | Consulta    |                                              |
| `consultarAlicuotasIVA`                | Consulta    |                                              |
| `consultarCondicionesIVA`              | Consulta    |                                              |
| `consultarMonedas`                     | Consulta    |                                              |
| `consultarCotizacionMoneda`            | Consulta    | `codigoMoneda`, `fechaCotizacion`            |
| `consultarUnidadesMedida`              | Consulta    |                                              |
| `consultarTiposTributo`                | Consulta    |                                              |
| `consultarPuntosVenta`                 | Consulta    |                                              |
| `consultarPuntosVentaCAE`              | Consulta    |                                              |
| `consultarPuntosVentaCAEA`             | Consulta    |                                              |
| `informarCAEANoUtilizado`              | **Escribe** | `CAEA`                                       |
| `informarCAEANoUtilizadoPtoVta`        | **Escribe** | `CAEA`, `numeroPuntoVenta`                   |
| `consultarPtosVtaCAEANoInformados`     | Consulta    | `CAEA`                                       |
| `consultarCAEA`                        | Consulta    | `CAEA`                                       |
| `consultarCAEAEntreFechas`             | Consulta    | `fechaDesde`, `fechaHasta`                   |
| `autorizarAjusteIVA`                   | **Escribe** | `comprobanteCAERequest`                      |
| `informarAjusteIVACAEA`                | **Escribe** | `comprobanteCAEARequest`                     |
| `consultarTiposDatosAdicionales`       | Consulta    |                                              |
| `consultarActividadesVigentes`         | Consulta    |                                              |
| `consultarCondicionesIVAReceptor`      | Consulta    | `consultaCondicionesIVAReceptorRequest`      |

## `wsremazucar`

Remito electrónico de azúcar. Probado contra ARCA testing: solo el estado.

| Operación                        | Qué hace    | Recibe                                                                                                      |
| -------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `dummy`                          | Consulta    |                                                                                                             |
| `generarRemito`                  | **Escribe** | `idReqCliente`, `remito`                                                                                    |
| `emitirRemito`                   | **Escribe** | `emitirRemito`                                                                                              |
| `autorizarRemitoTitular`         | **Escribe** | `autorizarRemitoTitular`                                                                                    |
| `confirmarRecepcionMercaderia`   | **Escribe** | `codigoRemito`, `arrayMercaderiaRecibida?`, `aceptaRecepcion`, `observacion?`                               |
| `modificarConductor`             | **Escribe** | `modificarConductor`                                                                                        |
| `informarContingencia`           | **Escribe** | `informarContingencia`                                                                                      |
| `consultarRemito`                | Consulta    | `codRemito?`, `idReqCliente?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?`, `cuitEmisor?`        |
| `consultarTiposComprobante`      | Consulta    |                                                                                                             |
| `consultarTiposEmbalaje`         | Consulta    |                                                                                                             |
| `consultarCodigosDomicilio`      | Consulta    | `cuitTitularDomicilio`                                                                                      |
| `consultarPaises`                | Consulta    |                                                                                                             |
| `consultarPuntosEmision`         | Consulta    |                                                                                                             |
| `consultarTiposEstado`           | Consulta    |                                                                                                             |
| `convalidarEmisor`               | **Escribe** | `convalidaRechazoReceptor`                                                                                  |
| `consultarUnidadesMedida`        | Consulta    |                                                                                                             |
| `consultarTiposMercaderia`       | Consulta    |                                                                                                             |
| `consultarRemitosEmisor`         | Consulta    | `fechaDesde`, `fechaHasta`, `estado?`, `cuitTitular?`, `cuitReceptor?`, `tipoComprobante?`, `numeroPagina?` |
| `consultarRemitosTitular`        | Consulta    | `fechaDesde`, `fechaHasta`, `estado?`, `cuitEmisor?`, `cuitReceptor?`, `tipoComprobante?`, `numeroPagina?`  |
| `consultarRemitosReceptor`       | Consulta    | `fechaDesde`, `fechaHasta`, `estado?`, `cuitEmisor?`, `tipoComprobante?`, `numeroPagina?`                   |
| `consultarTiposContingencia`     | Consulta    |                                                                                                             |
| `consultarTiposTitular`          | Consulta    |                                                                                                             |
| `consultarEstadosRemito`         | Consulta    | `codRemito`                                                                                                 |
| `corregirConvalidacionEmisor`    | **Escribe** | `codRemito`                                                                                                 |
| `confirmarExportacionMercaderia` | **Escribe** | `codigoRemito`, `arrayMercaderiaRecibida?`, `aceptaRecepcion`, `numeroDespacho?`, `observacion?`            |
| `consultarAduanas`               | Consulta    |                                                                                                             |
| `consultarRedesOperativasTrenes` | Consulta    |                                                                                                             |

## `wsremcarne`

Remito electrónico cárnico. Probado contra ARCA testing: solo el estado.

| Operación                         | Qué hace    | Recibe                                                                                        |
| --------------------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `dummy`                           | Consulta    |                                                                                               |
| `generarRemito`                   | **Escribe** | `idReq`, `remito`                                                                             |
| `autorizarRemito`                 | **Escribe** | `codRemito`, `estado`                                                                         |
| `anularRemito`                    | **Escribe** | `codRemito`                                                                                   |
| `emitirRemito`                    | **Escribe** | `codRemito`, `viaje?`                                                                         |
| `registrarRecepcion`              | **Escribe** | `codRemito`, `estado`, `arrayRecepcionMercaderia?`, `categoriaReceptor`                       |
| `modificarViaje`                  | **Escribe** | `codRemito`, `cuitTransportista`, `cuitConductor?`, `vehiculo`                                |
| `informarContingencia`            | **Escribe** | `codRemito`, `contingencia`                                                                   |
| `consultarUltimoRemitoEmitido`    | Consulta    | `tipoComprobante`, `puntoEmision`                                                             |
| `consultarRemito`                 | Consulta    | `codRemito?`, `idReq?`, `cuitEmisor?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?` |
| `consultarTiposComprobante`       | Consulta    |                                                                                               |
| `consultarTiposEstado`            | Consulta    |                                                                                               |
| `consultarTiposCategoriaReceptor` | Consulta    |                                                                                               |
| `consultarTiposCategoriaEmisor`   | Consulta    |                                                                                               |
| `consultarTiposContingencia`      | Consulta    |                                                                                               |
| `consultarCodigosDomicilio`       | Consulta    | `cuitTitularDomicilio`                                                                        |
| `consultarPuntosEmision`          | Consulta    |                                                                                               |
| `consultarTiposCarne`             | Consulta    | `codGrupoCarne`                                                                               |
| `consultarGruposCarne`            | Consulta    |                                                                                               |
| `consultarRemitosEmisor`          | Consulta    | `rangoFechas`, `puntoEmision`, `tipoComprobante?`, `estado?`, `nroPagina?`                    |
| `consultarRemitosAutorizador`     | Consulta    | `rolAutorizador`, `estadoAutorizacion`, `rangoFechas?`, `cuitEmisor?`, `nroPagina?`           |
| `consultarRemitosReceptor`        | Consulta    | `estadoRecepcion`, `cuitEmisor?`, `rangoFechas?`, `nroPagina?`                                |
| `consultarEstadosRemito`          | Consulta    | `codRemito?`, `idReq?`, `cuitEmisor?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?` |
| `generarRemitoRecNoCateg`         | **Escribe** | `idReq`, `remito`                                                                             |
| `consultarProvincias`             | Consulta    |                                                                                               |
| `generarRemitoRecNoCategImporte`  | **Escribe** | `idReq`, `remito`                                                                             |
| `generarRemitoImporte`            | **Escribe** | `idReq`, `remito`                                                                             |
| `consultarRemitoImporte`          | Consulta    | `codRemito?`, `idReq?`, `cuitEmisor?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?` |
| `consultarReceptoresValidos`      | Consulta    | `arrayReceptores`                                                                             |

## `wsremharina`

Remito electrónico de harinas de trigo. Probado contra ARCA testing: solo el estado.

| Operación                      | Qué hace    | Recibe                                                                                                       |
| ------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------ |
| `dummy`                        | Consulta    |                                                                                                              |
| `generarRemito`                | **Escribe** | `idReqCliente`, `remito`                                                                                     |
| `autorizarRemito`              | **Escribe** | `codRemito`, `estado`                                                                                        |
| `anularRemito`                 | **Escribe** | `codRemito`, `observacion?`                                                                                  |
| `emitirRemito`                 | **Escribe** | `codRemito`, `viaje?`                                                                                        |
| `registrarRecepcion`           | **Escribe** | `codRemito`, `fecha`, `aceptado`, `arrayRecepcionMercaderia?`                                                |
| `modificarViaje`               | **Escribe** | `codRemito`, `viaje`                                                                                         |
| `informarContingencia`         | **Escribe** | `codRemito`, `contingencia`                                                                                  |
| `consultarUltimoRemitoEmitido` | Consulta    | `tipoComprobante`, `puntoEmision`                                                                            |
| `consultarRemito`              | Consulta    | `codRemito?`, `idReqCliente?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?`, `cuitEmisor?`         |
| `consultarTiposComprobante`    | Consulta    |                                                                                                              |
| `consultarTiposEstado`         | Consulta    |                                                                                                              |
| `consultarTiposContingencia`   | Consulta    |                                                                                                              |
| `consultarCodigosDomicilio`    | Consulta    | `cuitTitularDomicilio`                                                                                       |
| `consultarPuntosEmision`       | Consulta    |                                                                                                              |
| `consultarTiposMercaderia`     | Consulta    |                                                                                                              |
| `consultarUnidadesVenta`       | Consulta    |                                                                                                              |
| `consultarTiposEmbalaje`       | Consulta    |                                                                                                              |
| `consultarRemitosEmisor`       | Consulta    | `rangoFecha`, `ptoEmision`, `tipoComprobante?`, `estado?`, `nroPagina?`                                      |
| `consultarRemitosAutorizador`  | Consulta    | `rolAutorizador`, `estadoAutorizacion`, `rangoFecha?`, `cuitEmisor?`, `nroPagina?`                           |
| `consultarRemitosReceptor`     | Consulta    | `estadoRecepcion`, `cuitEmisor?`, `rangoFecha?`, `nroPagina?`                                                |
| `consultarEstadosRemito`       | Consulta    | `codRemito?`, `idReqCliente?`, `tipoComprobante?`, `puntoEmision?`, `nroComprobante?`, `cuitEmisor?`         |
| `registrarReingreso`           | **Escribe** | `idReqCliente`, `codRemito`                                                                                  |
| `registrarRedestino`           | **Escribe** | `idReqCliente`, `codRemito`, `cuitReceptor`, `tipoDomReceptor`, `codDomReceptor`, `arrayRedestinoMercaderia` |
| `consultarPaises`              | Consulta    |                                                                                                              |
| `consultarAduanas`             | Consulta    |                                                                                                              |
| `consultarProvincias`          | Consulta    |                                                                                                              |
| `registrarExportacion`         | **Escribe** | `codRemito`, `fecha`, `aceptado`, `arrayRecepcionMercaderia?`                                                |
| `consultarReceptoresValidos`   | Consulta    | `arrayReceptores`                                                                                            |

## `wsrgiva`

Percepción de IVA en plataformas digitales. Probado contra ARCA testing: nada.

| Operación                       | Qué hace    | Recibe                  |
| ------------------------------- | ----------- | ----------------------- |
| `dummy`                         | Consulta    |                         |
| `consultarConstanciaPorLote_v2` | **Escribe** | `datosTransaccionArray` |

**`consultarConstanciaPorLote_v2`.** Según el manual, ARCA le informa la alícuota a cada CUIT consultado con una comunicación digital. No aclara si sale una por consulta, así que cuenta como escritura.

## `wsseg`

Seguros de caución. Probado contra ARCA testing: solo el estado.

| Operación                    | Qué hace    | Recibe                |
| ---------------------------- | ----------- | --------------------- |
| `SEGAuthorize`               | **Escribe** | `Cmp?`                |
| `SEGGetCMP`                  | Consulta    | `Cmp?`                |
| `SEGGetPARAM_Tipo_doc`       | Consulta    |                       |
| `SEGGetPARAM_Tipo_IVA`       | Consulta    |                       |
| `SEGGetPARAM_Tipo_Cbte`      | Consulta    |                       |
| `SEGGetPARAM_MON`            | Consulta    |                       |
| `SEGGetPARAM_Ctz`            | Consulta    | `MonId?`, `FchCotiz?` |
| `SEGGetLast_CMP`             | Consulta    |                       |
| `SEGDummy`                   | Consulta    |                       |
| `SEGGetLast_ID`              | Consulta    |                       |
| `SEGGetCondicionIvaReceptor` | Consulta    | `ClaseCmp?`           |

## `wssv`

Aduana: seguimiento de vehículos. Probado contra ARCA testing: solo el estado.

| Operación                | Qué hace    | Recibe                                                 |
| ------------------------ | ----------- | ------------------------------------------------------ |
| `Reporte`                | **Escribe** | `IdTras?`, `IdDES?`, `FHDES`, `Lat`, `Lng`, `Alarmas?` |
| `ListarAlarmas`          | Consulta    |                                                        |
| `TrasladoBegin`          | **Escribe** | `IdTras?`, `IdDES?`, `IdRuta?`, `IdCont?`, `IdSalida?` |
| `TrasladoEnd`            | **Escribe** | `IdTras?`                                              |
| `ListarTrasladosActivos` | Consulta    |                                                        |
| `ListarTraslado`         | Consulta    | `IdTras?`, `IdDES?`                                    |
| `dummy`                  | Consulta    |                                                        |

## `wstabaco`

Régimen tabacalero. Probado contra ARCA testing: solo el estado.

| Operación                                    | Qué hace    | Recibe                                                                                                                                                                   |
| -------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dummy`                                      | Consulta    |                                                                                                                                                                          |
| `consultarTiposComprobante`                  | Consulta    |                                                                                                                                                                          |
| `consultarTiposMercaderia`                   | Consulta    |                                                                                                                                                                          |
| `consultarTiposProductoElaborado`            | Consulta    |                                                                                                                                                                          |
| `informarParametrosProductivos`              | **Escribe** | `arrayParametros`, `operacion`                                                                                                                                           |
| `informarExistenciaInicialCata`              | **Escribe** | `arrayExistenciasCata`                                                                                                                                                   |
| `solicitarCathesTabacoElaborado`             | **Escribe** | `inicial?`, `deposito`, `cantidad`                                                                                                                                       |
| `solicitarCathesTabacoImportado`             | **Escribe** | `inicial?`, `nroDespachoImp`, `cuitDespachante`, `cantBultos`, `arrayCantSolicitadas`                                                                                    |
| `vincularCathesTabacoElaborado`              | **Escribe** | `recupero`, `tipoMercaderia`, `fechaElaboracion?`, `nroOrdenProduccion?`, `arrayCathesElaborados`, `arrayCathesUsados?`, `arrayCatasUsados?`                             |
| `vincularCathesTabacoImportado`              | **Escribe** | `arrayCathesImp`                                                                                                                                                         |
| `informarElaboracionProductos`               | **Escribe** | `deposito`, `fechaElaboracion`, `rectificativa`, `arrayCathes`                                                                                                           |
| `solicitarDesnaturalizacion`                 | **Escribe** | `deposito`, `fecha`, `motivo`, `arrayCathes`                                                                                                                             |
| `consultarSolicitudDesnaturalizacion`        | Consulta    | `idSolicitud`                                                                                                                                                            |
| `solicitarCambioTitularSinMovFisico`         | **Escribe** | `cuitComprador`, `cuitVendedor`, `fechaCambio`, `modoFactura`, `tipoComprobante`, `puntoVenta`, `numeroComprobante`, `importeNetoGravado`, `importeTotal`, `arrayCathes` |
| `confirmarCambioTitularSinMovFisico`         | **Escribe** | `idSolicitud`, `confirma`                                                                                                                                                |
| `consultarSolicitudCambioTitular`            | Consulta    | `idSolicitud`                                                                                                                                                            |
| `consultarSolicCambioTitularPendientes`      | Consulta    | `fechaDesde?`, `fechaHasta?`                                                                                                                                             |
| `consultarSolicCambioTitularAprobadas`       | Consulta    | `fechaDesde?`, `fechaHasta?`                                                                                                                                             |
| `consultarSolicCambioTitularRechazadas`      | Consulta    | `fechaDesde?`, `fechaHasta?`                                                                                                                                             |
| `consultarParametrosProductivos`             | Consulta    |                                                                                                                                                                          |
| `consultarExistenciaInicialCata`             | Consulta    | `deposito`                                                                                                                                                               |
| `consultarTiposEstadoSolicitudCambioTitular` | Consulta    |                                                                                                                                                                          |
| `consultarTiposEstadoCathe`                  | Consulta    |                                                                                                                                                                          |
| `consultarTiposResultadoDesnaturalizacion`   | Consulta    |                                                                                                                                                                          |
| `consultarSolicDesnatPendientes`             | Consulta    | `fechaDesde?`, `fechaHasta?`                                                                                                                                             |
| `consultarSolicDesnatProcesadas`             | Consulta    | `fechaDesde?`, `fechaHasta?`                                                                                                                                             |
| `consultarElaboracionProductos`              | Consulta    | `deposito`, `fecha`                                                                                                                                                      |
| `consultarCathesSolicitados`                 | Consulta    | `deposito?`, `nroDespachoImp?`, `fechaDesde?`, `fechaHasta?`                                                                                                             |
| `consultarCathesVinculados`                  | Consulta    | `deposito?`, `nroDespachoImp?`, `fechaDesde?`, `fechaHasta?`                                                                                                             |

## Funciones y clases de `@arcli/sdk/arca`

### `ArcaAccess`

El login en WSAA: un ticket por certificado, servicio y entorno.

```ts
class ArcaAccess {
  constructor(options: AccessOptions);
  /**
   * El ticket vigente del servicio, o uno nuevo. Los pedidos simultáneos comparten el login. Con `senal` se deja de
   * esperar, pero el login sigue y guarda su ticket: cortado, ARCA lo daría por entregado sin que nadie lo tenga.
   *
   * Sus errores llevan `enviado: false`: todavía no se le pidió nada al servicio.
   */
  ticket(servicio: string, { senal }: { readonly senal?: AbortSignal } = {}): Promise<Ticket>;
  get entorno(): ArcaEnvironment;
}
```

### `ArcaError`

Los mensajes no llevan el pedido ni la respuesta: ahí viajan el token y la firma.

```ts
class ArcaError extends Error {
  codigo: ArcaErrorCode;
  /**
   * Si el pedido pudo haber llegado a ARCA. Con `false` seguro que no llegó. En una emisión, `true` quiere decir que no
   * se sabe si se autorizó: se consulta el comprobante, no se vuelve a mandar.
   */
  enviado: boolean;
  estadoHttp: number | undefined;
  falla: ArcaFault | undefined;
  constructor(codigo: ArcaErrorCode, mensaje: string, options: ArcaErrorOptions);
}
```

### `callSoap`

Manda un pedido y devuelve el elemento de la respuesta. Lo que salga mal es un `ArcaError`. Nunca reintenta.

```ts
function callSoap(request: SoapRequest): Promise<XmlElement>;
```

### `createService`

Un servicio de ARCA que el SDK no trae, a partir de su WSDL.

```ts
function createService(options: ServiceOptions): ArcaService;
```

### `createServices`

Los servicios de ARCA tal como son: `servicios.wsfe.FECompUltimoAutorizado({ PtoVta: 1, CbteTipo: 11 })`. La credencial la agrega el SDK. Lo que ARCA rechaza viene en la respuesta (`Errors`, `Observaciones`), no como error.

```ts
function createServices(options: ServicesOptions & { readonly soloLectura: true }): ReadOnlyArcaServices;
function createServices(options: ServicesOptions): ArcaServices;
```

### `fileTickets`

Un archivo por ticket, solo para el dueño. Escribe un temporal y lo renombra: si el programa se corta en el medio, el ticket anterior queda entero.

```ts
function fileTickets({ carpeta, claveDeCifrado }: FileTicketsOptions): TicketStore;
```

### `memoryTickets`

Guarda los tickets en memoria. Al reiniciar el programa hay que entrar de nuevo.

```ts
function memoryTickets(): TicketStore;
```

### `parseXml`

Lee la respuesta entera o falla: un XML cortado no devuelve la parte que llegó. Es propio porque alcanza con esto y evita una dependencia. No conoce `DOCTYPE`: sin él no hay entidades propias ni externas, así que no abre archivos, no pide nada por la red ni se expande. Los caracteres de control se aceptan: rechazar por uno la respuesta de una emisión dejaría en duda un comprobante que ARCA sí autorizó.

Avanza siempre para adelante y con una pila propia: ni un XML enorme ni uno muy anidado lo cuelgan.

```ts
function parseXml(source: string): XmlElement;
```

## Tipos

### `AccessOptions`

```ts
interface AccessOptions {
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada login en ARCA. Con un ticket guardado no hay login. */
  readonly alPedir?: ArcaListener;
  /** El `.crt` que dio ARCA, en PEM. */
  readonly certificado: string;
  /** La clave privada con la que se pidió el certificado, en PEM. Solo firma: no sale de este programa. */
  readonly clave: KeyObject | string;
  readonly entorno: ArcaEnvironment;
  /** Por defecto, en memoria: se pierden al terminar el programa, y ARCA no da otro enseguida. */
  readonly tickets?: TicketStore;
  /** Otra dirección de WSAA, para probar contra una ARCA simulada. */
  readonly urlLogin?: string;
}
```

### `Answer`

Lo que contestó ARCA. Todo es opcional aunque el WSDL diga que viene: no siempre se cumple. Las listas están siempre, vacías si no vinieron, y un valor de una lista cerrada puede ser uno nuevo.

```ts
type Answer<T> = T extends readonly (infer Item)[]
  ? readonly Answer<Item>[]
  : T extends string
    ? T | (string & Record<never, never>)
    : T extends object
      ? { readonly [Key in keyof T as IsList<T[Key]> extends true ? Key : never]-?: Answer<NonNullable<T[Key]>> } & {
          readonly [Key in keyof T as IsList<T[Key]> extends true ? never : Key]?:
            Answer<NonNullable<T[Key]>> | undefined;
        }
      : T;
```

### `ArcaEnvironment`

```ts
type ArcaEnvironment = 'produccion' | 'testing';
```

### `ArcaErrorCode`

Estable entre versiones: es lo que mira el programa de quien usa el SDK.

```ts
type ArcaErrorCode =
  | 'CERTIFICADO_INVALIDO'
  | 'CERTIFICADO_VENCIDO'
  | 'CLAVE_NO_COINCIDE'
  | 'COMPROBANTE_PARECIDO'
  | 'CONSULTA_CANCELADA'
  | 'ANTERIOR_DUDOSO'
  | 'CUIT_NO_AUTORIZADO'
  | 'ENTRADA_INVALIDA'
  | 'ERROR_ARCA'
  | 'ERROR_INESPERADO'
  | 'ERROR_SOAP'
  | 'PLAZO_VENCIDO'
  | 'RESPUESTA_ILEGIBLE'
  | 'SERVICIO_NO_AUTORIZADO'
  | 'SIN_CONEXION'
  | 'SOLICITUD_USADA'
  | 'SOLO_LECTURA'
  | 'TICKET_EN_USO'
  | 'TICKETS_SIN_LEER'
  | 'VENTA_DISTINTA'
  | 'VENTAS_SIN_GUARDAR';
```

### `ArcaErrorOptions`

```ts
interface ArcaErrorOptions {
  readonly causa?: unknown;
  readonly enviado: boolean;
  readonly estadoHttp?: number | undefined;
  readonly falla?: ArcaFault;
}
```

### `ArcaEvent`

Un pedido a ARCA que empieza o termina. No lleva el pedido, la respuesta ni la credencial.

```ts
type ArcaEvent =
  | (EventBase & {
      readonly duracionMs: number;
      /** Si el pedido pudo llegar a ARCA: ver `ArcaError`. */
      readonly enviado: boolean;
      /** `ok` si ARCA contestó, aunque haya rechazado el comprobante: eso viene en la respuesta. */
      readonly resultado: 'ok' | ArcaErrorCode;
      readonly tipo: 'fin';
    })
  | (EventBase & { readonly tipo: 'inicio' });
```

### `ArcaFault`

El `Fault` de SOAP tal como lo mandó ARCA, por ejemplo `ns1:coe.alreadyAuthenticated`.

```ts
interface ArcaFault {
  readonly codigo: string;
  readonly mensaje: string;
}
```

### `ArcaListener`

```ts
type ArcaListener = (evento: ArcaEvent) => unknown;
```

### `ArcaSender`

Hace el pedido y devuelve el elemento de la respuesta, como `callSoap`.

```ts
type ArcaSender = (
  pedido: SoapRequest,
  destino: { readonly operacion: string; readonly servicio: string },
) => Promise<XmlElement>;
```

### `ArcaService`

```ts
interface ArcaService {
  /** Los campos y la respuesta son los del WSDL. La credencial la agrega el SDK. */
  readonly llamar: (operacion: string, pedido?: object, opciones?: QueryOptions) => Promise<Record<string, unknown>>;
  readonly operaciones: readonly string[];
}
```

### `EventBase`

```ts
interface EventBase {
  /** `escritura` es lo que emite, informa o acepta algo. */
  readonly clase: 'consulta' | 'escritura' | 'login';
  readonly entorno: 'produccion' | 'testing';
  /** El mismo en el inicio y el fin de un pedido. No se repite en el programa. */
  readonly id: number;
  /** La operación de ARCA, como `FECAESolicitar`. */
  readonly operacion: string;
  readonly servicio: string;
}
```

### `FileTicketsOptions`

```ts
interface FileTicketsOptions {
  readonly carpeta: string;
  /** 32 bytes. Con ella los tickets se guardan cifrados (AES-256-GCM); cambiarla los deja sin leer. */
  readonly claveDeCifrado?: Uint8Array;
}
```

### `IsList`

```ts
type IsList<T> = NonNullable<T> extends readonly unknown[] ? true : false;
```

### `IsQuery`

```ts
type IsQuery<Operation> = Operation extends (...parameters: infer Parameters) => unknown
  ? 'senal' extends keyof NonNullable<Parameters[1]>
    ? true
    : false
  : false;
```

### `Query`

Solo lee: se puede cancelar.

```ts
type Query<Request, Response> = (...parameters: RequestArguments<Request, QueryOptions>) => Promise<Answer<Response>>;
```

### `QueryOptions`

```ts
interface QueryOptions extends WriteOptions {
  readonly senal?: AbortSignal;
}
```

### `ReadOnlyArcaServices`

Los servicios sin las operaciones que cambian algo en ARCA.

```ts
type ReadOnlyArcaServices = {
  readonly [Service in keyof ArcaServices]: {
    readonly [
      Operation in keyof ArcaServices[Service] as IsQuery<ArcaServices[Service][Operation]> extends true
        ? Operation
        : never
    ]: ArcaServices[Service][Operation];
  };
};
```

### `RequestArguments`

Si ningún campo es obligatorio, el pedido se puede omitir.

```ts
type RequestArguments<Request, Options> =
  Record<never, never> extends Request
    ? readonly [pedido?: Request, opciones?: Options]
    : readonly [pedido: Request, opciones?: Options];
```

### `ServiceOptions`

```ts
interface ServiceOptions extends Pick<ServicesOptions, 'acceso' | 'agente' | 'alPedir' | 'cuit' | 'soloLectura'> {
  /** Las operaciones que solo leen: se pueden cancelar y andan con `soloLectura`. Las demás se tratan como una emisión. */
  readonly consultas?: readonly string[];
  /** Si no es la que dice el WSDL. */
  readonly direccion?: string;
  /** El nombre con el que se pide el ticket, como `wslpg`. */
  readonly nombre: string;
  /** El contenido del WSDL del entorno que se usa, no su dirección. */
  readonly wsdl: string;
}
```

### `ServicesOptions`

```ts
interface ServicesOptions {
  /** De dónde salen los tickets. Sin él solo andan las consultas de estado (`FEDummy`, `dummy`…). */
  readonly acceso?: Pick<ArcaAccess, 'entorno' | 'ticket'>;
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada pedido, sin sus datos. Lo que haga no afecta al pedido. */
  readonly alPedir?: ArcaListener;
  /** El CUIT que factura o consulta: el del certificado, u otro que lo haya autorizado. */
  readonly cuit?: number | string;
  /** Otras direcciones, para probar contra una ARCA simulada. */
  readonly direcciones?: Partial<Record<keyof ArcaServices, string>>;
  readonly entorno: ArcaEnvironment;
  /** Reemplaza la conexión con ARCA, para las pruebas. El login no pasa por acá: es de `acceso`. */
  readonly enviar?: ArcaSender;
  /** Con `true`, lo que emite, informa o acepta algo en ARCA falla antes de salir, y no figura en los tipos. */
  readonly soloLectura?: boolean;
}
```

### `SoapCall`

```ts
interface SoapCall {
  /** El `soapAction` del WSDL. */
  readonly action: string;
  readonly agent?: Agent;
  /** El elemento del pedido, con su `xmlns`. Falta si el WSDL no declara ninguno, como el `dummy` de wsfecred. */
  readonly body?: XmlNode;
  readonly endpoint: SoapEndpoint;
  /** La hora de ARCA, también si contestó con un error. */
  readonly onServerDate?: (date: Date) => void;
  readonly timeoutMs?: number;
}
```

### `SoapEndpoint`

```ts
interface SoapEndpoint {
  /** `1.1` es la de los servicios en Java, como el padrón; los .NET aceptan las dos. */
  readonly soapVersion: '1.1' | '1.2';
  readonly url: string;
  /** Solo para `servicios1.afip.gov.ar`, donde viven los servicios de facturación en producción. */
  readonly withoutDhe?: boolean;
}
```

### `SoapQuery`

Solo lee: se puede cancelar.

```ts
interface SoapQuery extends SoapCall {
  readonly kind: 'query';
  readonly signal?: AbortSignal;
}
```

### `SoapRequest`

```ts
type SoapRequest = SoapQuery | SoapWrite;
```

### `SoapWrite`

Emite, informa o acepta algo en ARCA. No admite `signal`: cortarla no la deshace, y deja sin saber si ARCA la tomó. Al vencer el plazo se deja de esperar, y el error lo dice en `enviado`.

```ts
interface SoapWrite extends SoapCall {
  readonly kind: 'write';
  readonly signal?: never;
}
```

### `Ticket`

Lo que da WSAA. Con el ticket se entra a ARCA como el CUIT del certificado hasta que vence.

```ts
interface Ticket {
  readonly sign: string;
  readonly token: string;
  /** Fecha y hora ISO. */
  readonly vence: string;
}
```

### `TicketStore`

Dónde quedan los tickets. ARCA no da otro hasta que pasa un rato (en testing, 10 minutos), así que conviene uno que sobreviva al programa y que compartan todos los que usan el mismo certificado. `clave` sirve como nombre de archivo.

```ts
interface TicketStore {
  guardar(clave: string, ticket: Ticket): Promise<void>;
  leer(clave: string): Promise<Ticket | undefined>;
}
```

### `Write`

Emite, informa o acepta algo en ARCA: no se puede cancelar ni se reintenta sola.

```ts
type Write<Request, Response> = (...parameters: RequestArguments<Request, WriteOptions>) => Promise<Answer<Response>>;
```

### `WriteOptions`

```ts
interface WriteOptions {
  /** Cuánto se espera la respuesta. Vencido no anula nada: ver `enviado` en `ArcaError`. */
  readonly plazoMs?: number;
}
```

### `XmlElement`

Un elemento leído. Los nombres van sin prefijo: ARCA usa uno distinto en cada servicio.

```ts
interface XmlElement {
  /** Con el nombre entero, como `xsi:nil`. */
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  readonly name: string;
  /** Lo que va antes de los dos puntos, o vacío. */
  readonly prefix: string;
  /** El texto propio, sin el de los hijos. */
  readonly text: string;
}
```

### `XmlNode`

Un elemento para mandar. El orden de `children` es el del pedido: los WSDL de ARCA lo exigen.

```ts
interface XmlNode {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: readonly XmlNode[];
  readonly name: string;
  readonly text?: string;
}
```
