import { isTestRun } from '../../lib/test-run';

/**
 * La ponen el setup de los tests y el de los e2e, para el `arcli` compilado que lanzan.
 *
 * @internal Exportado para los tests.
 */
export const NO_SYSTEM_VARIABLE = 'ARCLI_SIN_SISTEMA';

/**
 * Lo que cambia la computadora de quien usa ARCLI, o le muestra algo fuera de la terminal (la tarea, las notificaciones y la
 * ventana para confirmar), pasa por acá: desde un test, corta.
 */
export function assertSystemAllowed(what: string): void {
  if (isTestRun() || process.env[NO_SYSTEM_VARIABLE] === '1') {
    throw new Error(`Los tests no tocan el sistema: ${what}.`);
  }
}
