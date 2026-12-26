import {
  createPrompt,
  isBackspaceKey,
  isEnterKey,
  isTabKey,
  makeTheme,
  useEffect,
  useKeypress,
  usePrefix,
  useState,
} from '@inquirer/core';

import { colorize, shouldUseColor, usesAsciiBorders } from '../../ui';

import { promptColors } from './prompt-theme';
import { TAB_ANSWER } from './text-hints';

export interface TextInputConfig {
  /** Con esto, Tab cierra la pregunta con `TAB_ANSWER` (lo escrito se descarta) y no completa el valor por defecto. */
  readonly tab?: boolean;
  /** Se acepta con Enter con el campo vacio (o se escribe con Tab) y se ve como "enter: …"; Backspace lo descarta. */
  readonly default?: string;
  /** Una linea atenuada debajo del campo, como "[esc] para volver". */
  readonly help?: string;
  readonly message: string;
  /**
   * Lo que se puede escribir, como "como 3-1234 o 00003-00001234": atenuado dentro del campo vacio, y sin color entre
   * parentesis. Desaparece al escribir, no se muestra con un valor por defecto y Enter no lo acepta: no es un valor.
   */
  readonly placeholder?: string;
  /**
   * Una respuesta anterior: arranca escrita para editarla, y lo que quede en el campo es la respuesta. Borrada entera, el
   * campo queda vacio (o con `default`, si hay), nunca vuelve sola.
   */
  readonly initial?: string;
  /** Para una contraseña: se ve un * por letra, y si no es válida el campo se vacía. */
  readonly secret?: boolean;
  readonly theme: {
    readonly icon?: { readonly cursor: string };
    readonly prefix?: { readonly done: string; readonly idle: string };
    readonly spinner?: { readonly frames: string[]; readonly interval: number };
    readonly style?: { readonly defaultAnswer?: (text: string) => string };
  };
  /** Sincrona: a diferencia de @inquirer/input, no espera una promesa (ninguna pregunta del asistente la usa). */
  readonly validate?: (value: string) => string | true;
}

/**
 * Si `validate` rechaza sin mensaje (`''`), como el "You must provide a valid value" de @inquirer/input.
 *
 * @internal Exportado para los tests.
 */
export const INVALID_ANSWER = 'Lo escrito no es válido: revisalo.';

/**
 * La ayuda dentro del campo vacio. Sin color no se distingue de lo escrito: va entre parentesis. Con ARCLI_ASCII
 * tambien, porque esas terminales suelen no tener el atenuado.
 */
function placeholderText(placeholder: string): string {
  return shouldUseColor() && !usesAsciiBorders() ? colorize(placeholder, 'muted') : `(${placeholder})`;
}

/**
 * Pregunta de texto con placeholder. @inquirer/input no tiene placeholder: su `default` es un valor que Enter acepta.
 * Se arma sobre @inquirer/core, como `filterList`, con lo mismo de @inquirer/input (valor por defecto, Tab y la
 * validacion con el error debajo) y el placeholder. Limite: el cursor queda despues del placeholder, porque
 * @inquirer/core lo deja al final de la linea dibujada; al escribir el placeholder desaparece y el cursor queda en su
 * lugar. Otro limite: la validacion es sincrona, sin el estado "cargando" de @inquirer/input; una validacion async
 * habria que sumarla con ese estado y con el `rl.clearLine` de las teclas que llegan mientras valida.
 */
export const textInput = createPrompt((config: TextInputConfig, done: (value: string) => void) => {
  const theme = makeTheme(promptColors(), config.theme);
  const [status, setStatus] = useState<'done' | 'idle'>('idle');
  const [defaultValue, setDefaultValue] = useState(config.default ?? '');
  const [error, setError] = useState<string | undefined>(undefined);
  const [value, setValue] = useState('');
  const prefix = usePrefix({ status, theme });

  useKeypress((key, rl) => {
    if (status !== 'idle') {
      return;
    }

    if (isEnterKey(key)) {
      // El placeholder no cuenta: vacio y sin valor por defecto, la respuesta es vacia y se valida asi.
      const answer = value || defaultValue;
      const valid = config.validate?.(answer) ?? true;

      if (valid === true) {
        setError(undefined);
        setValue(answer);
        setStatus('done');
        done(answer);
      } else {
        // Readline ya vacio la linea con el Enter: lo escrito vuelve para corregirlo. Un secreto, no: no se ve qué corregir.
        if (config.secret) {
          setValue('');
        } else {
          rl.write(value);
        }

        // Un validador que rechaza sin decir por que no deja Enter trabado en silencio.
        setError(valid || INVALID_ANSWER);
      }
    } else if (isTabKey(key) && config.tab) {
      // Saca el tab que escribio readline.
      rl.clearLine(0);
      setValue('');
      setStatus('done');
      done(TAB_ANSWER);
    } else if (isBackspaceKey(key) && !value) {
      setDefaultValue('');
    } else if (isTabKey(key) && !value) {
      setDefaultValue('');
      // Saca el tab que escribio readline.
      rl.clearLine(0);
      rl.write(defaultValue);
      setValue(defaultValue);
    } else {
      setValue(rl.line);
      setError(undefined);
    }
  });

  // Una respuesta anterior arranca escrita, para editarla. A diferencia del `prefill: 'editable'` de @inquirer/input, no
  // es el valor por defecto: borrarla entera no la devuelve con Enter.
  useEffect((rl) => {
    if (config.initial) {
      rl.write(config.initial);
      setValue(config.initial);
    }
  }, []);

  const message = theme.style.message(config.message, status);
  const shown = config.secret ? '*'.repeat(value.length) : value;

  if (status === 'done') {
    return [prefix, message, theme.style.answer(shown)].filter(Boolean).join(' ');
  }

  const field = shown
    ? shown
    : defaultValue
      ? theme.style.defaultAnswer(defaultValue)
      : config.placeholder
        ? placeholderText(config.placeholder)
        : '';
  const below = [error ? theme.style.error(error) : '', config.help ? colorize(config.help, 'muted') : ''];

  // El espacio despues de la pregunta va siempre: lo escrito empieza ahi.
  return [`${[prefix, message].filter(Boolean).join(' ')} ${field}`, below.filter(Boolean).join('\n')];
});
