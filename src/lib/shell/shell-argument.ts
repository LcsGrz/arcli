/** Sin comillas: lo que ninguna shell interpreta. `\w` es solo ASCII, así que `ñ` o `é` van entre comillas. */
const SAFE_ARGUMENT = /^[\w./:,-]+$/;
// PowerShell toma también las comillas tipográficas como simples: se duplican igual que `'`.
const POWERSHELL_SINGLE_QUOTES = /['‘’‚‛]/g;
/** Las comillas que cada shell escapa distinto (`portableShellArgument`). Sin `g`: `test` no guarda estado. */
const ANY_SINGLE_QUOTE = /['‘’‚‛]/;

/**
 * Comillas solo cuando hacen falta, para que un comando armado se pueda pegar tal cual. Son simples porque adentro
 * nada se expande (`!`, `$`, backtick): en bash, zsh y fish la `'` se escribe `'\''`; en Windows (PowerShell), `''`.
 * En Windows, lo que solo tiene una coma (`1500,50`) va entre dobles: sin comillas, PowerShell la cambia por un espacio al
 * llamar al script que instala npm, y `cmd` no saca las simples.
 *
 * @internal Exportado para los tests.
 */
export function quoteShellArgument(value: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    if (SAFE_ARGUMENT.test(value)) {
      return value.includes(',') ? `"${value}"` : value;
    }

    return `'${value.replace(POWERSHELL_SINGLE_QUOTES, '$&$&')}'`;
  }

  return SAFE_ARGUMENT.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Une los argumentos en un comando para pegar en la terminal, con comillas solo donde hacen falta. */
export function formatShellCommand(args: readonly string[], platform: NodeJS.Platform): string {
  return args.map((arg) => quoteShellArgument(arg, platform)).join(' ');
}

/**
 * El argumento como lo escribiría `quoteShellArgument` en cualquier plataforma, para un texto que no sabe a qué shell
 * va (un aviso o una sugerencia del núcleo): como en Windows, que bash, zsh y fish leen igual.
 * `undefined` si tiene una comilla simple, que cada shell escapa distinto: quien llama usa otra referencia.
 */
export function portableShellArgument(value: string): string | undefined {
  if (ANY_SINGLE_QUOTE.test(value)) {
    return undefined;
  }

  return quoteShellArgument(value, 'win32');
}
