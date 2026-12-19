/** Lo único que se puede pasar a `arcli` sin comando y que igual abra el asistente: el entorno. */
const ENVIRONMENT_FLAGS: ReadonlySet<string> = new Set(['--testing', '--produccion']);

/** Flags sin valor: un `ayuda` que viene después es un pedido de ayuda, no el valor del flag. */
const SWITCH_FLAGS: ReadonlySet<string> = new Set([...ENVIRONMENT_FLAGS, '--json', '--bruto']);

/**
 * `arcli ayuda`, `arcli fc ayuda` y `arcli` solo. Sin argumentos (o solo con `--testing` o `--produccion`), en una
 * terminal interactiva se abre el asistente en ese entorno; sin TTY sigue mostrando la ayuda.
 */
export function normalizeHelpArgv(argv: string[], interactive: boolean): string[] {
  const cliArgs = argv.slice(2);

  if (cliArgs.every((arg) => ENVIRONMENT_FLAGS.has(arg))) {
    return interactive ? [...argv.slice(0, 2), 'interactivo', ...cliArgs] : argv;
  }

  if (cliArgs[0] === 'ayuda') {
    const rest = cliArgs.slice(1);

    return argv.slice(0, 2).concat(rest.length > 0 ? [...rest, '--ayuda'] : ['--ayuda']);
  }

  // `--descripcion ayuda` es un valor, no un pedido de ayuda: solo cuenta si no viene despues de un flag que lleva
  // valor. `fc --json ayuda` si es la ayuda.
  const previous = cliArgs[cliArgs.length - 2];

  if (cliArgs[cliArgs.length - 1] === 'ayuda' && (!previous?.startsWith('-') || SWITCH_FLAGS.has(previous))) {
    return argv.slice(0, 2).concat([...cliArgs.slice(0, -1), '--ayuda']);
  }

  return argv;
}
