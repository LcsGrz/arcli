/*
 * Qué hacer con una base (o su turno) que otro tiene tomada más que la espera (`locked`). Un solo texto para todas las
 * superficies: el error de `arcli datos` y `arcli clientes`, el panel de `arcli datos` y los avisos al emitir y al
 * consultar. Casi siempre es otro ARCLI, que puede estar pausado con Ctrl+Z y no soltarla nunca (no se le saca a un
 * proceso vivo); en Windows también puede ser OneDrive o un antivirus con el `-journal` abierto. El mismo texto en todos
 * los sistemas: Ctrl+Z no pausa en Windows, pero OneDrive también sincroniza en macOS.
 */

const CLOSE_HOLDER =
  'Cerrá los otros ARCLI y lo que tenga abierta la base (o retomá con `fg` el que pausaste con Ctrl+Z)';
const SYNCED_FOLDER =
  'Si no hay ninguno abierto, puede ser OneDrive o un antivirus: no sincronices la carpeta de datos.';

/**
 * Cómo destrabar la base, en dos oraciones. Con `then`, lo que sigue después de cerrarlos (`probá de nuevo`); sin él,
 * para un aviso que después dice cuándo se guarda.
 */
export function lockedAdvice(then?: string): string {
  return `${CLOSE_HOLDER}${then === undefined ? '' : ` y ${then}`}. ${SYNCED_FOLDER}`;
}
