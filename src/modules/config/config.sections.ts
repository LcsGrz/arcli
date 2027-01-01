import type { ConfigPublicKey } from './config-key-table';

type ConfigSectionId =
  | 'asistente'
  | 'certificados'
  | 'cuenta'
  | 'datos'
  | 'email'
  | 'emisor'
  | 'exportacion'
  | 'facturacion'
  | 'fce'
  | 'ia'
  | 'monotributo'
  | 'pdf'
  | 'salida'
  | 'whatsapp';

export interface ConfigSection {
  readonly id: ConfigSectionId;
  readonly keys: readonly ConfigPublicKey[];
  readonly label: string;
}

/**
 * Secciones y orden de la configuracion. Las usan `arcli config` y "Modificar configuracion" del modo
 * interactivo, asi los dos muestran lo mismo en el mismo lugar. Cada clave publica aparece una sola vez.
 */
export const CONFIG_SECTIONS: readonly ConfigSection[] = [
  { id: 'cuenta', keys: ['cuit', 'puntoVenta', 'entorno'], label: 'Cuenta' },
  {
    id: 'certificados',
    keys: [
      'cert.testing',
      'key.testing',
      'cert.produccion',
      'key.produccion',
      'exportacion.cert.testing',
      'exportacion.key.testing',
      'exportacion.cert.produccion',
      'exportacion.key.produccion',
      'ticketPath',
    ],
    label: 'Certificados',
  },
  {
    id: 'facturacion',
    keys: ['emisor.facturaA', 'concepto', 'ivaReceptor', 'consultarPadron', 'alicuota', 'moneda', 'cotizacion'],
    label: 'Al facturar',
  },
  { id: 'fce', keys: ['cuenta', 'verificarFce'], label: 'Factura de crédito electrónica (FCE)' },
  { id: 'exportacion', keys: ['exportacion.actividad'], label: 'Factura de exportación (E)' },
  { id: 'monotributo', keys: ['monotributo.tope', 'monotributo.avisos'], label: 'Monotributo' },
  {
    id: 'emisor',
    keys: [
      'emisor.razonSocial',
      'emisor.domicilio',
      'emisor.inicioActividades',
      'emisor.iibb',
      'emisor.condicionIva',
      'emisor.logo',
    ],
    label: 'Datos del emisor (PDF)',
  },
  { id: 'pdf', keys: ['pdf', 'pdfCarpeta', 'pdfCuenta', 'pdfNavegador', 'condicionVenta'], label: 'PDF' },
  {
    id: 'email',
    keys: [
      'email.servidor',
      'email.puerto',
      'email.usuario',
      'email.claveArchivo',
      'email.remitente',
      'email.asunto',
      'email.cuerpo',
      'email.copia',
    ],
    label: 'Email',
  },
  { id: 'whatsapp', keys: ['whatsapp.mensaje'], label: 'WhatsApp' },
  { id: 'salida', keys: ['filasPorLista', 'emitir', 'json', 'bruto', 'tema'], label: 'Salida y listados' },
  { id: 'asistente', keys: ['asistente.comandoEquivalente', 'asistente.ofrecerGuardarCliente'], label: 'Asistente' },
  { id: 'ia', keys: ['mcp.confirmacion'], label: 'Conexión con IA' },
  { id: 'datos', keys: ['copias'], label: 'Datos locales' },
];

/** Nombre de cada dato, igual en `arcli config` y en el modo interactivo. */
export const CONFIG_LABELS: Record<ConfigPublicKey, string> = {
  alicuota: 'Alícuota de IVA (A y B)',
  'asistente.comandoEquivalente': 'Mostrar el comando equivalente',
  'asistente.ofrecerGuardarCliente': 'Ofrecer guardar clientes nuevos',
  bruto: 'Salida bruta',
  'cert.produccion': 'Certificado de producción',
  'cert.testing': 'Certificado de testing',
  concepto: 'Concepto',
  copias: 'Copia diaria',
  condicionVenta: 'Condición de venta (PDF de A, B y C)',
  cotizacion: 'Cotización (deprecada)',
  cuenta: 'Cuenta bancaria (CBU y alias)',
  cuit: 'CUIT del emisor',
  'email.asunto': 'Asunto',
  'whatsapp.mensaje': 'Mensaje',
  'email.claveArchivo': 'Archivo de la contraseña',
  'email.copia': 'Copia oculta al remitente',
  'email.cuerpo': 'Cuerpo',
  'email.puerto': 'Puerto',
  'email.remitente': 'Remitente',
  'email.servidor': 'Servidor',
  'email.usuario': 'Usuario',
  'emisor.condicionIva': 'Condición de IVA',
  'emisor.domicilio': 'Domicilio comercial',
  'emisor.facturaA': 'Factura A que emitís',
  'emisor.iibb': 'Ingresos Brutos',
  'emisor.inicioActividades': 'Inicio de actividades',
  'emisor.logo': 'Logo (PNG o JPG)',
  'emisor.razonSocial': 'Razón social',
  emitir: 'Emitir sin `--emitir`',
  entorno: 'Entorno',
  'exportacion.actividad': 'Actividad de exportación (WSFEX)',
  'exportacion.cert.produccion': 'Certificado de exportación (producción)',
  'exportacion.cert.testing': 'Certificado de exportación (testing)',
  'exportacion.key.produccion': 'Clave de exportación (producción)',
  'exportacion.key.testing': 'Clave de exportación (testing)',
  filasPorLista: 'Filas por lista',
  ivaReceptor: 'IVA del receptor',
  json: 'Salida JSON',
  'key.produccion': 'Clave privada de producción',
  'key.testing': 'Clave privada de testing',
  'mcp.confirmacion': 'Cómo confirmás lo que hace la IA',
  moneda: 'Moneda',
  'monotributo.avisos': 'Recordar la cuota y la recategorización',
  'monotributo.tope': 'Tope de ingresos anuales propio',
  pdf: 'Cuándo generar el PDF',
  pdfCarpeta: 'Carpeta de PDFs',
  pdfCuenta: 'Cuenta para cobrar en el PDF',
  pdfNavegador: 'Navegador para PDFs (deprecado)',
  puntoVenta: 'Punto de venta',
  tema: 'Tema de colores',
  ticketPath: 'Carpeta de tickets WSAA',
  verificarFce: 'Verificar régimen FCE del receptor',
  consultarPadron: 'IVA del receptor desde el padrón',
};
