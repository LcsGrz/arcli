import { CERTIFICATE_GUIDE_URL } from '../lib/links';
import { facturaASchema } from '../modules/catalog/voucher-values';
import { DEFAULT_MCP_CONFIRMATION, mcpConfirmationSchema } from '../modules/config/config.schemas';
import { CONFIG_LABELS, CONFIG_SECTIONS } from '../modules/config/config.sections';
import { BOOLEAN_CONFIG_KEYS, type ConfigPublicKey } from '../modules/config/config-key-table';
import { CONFIG_FIELDS } from '../modules/interactive/config-fields';

import { section } from './help-format';

/*
 * La ayuda de `arcli config` y sus subcomandos `establecer` y `agregar cuenta`.
 */

const BOOLEAN_CONFIG_VALUES = 'true/false, si/no o 1/0';

/** Valores de las claves que el asistente no edita o que, siendo booleanas, aceptan mas formas que si/no. */
const CONFIG_VALUE_OVERRIDES: Partial<Record<ConfigPublicKey, string>> = {
  ...Object.fromEntries(BOOLEAN_CONFIG_KEYS.map((key) => [key, BOOLEAN_CONFIG_VALUES])),
  alicuota: 'general, reducida, incrementada, cero o el número: 0, 2.5, 5, 10.5, 21, 27; por defecto 21',
  consultarPadron: `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'asistente.comandoEquivalente': `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'asistente.ofrecerGuardarCliente': `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'email.servidor': 'como smtp.miempresa.com',
  'email.puerto': '587 o 465; por defecto 587',
  'email.usuario': 'casi siempre es tu email',
  'email.claveArchivo': 'ruta de un archivo con la contraseña; `arcli email configurar` lo crea',
  'email.remitente': 'por defecto, el usuario',
  'email.asunto': 'un texto; acepta variables como {tipo}, {receptor} y {total}',
  'email.cuerpo': 'un texto, con las mismas variables',
  'whatsapp.mensaje': 'un texto, con las variables de `email.asunto`',
  'emisor.facturaA': `${facturaASchema.options.join(', ')}; por defecto comun`,
  'monotributo.avisos': `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'email.copia': `${BOOLEAN_CONFIG_VALUES}; por defecto no`,
  'mcp.confirmacion': `${mcpConfirmationSchema.options.join(', ')}; por defecto ${DEFAULT_MCP_CONFIRMATION}`,
  copias: `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
};

function describeConfigValues(key: ConfigPublicKey): string | undefined {
  const override = CONFIG_VALUE_OVERRIDES[key];

  if (override) {
    return override;
  }

  const field = CONFIG_FIELDS.find((candidate) => candidate.key === key);

  if (!field) {
    return undefined;
  }

  if (field.choices) {
    return field.choices.join(', ');
  }

  return field.path ? 'ruta' : field.hint;
}

/** Todas las claves publicas, por seccion, con su nombre y valores: sale de la misma tabla que `arcli config`. */
function createConfigKeysSection(): string {
  const lines = CONFIG_SECTIONS.flatMap((configSection) => [
    `  ${configSection.label}`,
    ...configSection.keys.map((key) => {
      const values = describeConfigValues(key);

      return `    - ${key}: ${CONFIG_LABELS[key]}${values ? ` (${values})` : ''}`;
    }),
  ]);

  return section(
    'Claves',
    [
      ...lines,
      '  Guardar: arcli config establecer <clave> <valor>. Borrar: arcli config eliminar <clave>.',
      '  Otra cuenta bancaria, sin borrar las guardadas: arcli config agregar cuenta <CBU> [ALIAS].',
    ].join('\n'),
  );
}

export function createConfigSetHelp(): string {
  return [
    '',
    createConfigKeysSection(),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config establecer puntoVenta 3',
        '  - arcli config establecer cuenta 0110599520000012345678 mi.alias.cbu',
        '  - Usar por defecto otra cuenta guardada: arcli config establecer cuenta nacion',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createConfigAddAccountHelp(): string {
  return [
    '',
    section(
      'Cómo funciona',
      [
        '  - Suma la cuenta a las guardadas; la primera queda predeterminada, y otra, con --predeterminada.',
        '  - El nombre sirve para elegirla: arcli config establecer cuenta <nombre> la usa por defecto, y --cuenta <nombre> en una factura FCE.',
        '  - Para borrar una: arcli config eliminar cuenta <nombre|CBU>.',
      ].join('\n'),
    ),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config agregar cuenta 0110599520000012345678 mi.alias.cbu --nombre nacion',
        '  - arcli config agregar cuenta 0170099220000067797370 --predeterminada',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createConfigHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Guardar valores por defecto para no repetir flags en cada corrida.',
        '  - Definir rutas de certificados y claves por entorno.',
        '  - Revisar si el entorno está listo antes de emitir.',
      ].join('\n'),
    ),
    '',
    section(
      'Casos comunes',
      [
        '  - Guardar valores por defecto para no repetir flags como puntoVenta, concepto o IVA receptor.',
        '  - Revisar si testing o producción tienen credenciales y contexto válidos.',
        '  - Entender por qué un comando pide datos que pensabas tener guardados.',
      ].join('\n'),
    ),
    '',
    section(
      'Comandos más usados',
      [
        '  - Ver config actual: arcli config',
        '  - Revisar entorno: arcli config revisar',
        '  - Ver ruta del archivo: arcli config ruta',
        '  - Guardar un valor por defecto: arcli config establecer puntoVenta 3',
        '  - Sacar el certificado de ARCA: arcli certificado generar --testing',
        '  - Guardar una credencial: arcli config establecer cert.testing /ruta/cert.crt',
      ].join('\n'),
    ),
    '',
    createConfigKeysSection(),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config establecer cuit 20333333334',
        '  - arcli config establecer entorno produccion',
        '  - arcli config establecer ivaReceptor consumidor-final',
        '  - arcli config establecer key.produccion /ruta/clave.key',
        '  - arcli config establecer ticketPath /ruta/tickets',
        '  - arcli config eliminar json',
      ].join('\n'),
    ),
    '',
    section(
      'Errores frecuentes',
      [
        '  - Faltan cert.testing o key.testing: corré `arcli config revisar`.',
        '  - Punto de venta no configurado: guardá puntoVenta o pasalo por flag.',
        '  - Emitir por defecto activado sin querer: revisá el valor de emitir.',
      ].join('\n'),
    ),
    '',
    section(
      '¿No tenés certificado todavía?',
      ['  - Guía paso a paso (testing y producción), con capturas de ARCA:', `    ${CERTIFICATE_GUIDE_URL}`].join('\n'),
    ),
    '',
  ].join('\n');
}
