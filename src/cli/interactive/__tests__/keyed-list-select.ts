import { PassThrough } from 'node:stream';

/*
 * La pregunta de lista de verdad, con las teclas por un stream propio y lo dibujado descartado: para el test de
 * `arcli resumen` y el del mismo resumen en el asistente. Sin imports de la app, para usarlo desde un `vi.mock`.
 */

export const ESC = '\u001B';

/** Lo que se aprieta en cada pregunta (una función corre algo antes), y lo que se preguntó con sus opciones. */
export interface KeyedTerminal {
  readonly asked: string[];
  readonly keys: Array<string | (() => string)>;
}

type RealListSelect = typeof import('../list-select');

/** El módulo `list-select` con `listSelect` contestando las teclas de `terminal`; en una pregunta de más, Ctrl+C. */
export function keyedListSelect(real: RealListSelect, terminal: KeyedTerminal): RealListSelect {
  return {
    ...real,
    listSelect: ((
      config: { readonly choices: ReadonlyArray<{ readonly name?: string }>; readonly message: string },
      context: object = {},
    ) => {
      const input = new PassThrough();
      const next = terminal.keys.shift() ?? '\u0003';
      const keys = typeof next === 'function' ? next() : next;

      terminal.asked.push(
        `${config.message} [${config.choices.map(({ name }) => (name ?? '').replace(/^\S+ /, '')).join(' | ')}]`,
      );
      setTimeout(() => {
        if (keys === ESC) {
          process.stdin.emit('keypress', '', { name: 'escape' });
        } else {
          input.write(keys);
        }
      }, 5);

      return real.listSelect(config as never, { ...context, input, output: new PassThrough().resume() } as never);
    }) as never,
  };
}
