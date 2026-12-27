// PowerShell toma también las comillas tipográficas como simples: se duplican igual que `'`.
const SINGLE_QUOTES = /['‘’‚‛]/g;

/** Un texto entre comillas simples, donde PowerShell no reemplaza nada. */
export function quotePowerShell(value: string): string {
  return `'${value.replace(SINGLE_QUOTES, '$&$&')}'`;
}

/** Los argumentos de `powershell.exe` para correr `script`: en UTF-16 y base64, sin pelear con las comillas de cada shell. */
export function powerShellArguments(script: string): readonly string[] {
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}
