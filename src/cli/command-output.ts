import { writeTerminalJson, writeTerminalOutput } from '../ui';

/**
 * El resultado de un comando en JSON o en texto, por stdout; solo se arma el formato que se imprime. Los avisos que
 * van por stderr antes o despues los escribe cada comando.
 */
export function writeCommandOutput(
  json: boolean,
  output: { readonly json: () => object; readonly text: () => string },
): void {
  if (json) {
    writeTerminalJson(output.json());

    return;
  }

  writeTerminalOutput(output.text());
}
