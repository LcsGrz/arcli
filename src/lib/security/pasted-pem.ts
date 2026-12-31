/** Lo que se dice en lugar de repetir lo pegado: una clave privada no puede quedar en la pantalla ni en un log. */
export const PASTED_PEM = {
  message: 'Acá va la ruta del archivo de la clave o del certificado, no su contenido.',
  suggestion: 'Guardá el contenido en un archivo y poné la ruta de ese archivo.',
} as const;

/**
 * Una línea de base64 como las de un PEM (64 caracteres) o el contenido entero en una sola. Una ruta casi siempre trae
 * algo que el base64 no tiene (`.`, `-`, `_`, `:`, un espacio) o empieza con `/`; si no, se distingue por un tramo largo
 * con mayúsculas, minúsculas y números.
 */
function isBase64Line(text: string): boolean {
  return (
    /^[A-Za-z\d+][A-Za-z\d+/]{59,}={0,2}$/.test(text) &&
    text.split('/').some((run) => run.length >= 20 && /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run))
  );
}

/**
 * Si es el contenido de una clave o un certificado, entero o una parte, y no la ruta de su archivo. También con saltos
 * de línea escritos (`\n`), con guiones adelante o como `clave=valor`.
 */
export function looksLikePastedPem(value: string): boolean {
  return (
    /-----(?:BEGIN|END)/.test(value) ||
    value.split(/(?:\s|\\[nr])+/).some((line) => isBase64Line(line.replace(/^-*(?:[\w.]+=(?=[^=]))?/, '')))
  );
}
