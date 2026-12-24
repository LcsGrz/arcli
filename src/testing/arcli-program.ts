import type { SpawnOptions } from 'node:child_process';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = resolve('dist/cli/index.js');

/** Si los e2e corren sobre el programa armado (`bun run programa:probar`), para saltear lo que solo vale con Node. */
export const IS_PROGRAM = Boolean(process.env.ARCLI_PROGRAMA);

/** Solo lo del sistema: sin Node, Bun ni npm, como en la máquina de quien baja el programa. */
const SYSTEM_PATH =
  process.platform === 'win32'
    ? ['', 'Wbem', 'WindowsPowerShell\\v1.0']
        .map((folder) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', folder))
        .join(delimiter)
    : '/usr/bin:/bin:/usr/sbin:/sbin';

/** En Windows, Bun no encuentra un preload como `file:///D:/…`, y `BUN_OPTIONS` puede tomar la `\` como escape. */
const preloadPath = (preload: string): string =>
  (preload.startsWith('file:') ? fileURLToPath(preload) : preload).replaceAll('\\', '/');

export type Launch = readonly [command: string, args: readonly string[], options: SpawnOptions];

/**
 * Un `node [--import <archivo>] dist/cli/index.js <args>` de un e2e, corrido con el programa armado: los mismos
 * argumentos, los `--import` como preload de Bun y sin Node en el PATH. Sin programa, o con cualquier otro proceso, queda
 * igual.
 */
export function withProgram(program: string | undefined, [command, args, options]: Launch): Launch {
  const start = args.indexOf(CLI);

  if (!program || command !== process.execPath || start < 0) {
    return [command, args, options];
  }

  const preloads = args.slice(0, start).flatMap((arg, index, all) => (all[index - 1] === '--import' ? [arg] : []));
  // Los `--require` de NODE_OPTIONS les llegan también a los procesos que lance el programa.
  const required = (options.env ?? process.env).NODE_OPTIONS?.match(/(?<=--require=")[^"]+/g) ?? [];
  // En Windows la variable puede llamarse `Path`: con las dos, no se sabe cuál toma.
  const inherited = Object.entries(options.env ?? process.env).filter(
    ([name]) => !['NODE_OPTIONS', 'PATH'].includes(name.toUpperCase()),
  );

  return [
    resolve(program),
    args.slice(start + 1),
    {
      ...options,
      env: {
        ...Object.fromEntries(inherited),
        BUN_OPTIONS: [...required, ...preloads].map((preload) => `--preload=${preloadPath(preload)}`).join(' '),
        PATH: SYSTEM_PATH,
      },
    },
  ];
}
