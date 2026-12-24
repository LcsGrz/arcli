import type { Command } from 'commander';

import { upperFirst } from '../../lib/text/title-case';
import { EXPORT_LANGUAGE_HINT } from '../../modules/catalog/export-values';
import { ALL_HABITUAL_KEYS, HABITUAL_FLAGS, type HabitualKey } from '../../modules/clients/client-habitual';
import type { ClearableClientField } from '../../modules/clients/client-input';

import { registerIvaReceptorOptions } from './billing.command.options';

/** `--email` se repite: cada uno se suma a la lista. */
const collect = (value: string, previous: string[] | undefined) => [...(previous ?? []), value];

/** El flag que vacía ese dato: `emails` es `--sin-email`, `nombreFantasia`, `--sin-nombre-fantasia`. */
export function clearFlagWord(field: ClearableClientField): string {
  return field === 'emails' ? 'email' : field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Lo que dice la ayuda de cada `--sin-<dato>`. */
export const CLEAR_DESCRIPTIONS: Readonly<Record<ClearableClientField, string>> = {
  alias: 'sacarle el alias (se lo encuentra por su documento)',
  contacto: 'vaciar el contacto',
  domicilio: 'vaciar el domicilio',
  emails: 'vaciar los emails',
  nombreFantasia: 'vaciar el nombre de fantasía',
  notas: 'vaciar las notas',
  telefono: 'vaciar el teléfono',
};

/**
 * Los valores habituales: lo que se usa al facturarle con `--cliente` si no se escribe otra cosa. Con los nombres de
 * facturar; van a la familia del cliente (uno del exterior, a la E).
 */
const HABITUAL_OPTIONS: Readonly<Record<HabitualKey, { readonly description: string; readonly value: string }>> = {
  alicuotaIva: { description: 'valor habitual en A y B: la alícuota de IVA (21, 10.5, general…)', value: '<tasa>' },
  codigoMoneda: { description: 'valor habitual: la moneda (PES, DOL, USD…)', value: '<codigo>' },
  concepto: { description: 'valor habitual en A, B y C: productos, servicios o productos-servicios', value: '<tipo>' },
  condicionVenta: { description: 'valor habitual en A, B y C: la condición de venta del PDF', value: '<texto>' },
  cuenta: {
    description: 'valor habitual en la factura FCE: una cuenta bancaria guardada en la config (se guarda su nombre)',
    value: '<nombre|CBU>',
  },
  descripcion: { description: 'valor habitual: la descripción del comprobante', value: '<texto>' },
  formaPago: { description: 'valor habitual en la E: la forma de pago', value: '<texto>' },
  idioma: { description: `valor habitual en la E: el idioma (${EXPORT_LANGUAGE_HINT})`, value: '<codigo>' },
  incoterm: { description: 'valor habitual en la E: el incoterm (FOB…)', value: '<codigo>' },
  tipoExpo: {
    description: 'valor habitual en la E: el tipo de exportación (1 bienes, 2 servicios, 4 otros)',
    value: '<1|2|4>',
  },
};

/** La clave de commander de un flag: `--condicion-venta` es `condicionVenta`; con `sin`, `sinCondicionVenta`. */
export function optionKey(flag: string, prefix = ''): string {
  const camel = flag.slice(2).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());

  return prefix ? `${prefix}${upperFirst(camel)}` : camel;
}

function registerHabitualOptions(command: Command): Command {
  for (const key of ALL_HABITUAL_KEYS) {
    command.option(`${HABITUAL_FLAGS[key]} ${HABITUAL_OPTIONS[key].value}`, HABITUAL_OPTIONS[key].description);
  }

  return command;
}

/** Los flags de los datos del cliente: los de `agregar`, que `editar` repite. */
export function registerClientDataOptions(command: Command, verb: 'agregar' | 'editar'): Command {
  const replaces = verb === 'editar' ? '; reemplaza la lista' : '';

  registerIvaReceptorOptions(
    command
      .option('--cuit <numero>', 'CUIT del cliente')
      .option('--cuil <numero>', 'CUIL del cliente')
      .option('--dni <numero>', 'DNI del cliente')
      .option('--nombre <texto>', 'razón social o nombre y apellido')
      .option('--nombre-fantasia <texto>', 'nombre de fantasía, para reconocerlo y buscarlo')
      .option(
        '--alias <texto>',
        'nombre corto para encontrarlo (`acme`); no es el alias del CBU de la FCE. No puede ser solo números',
      ),
    'condición de IVA, con los valores de facturar (alias: --ir)',
  );

  return registerHabitualOptions(
    command
      .option('--domicilio <texto>', 'domicilio')
      .option('--email <direccion>', `email; repetilo para varios${replaces}`, collect)
      .option('--telefono <texto>', 'teléfono')
      .option('--contacto <texto>', 'persona de contacto')
      .option('--notas <texto>', 'notas propias')
      .option(
        '--pais-destino <pais>',
        'cliente del exterior: el código de ARCA del país (212) o su nombre (con nombre, consulta la tabla de ARCA)',
      )
      .option('--cuit-pais <numero>', 'cliente del exterior: el CUIT del país')
      .option('--id-impositivo <texto>', 'cliente del exterior: su ID impositivo'),
  );
}
