import type { SurfaceCoverage } from '../modules/operations/operations';

/**
 * Donde cubren los comandos y el asistente cada operacion (ARQ-5). `surface-parity.test.ts` lo compara con commander y
 * con los menus reales: si falla por un comando o una pantalla nueva, sumala a su operacion (o crea la operacion y
 * declarala en los dos).
 */

const INVOICES = ['factura', 'fa', 'fb', 'fc', 'fe'];
const FCE_INVOICES = ['factura-credito-electronica', 'fcea', 'fceb', 'fcec'];
const CREDIT_NOTES = ['nota-credito', 'nca', 'ncb', 'ncc', 'nce'];
const FCE_CREDIT_NOTES = ['nota-credito-electronica', 'ncea', 'nceb', 'ncec'];
const DEBIT_NOTES = ['nota-debito', 'nda', 'ndb', 'ndc', 'nde'];
const FCE_DEBIT_NOTES = ['nota-debito-electronica', 'ndea', 'ndeb', 'ndec'];
const RECEIPTS = ['recibo', 'ra', 'rb', 'rc'];
const WSFE = [
  ...['factura', 'fa', 'fb', 'fc'],
  ...FCE_INVOICES,
  ...['nota-credito', 'nca', 'ncb', 'ncc'],
  ...FCE_CREDIT_NOTES,
  ...['nota-debito', 'nda', 'ndb', 'ndc'],
  ...FCE_DEBIT_NOTES,
  ...RECEIPTS,
];
const WSFEX = ['fe', 'nce', 'nde'];

/** Que emite cada opcion del asistente se elige adentro: A, B, C, FCE y E. */
const EMISSION_SCREENS = ['Emitir factura', 'Emitir recibo', 'Emitir nota de crédito', 'Emitir nota de débito'];

const withFlag = (commands: readonly string[], flag: string) => commands.map((command) => `${command} ${flag}`);

/**
 * Cada lugar es un comando como se escribe, sin `arcli`; con un flag al final, si lo que la cubre es el flag.
 *
 * @internal Lo lee el test de paridad.
 */
export const COMMAND_COVERAGE: SurfaceCoverage = {
  'certificado-estado': { en: ['certificado'] },
  'certificado-generar': { en: ['certificado generar'] },
  'certificado-importar': { en: ['certificado importar'] },
  'clientes-agregar': { en: ['clientes agregar'] },
  'clientes-desde-comprobantes': {
    en: [],
    excepcion:
      'docs/modo-interactivo.md: Agregar desde tus comprobantes está solo en el asistente, porque es elegir de una lista',
  },
  'clientes-editar': { en: ['clientes editar'] },
  'clientes-eliminar': { en: ['clientes eliminar'] },
  'clientes-listar': { en: ['clientes'] },
  'clientes-exportar': { en: ['clientes --exportar'] },
  'clientes-ver': { en: ['clientes ver'] },
  'config-borrar': { en: ['config eliminar'] },
  // `config agregar cuenta` suma una cuenta bancaria; `config agregar` solo agrupa (hoy, solo cuentas).
  'config-cambiar': { en: ['config establecer', 'config agregar', 'config agregar cuenta'] },
  'config-guiada': {
    en: [],
    excepcion: 'docs/architecture.md: la configuración guiada está solo en el asistente, porque son preguntas',
  },
  'config-revisar': { en: ['config revisar'] },
  'config-ruta': { en: ['config ruta'] },
  'config-ver': { en: ['config'] },
  'consultar-comprobante': { en: ['consultar'] },
  'consultar-cotizacion': { en: ['parametros'] },
  // `fce` solo agrupa las dos consultas de FCE.
  'consultar-fce-estado': { en: ['fce', 'fce estado'] },
  'consultar-fce-obligado': { en: ['fce obligado', 'fce-obligado'] },
  'consultar-monotributo': { en: ['monotributo'] },
  'consultar-padron': { en: ['padron'] },
  'consultar-resumen': { en: ['resumen'] },
  'exportar-resumen': { en: ['resumen --exportar'] },
  'constatar-comprobante': { en: ['constatar'] },
  'datos-copias': { en: ['datos copias'] },
  'datos-restaurar': { en: ['datos restaurar'] },
  'datos-ver': { en: ['datos'] },
  'consultar-parametros': { en: ['parametros'] },
  'email-configurar': { en: ['email configurar'] },
  'email-estado': { en: ['email', 'email estado'] },
  'email-probar': { en: ['email probar'] },
  'email-enviar': { en: ['email enviar'] },
  'whatsapp-abrir': { en: ['whatsapp'] },
  'emisores-agregar': { en: ['emisores agregar'] },
  'emisores-alias': { en: ['emisores alias'] },
  'emisores-eliminar': { en: ['emisores eliminar'] },
  'emisores-listar': { en: ['emisores'] },
  'emisores-usar': { en: ['emisores usar'] },
  'emisores-ver': { en: ['emisores ver'] },
  'emitir-factura': { en: withFlag(INVOICES, '--emitir') },
  'emitir-factura-credito-electronica': { en: withFlag(FCE_INVOICES, '--emitir') },
  // La E emite de a una: `--cargar` trae un solo comprobante.
  'emitir-lote': { en: withFlag(WSFE, '--cargar') },
  'emitir-nota-credito': { en: withFlag(CREDIT_NOTES, '--emitir') },
  'emitir-nota-credito-electronica': { en: withFlag(FCE_CREDIT_NOTES, '--emitir') },
  'emitir-nota-debito': { en: withFlag(DEBIT_NOTES, '--emitir') },
  'emitir-nota-debito-electronica': { en: withFlag(FCE_DEBIT_NOTES, '--emitir') },
  'emitir-recibo': { en: withFlag(RECEIPTS, '--emitir') },
  'estado-arca': { en: ['estado'] },
  'exportar-libro-iva': { en: ['libro-iva'] },
  'cerrar-mes': { en: ['cierre'] },
  'generar-pdf': { en: withFlag([...WSFE, ...WSFEX], '--exportar-pdf') },
  'generar-pdf-emitido': { en: ['pdf generar'] },
  'listar-ultimos': { en: ['ultimos'] },
  'importar-comprobantes': { en: ['comprobantes importar'] },
  'items-agregar': { en: ['items agregar'] },
  'items-cambiar-precios': { en: ['items aumentar', 'items reducir', 'items __guardar-precios'] },
  'items-editar': { en: ['items editar'] },
  'items-eliminar': { en: ['items eliminar'] },
  'items-listar': { en: ['items'] },
  'items-exportar': { en: ['items --exportar'] },
  'items-ver': { en: ['items ver'] },
  'listar-periodo': { en: ['comprobantes'] },
  'exportar-comprobantes': { en: ['comprobantes --exportar'] },
  'pdf-desinstalar': { en: ['pdf desinstalar'] },
  'pdf-estado': { en: ['pdf', 'pdf estado'] },
  'pdf-instalar': { en: ['pdf instalar'] },
  'pendientes-dejar': { en: withFlag([...WSFE, ...WSFEX], '--dejar-pendiente') },
  'pendientes-descartar': { en: ['pendientes descartar'] },
  'pendientes-listar': { en: ['pendientes'] },
  'pendientes-exportar': { en: ['pendientes --exportar'] },
  'pendientes-reintentar': { en: ['pendientes reintentar'] },
  previsualizar: { en: withFlag([...WSFE, ...WSFEX], '--previsualizar') },
  'programadas-activar': { en: ['programadas activar'] },
  'programadas-cancelar': { en: ['programadas cancelar'] },
  'programadas-correr': { en: ['programadas correr'] },
  'programadas-desactivar': { en: ['programadas desactivar'] },
  'programadas-editar': { en: ['programadas editar', 'programadas __mirar-edicion'] },
  'programadas-listar': { en: ['programadas'] },
  'programadas-ver': { en: ['programadas ver'] },
  'programar-comprobante': { en: [...withFlag([...WSFE, ...WSFEX], '--programar'), '__mirar-programado'] },
  'revisar-comprobantes': { en: withFlag([...WSFE, ...WSFEX], '--revisar') },
  'repetir-comprobante': {
    en: [],
    excepcion:
      'docs/architecture.md: repetir un comprobante está solo en el asistente, porque en la terminal alcanza con el historial',
  },
};

/** El botón del menú, que está solo si hay pendientes. */
const PENDINGS_SCREEN = ['Comprobantes pendientes'];

/** Ver, editar y eliminar se hacen desde la ficha del cliente que se busca. */
const CLIENTS_SEARCH = ['Clientes > Buscar un cliente'];

const ITEMS_SEARCH = ['Ítems > Buscar un ítem'];

/** El botón del menú, que está si hay programados o la tarea está activa. */
const SCHEDULED_SCREEN = ['Programados'];

const ISSUERS = ['Configuración > Tus CUIT'];

const ONLY_COMMANDS_ISSUERS = {
  en: [],
  excepcion: 'docs/architecture.md: El detalle de un CUIT y eliminarlo están solo en los comandos',
};

/**
 * Cada lugar es la opcion del menu, con su submenu adelante.
 *
 * @internal Lo lee el test de paridad.
 */
export const ASSISTANT_COVERAGE: SurfaceCoverage = {
  'certificado-estado': { en: ['Configuración > Certificados de ARCA'] },
  'certificado-generar': { en: ['Configuración > Certificados de ARCA'] },
  'certificado-importar': { en: ['Configuración > Certificados de ARCA'] },
  'clientes-agregar': { en: ['Clientes > Agregar un cliente'] },
  'clientes-desde-comprobantes': { en: ['Clientes > Agregar desde tus comprobantes'] },
  'clientes-editar': { en: CLIENTS_SEARCH },
  'clientes-eliminar': { en: CLIENTS_SEARCH },
  'clientes-listar': { en: CLIENTS_SEARCH },
  'clientes-exportar': { en: ['Clientes > Exportar tus clientes'] },
  'clientes-ver': { en: CLIENTS_SEARCH },
  // Las cuentas bancarias son una lista: se agregan, se eligen y se borran en su pantalla.
  'config-borrar': { en: ['Configuración > Modificar configuración', 'Configuración > Cuentas bancarias'] },
  'config-cambiar': { en: ['Configuración > Modificar configuración', 'Configuración > Cuentas bancarias'] },
  'config-guiada': { en: ['Configuración > Configuración guiada'] },
  'config-revisar': { en: ['Configuración > Revisar configuración'] },
  'config-ruta': {
    en: [],
    excepcion:
      'docs/architecture.md: la ruta de la config está solo en los comandos, porque es para quien usa la terminal',
  },
  'config-ver': { en: ['Configuración > Ver configuración'] },
  'consultar-comprobante': { en: ['Consultas > Mis comprobantes'] },
  'consultar-cotizacion': { en: ['Consultas > Monedas y cotizaciones'] },
  'consultar-fce-estado': { en: ['Consultas > Estado de las FCE'] },
  'consultar-fce-obligado': { en: ['Consultas > Si un cliente recibe FCE'] },
  'consultar-monotributo': { en: ['Consultas > Categorías del monotributo'] },
  'consultar-padron': { en: ['Consultas > Datos de un CUIT'] },
  'consultar-resumen': { en: ['Consultas > Cuánto te queda del tope del monotributo'] },
  'exportar-resumen': { en: ['Consultas > Cuánto te queda del tope del monotributo'] },
  'constatar-comprobante': { en: ['Consultas > Constatar un comprobante recibido'] },
  'datos-copias': { en: ['Configuración > Datos locales'] },
  'datos-restaurar': { en: ['Configuración > Datos locales'] },
  'datos-ver': { en: ['Configuración > Datos locales'] },
  'consultar-parametros': { en: ['Consultas > Tablas de ARCA'] },
  'email-configurar': { en: ['Configuración > Email'] },
  'email-estado': { en: ['Configuración > Email'] },
  'email-probar': { en: ['Configuración > Email'] },
  'email-enviar': { en: ['Consultas > Mis comprobantes'] },
  'whatsapp-abrir': { en: ['Consultas > Mis comprobantes'] },
  'emisores-agregar': { en: ISSUERS },
  'emisores-alias': { en: ISSUERS },
  'emisores-eliminar': ONLY_COMMANDS_ISSUERS,
  'emisores-listar': { en: ISSUERS },
  'emisores-usar': { en: ISSUERS },
  'emisores-ver': ONLY_COMMANDS_ISSUERS,
  'emitir-factura': { en: ['Emitir factura'] },
  'emitir-factura-credito-electronica': { en: ['Emitir factura'] },
  'emitir-lote': { en: ['Cargar un archivo'] },
  'emitir-nota-credito': { en: ['Emitir nota de crédito'] },
  'emitir-nota-credito-electronica': { en: ['Emitir nota de crédito'] },
  'emitir-nota-debito': { en: ['Emitir nota de débito'] },
  'emitir-nota-debito-electronica': { en: ['Emitir nota de débito'] },
  'emitir-recibo': { en: ['Emitir recibo'] },
  'estado-arca': { en: ['Consultas > Estado de ARCA'] },
  'exportar-libro-iva': { en: ['Consultas > Libro IVA'] },
  'cerrar-mes': {
    en: [],
    excepcion: 'docs/modo-interactivo.md: El cierre de mes está solo en los comandos, por ahora',
  },
  // Se elige en "¿Emitimos?".
  'generar-pdf': { en: EMISSION_SCREENS },
  'generar-pdf-emitido': { en: ['Consultas > Mis comprobantes'] },
  'listar-ultimos': { en: ['Consultas > Mis comprobantes'] },
  'importar-comprobantes': { en: ['Consultas > Mis comprobantes'] },
  'items-agregar': { en: ['Ítems > Agregar un ítem'] },
  'items-cambiar-precios': { en: ['Ítems > Aumentar precios', 'Ítems > Reducir precios'] },
  'items-editar': { en: ITEMS_SEARCH },
  'items-eliminar': { en: ITEMS_SEARCH },
  'items-listar': { en: ITEMS_SEARCH },
  'items-exportar': { en: ['Ítems > Exportar tus ítems'] },
  'items-ver': { en: ITEMS_SEARCH },
  'listar-periodo': { en: ['Consultas > Comprobantes de un período'] },
  'exportar-comprobantes': { en: ['Consultas > Comprobantes de un período'] },
  'pdf-desinstalar': { en: ['Configuración > Plugin de PDF'] },
  'pdf-estado': { en: ['Configuración > Plugin de PDF'] },
  'pdf-instalar': {
    en: [],
    excepcion: 'docs/modo-interactivo.md: `arcli pdf instalar` está solo en los comandos, porque ya no hace falta',
  },
  'pendientes-dejar': { en: EMISSION_SCREENS },
  'pendientes-descartar': { en: PENDINGS_SCREEN },
  'pendientes-listar': { en: PENDINGS_SCREEN },
  'pendientes-exportar': { en: PENDINGS_SCREEN },
  'pendientes-reintentar': { en: PENDINGS_SCREEN },
  previsualizar: { en: EMISSION_SCREENS },
  'programadas-activar': { en: SCHEDULED_SCREEN },
  'programadas-cancelar': { en: SCHEDULED_SCREEN },
  'programadas-correr': {
    en: [],
    excepcion: 'docs/architecture.md: `arcli programadas correr` está solo en los comandos',
  },
  'programadas-desactivar': { en: SCHEDULED_SCREEN },
  'programadas-editar': { en: SCHEDULED_SCREEN },
  'programadas-listar': { en: SCHEDULED_SCREEN },
  'programadas-ver': { en: SCHEDULED_SCREEN },
  'programar-comprobante': { en: EMISSION_SCREENS },
  'repetir-comprobante': { en: ['Repetir un comprobante anterior'] },
  'revisar-comprobantes': {
    en: [],
    excepcion:
      'docs/modo-interactivo.md: Revisar sin emitir: sigue siendo `--revisar`; en el asistente, la vista previa ya valida cada comprobante antes de preguntar.',
  },
};

const APP_MODULES =
  'docs/architecture.md: Los módulos que son de la app (`completion`, `desktop-shortcut`, `examples`, `storybook`, `update-check`)';

const APP_THEMES = 'docs/architecture.md: `arcli temas` es de la app: solo cambia los colores de lo que se muestra';

/**
 * Comandos de la app que no son una operacion del nucleo, con el motivo (como en `excepcion`).
 *
 * @internal Lo lee el test de paridad.
 */
export const APP_COMMANDS: Readonly<Record<string, string>> = {
  __completar: APP_MODULES,
  'acceso-directo': APP_MODULES,
  completado: APP_MODULES,
  'completado desinstalar': APP_MODULES,
  'completado instalar': APP_MODULES,
  ejemplos: APP_MODULES,
  interactivo: 'docs/modo-interactivo.md: `arcli` sin argumentos abre un asistente',
  mcp: 'docs/architecture.md: `arcli mcp` no suma operaciones: corre los comandos que ya existen',
  planilla: 'docs/lotes-y-json.md: la planilla se crea solo con el comando: es un archivo para completar',
  storybook: APP_MODULES,
  temas: APP_THEMES,
  'temas probar': APP_THEMES,
  'temas usar': APP_THEMES,
};

/**
 * Opciones del asistente que no son una operacion del nucleo, con el motivo (como en `excepcion`).
 *
 * @internal Lo lee el test de paridad.
 */
export const APP_SCREENS: Readonly<Record<string, string>> = {
  'Actualizar a la versión': APP_MODULES,
  'Configuración > Acceso directo en el escritorio': APP_MODULES,
  'Configuración > Autocompletado': APP_MODULES,
  'Configuración > Temas de colores': APP_THEMES,
  Salir: 'docs/modo-interactivo.md: elegir **Salir**, cierra el asistente',
};
