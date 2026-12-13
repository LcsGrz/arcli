/*
 * Qué se dice de una base (o su turno) que otro tiene tomada más que la espera (`locked`), elegido por Lucas el 13/12.
 * Un solo texto para todas las superficies: el error de `arcli datos` y `arcli clientes`, el panel de `arcli datos` y
 * los avisos al emitir y al consultar. Las causas raras (un ARCLI pausado con Ctrl+Z, OneDrive o un antivirus en
 * Windows, NFS) están en docs/troubleshooting.md, no en el texto.
 */

const OTHERS_READING = 'Es posible que en este momento existan otras instancias de ARCLI leyendo los datos';

/** Con la sugerencia de reintentar: para un error, donde volver a probar no repite nada. */
export const LOCKED_RETRY_ADVICE = `${OTHERS_READING}; reintentá en un rato.`;

/**
 * Sin la sugerencia de reintentar: para el aviso de un guardado que falló después de emitir, donde "reintentá" podría
 * leerse como volver a emitir y duplicar el comprobante. Después va cuándo se guarda.
 */
export const LOCKED_NOTICE = `${OTHERS_READING}.`;
