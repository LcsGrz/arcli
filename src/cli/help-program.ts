import { DOCS_SITE_URL } from '../lib/links';
import { isStandaloneProgram } from '../lib/standalone-program';
import { VOUCHER_FAMILIES } from '../modules/catalog/voucher-kind-map';
import { resolveUpdateCommand } from '../modules/update-check/package-manager';
import { renderLogo, uiSymbol } from '../ui';

import { compactList, section } from './help-format';
import { familyShortcuts } from './help-vouchers';
import { CLI_VERSION } from './version';

/*
 * La ayuda de `arcli` a secas: la tabla de atajos, cómo empezar, dónde seguir y el logo del encabezado.
 */

/** Los atajos en una tabla familia × letra, en lugar de un renglón por atajo en la lista de comandos. */
function createProgramVoucherTable(): string {
  const width = Math.max(...VOUCHER_FAMILIES.map((family) => family.length)) + 2;
  const column = (value: string) => value.padEnd(7);
  const rows = VOUCHER_FAMILIES.map(
    (family) => `  ${family.padEnd(width)}${familyShortcuts(family).map(column).join('').trimEnd()}`,
  );

  return section(
    'Comprobantes (atajo por familia y letra)',
    [
      `  ${''.padEnd(width)}${['A', 'B', 'C', 'E'].map(column).join('').trimEnd()}`,
      ...rows,
      '  arcli fc ... es lo mismo que arcli factura c ...; cada uno tiene su ayuda: arcli fc --ayuda',
    ].join('\n'),
  );
}

function createProgramQuickStart(): string {
  return section(
    'Para empezar',
    compactList([
      'Revisá que esté todo listo: arcli config revisar',
      'Vista previa: arcli fc -m 300000 --cs --consumidor-final',
      'Emitir: agregá --emitir (sin el flag, en una terminal te pregunta). --produccion usa el entorno real.',
      'Paso a paso, sin flags: arcli (sin argumentos)',
      'Un comando se arma con el comprobante, --monto, el concepto (--cs, --cp, --csp), el receptor (--cuit, --dni o --consumidor-final) y su IVA (--ir-*).',
    ]),
  );
}

function createProgramMore(): string {
  // El programa armado no se actualiza con un gestor de paquetes.
  const update = isStandaloneProgram() ? '' : ` ${uiSymbol('separator')} Actualizar: ${resolveUpdateCommand()}`;

  return section(
    'Más ayuda',
    compactList([
      'Ejemplos listos para copiar: arcli ejemplos',
      'Autocompletado con Tab de comandos y flags: arcli completado instalar',
      'Ícono para abrir ARCLI con doble clic: arcli acceso-directo',
      'Para scripts, usá --json: la salida en texto puede cambiar.',
      `Documentación: ${DOCS_SITE_URL}`,
      `Repositorio: https://github.com/LcsGrz/arcli${update}`,
    ]),
  );
}

export function createProgramHelp(): string {
  return ['', createProgramVoucherTable(), '', createProgramQuickStart(), '', createProgramMore(), ''].join('\n');
}

export function createProgramHeader(): string {
  return `\n\n${renderLogo(CLI_VERSION)}\n\n`;
}
