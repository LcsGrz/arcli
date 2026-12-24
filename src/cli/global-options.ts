import type { Command } from 'commander';

import type { GlobalCliOptions } from './types';

/**
 * Las opciones globales las parsea el programa (commander no usa opciones posicionales), asi que estan en
 * cualquier comando. Cada comando declara solo las que usa: asi salen en su ayuda y, si se pasa otra, el aviso de
 * `ignored-global-options` avisa que no aplica.
 */
export function registerEnvironmentOptions(command: Command): Command {
  return command
    .option('--testing', 'usar entorno de testing en esta ejecución')
    .option('--produccion', 'usar entorno de producción en esta ejecución');
}

export function registerJsonOption(command: Command): Command {
  return command.option('--json', 'imprimir salida JSON');
}

/** Solo facturacion muestra la respuesta bruta de ARCA. */
function registerRawOption(command: Command): Command {
  return command.option('--bruto', 'mostrar la respuesta bruta de ARCA cuando exista');
}

/** Las cuatro: el programa (para que cualquier comando las acepte) y los comandos de facturacion. */
export function registerGlobalOptions(command: Command): Command {
  return registerRawOption(registerJsonOption(registerEnvironmentOptions(command)));
}

/** Entorno y salida: comandos que consultan ARCA pero no tienen respuesta bruta que mostrar. */
export function registerQueryOptions(command: Command): Command {
  return registerJsonOption(registerEnvironmentOptions(command));
}

export function getGlobalOptions(command: Command): GlobalCliOptions {
  return command.optsWithGlobals<GlobalCliOptions>();
}
