/** Sin comillas: lo que ninguna shell interpreta. `\w` es solo ASCII, así que `ñ` o `é` van entre comillas. */
const SAFE_ARGUMENT = /^[\w./:,-]+$/;
// PowerShell toma también las comillas tipográficas como simples: se duplican igual que `'`.
const POWERSHELL_SINGLE_QUOTES = /['‘’‚‛]/g;
/** Las comillas que cada shell escapa distinto (`portableShellArgument`). Sin `g`: `test` no guarda estado. */
const ANY_SINGLE_QUOTE = /['‘’‚‛]/;

/**
 * Comillas solo cuando hacen falta, para que un comando armado se pueda pegar tal cual. Son simples porque adentro
 * nada se expande (`!`, `$`, backtick): en bash, zsh y fish la `'` se escribe `'\''`; en Windows (PowerShell), `''`.
 *
 * @internal Exportado para los tests.
 */
export function quoteShellArgument(value: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    return SAFE_ARGUMENT.test(value) ? value : `'${value.replace(POWERSHELL_SINGLE_QUOTES, '$&$&')}'`;
  }

  return SAFE_ARGUMENT.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Une los argumentos en un comando para pegar en la terminal, con comillas solo donde hacen falta. */
export function formatShellCommand(args: readonly string[], platform: NodeJS.Platform): string {
  return args.map((arg) => quoteShellArgument(arg, platform)).join(' ');
}

/**
 * El argumento como lo escribiría `quoteShellArgument` en cualquier plataforma, para un texto que no sabe a qué shell
 * va (un aviso o una sugerencia del núcleo): sin comillas o entre simples, que bash, zsh, fish y PowerShell leen igual.
 * `undefined` si tiene una comilla simple, que cada shell escapa distinto: quien llama usa otra referencia.
 */
export function portableShellArgument(value: string): string | undefined {
  if (ANY_SINGLE_QUOTE.test(value)) {
    return undefined;
  }

  return quoteShellArgument(value, 'linux');
}
