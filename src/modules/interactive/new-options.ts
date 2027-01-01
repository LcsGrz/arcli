/**
 * Version en que aparecio cada opcion del modo interactivo. Mientras arcli este a menos de dos versiones menores de
 * esa, la opcion se marca "(nuevo)" y la marca se apaga sola. Lo que todavia no se publico lleva la proxima version.
 */
const NEW_OPTION_SINCE = {
  'acceso-directo': '2.4.0',
  'acciones-del-comprobante': '2.12.0',
  autocompletado: '2.2.0',
  'cargar-archivo': '2.8.0',
  certificados: '2.3.0',
  clientes: '2.7.0',
  'clientes-desde-comprobantes': '2.8.0',
  consultas: '2.5.0',
  'comprobantes-periodo': '2.9.0',
  constatar: '2.7.0',
  'cuentas-bancarias': '2.8.0',
  'datos-consumidor-final': '2.6.0',
  'datos-locales': '2.7.0',
  email: '2.10.0',
  'exportar-listas': '2.11.0',
  whatsapp: '2.11.0',
  'factura-e': '2.2.0',
  'fce-estado': '2.10.0',
  'importar-comprobantes': '2.9.0',
  items: '2.10.0',
  'libro-iva': '2.8.0',
  monotributo: '2.6.0',
  'notas-e': '2.5.0',
  'notas-sobre-notas': '2.6.0',
  programados: '2.11.0',
  recibo: '2.3.0',
  'recibos-a-b': '2.6.0',
  'repetir-e': '2.5.0',
  resumen: '2.10.0',
  temas: '2.11.0',
  'varios-cuit': '2.11.0',
  'varias-alicuotas': '2.8.0',
} as const satisfies Record<string, `${number}.${number}.${number}`>;

export type NewOption = keyof typeof NEW_OPTION_SINCE;

/** Las opciones de Configuracion que tienen marca: el menu principal la marca mientras haya alguna nueva. */
export const CONFIG_MENU_NEW_OPTIONS: readonly NewOption[] = [
  'certificados',
  'autocompletado',
  'acceso-directo',
  'datos-locales',
  'cuentas-bancarias',
  'email',
  'temas',
  'varios-cuit',
];

const NEW_FOR_MINOR_VERSIONS = 2;

// Versiones menores desde 0.0: con un cambio de mayor, todo lo anterior queda lejos.
function minorIndex(version: string): number {
  const [major = 0, minor = 0] = version.split('.').map(Number);

  return major * 1000 + minor;
}

export function isNewOption(option: NewOption, currentVersion: string): boolean {
  return minorIndex(currentVersion) - minorIndex(NEW_OPTION_SINCE[option]) < NEW_FOR_MINOR_VERSIONS;
}

/** Un menu que se mira poco, como Configuracion, lleva la marca mientras tenga alguna opcion nueva adentro. */
export function hasNewOption(options: readonly NewOption[], currentVersion: string): boolean {
  return options.some((option) => isNewOption(option, currentVersion));
}
