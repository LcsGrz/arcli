import {
  createPrompt,
  isDownKey,
  isEnterKey,
  isTabKey,
  isUpKey,
  makeTheme,
  useKeypress,
  usePrefix,
  useState,
} from '@inquirer/core';
import { type Dirent, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { bold, colorize, keysHelpSeparator, pointerRow, scrollWindow, uiSymbol, withScrollHints } from '../../ui';

import { promptColors } from './prompt-theme';

/** Las sugerencias que se ven a la vez debajo del campo; el resto, con "↓ N más" (`scrollHint`). */
const MAX_SUGGESTIONS = 8;

export interface PathInputConfig {
  /**
   * Las extensiones de los archivos que lee quien abre el campo, con el punto (`.json`): van primero y en otro color, y
   * son los únicos que Tab completa. Se sugieren también los demás archivos y siempre las carpetas.
   */
  readonly extensions: readonly string[];
  /** Lo que hace Esc, para la linea de teclas ("volver"): lo ataja quien abre el campo. Sin esto, no se nombra. */
  readonly escapeLabel?: string;
  readonly message: string;
  readonly theme?: {
    readonly icon?: { readonly cursor: string };
    readonly prefix?: { readonly done: string; readonly idle: string };
    readonly spinner?: { readonly frames: string[]; readonly interval: number };
  };
  /** Con la ruta absoluta; sincrona, como la de `textInput`. El error se ve debajo del campo. */
  readonly validate?: (path: string) => string | true;
}

/** Enter sin escribir nada. */
const EMPTY_PATH = 'Escribí o arrastrá la ruta del archivo.';

/**
 * Lo escrito o pegado en el campo, como ruta absoluta: sin las comillas ni los escapes de lo arrastrado
 * (`normalizeDroppedPath`), y lo relativo desde la carpeta personal, que es donde arranca el campo.
 *
 * @internal Exportado para los tests, que reemplazan el campo y devuelven lo mismo.
 */
export function resolveTypedPath(value: string, platform: NodeJS.Platform = process.platform): string {
  const path = normalizeDroppedPath(value, platform);

  return isAbsolute(path) ? resolve(path) : resolve(homedir(), path);
}

/** Lo escrito sin cerrar todavía: una comilla de apertura de lo pegado no es parte de la ruta. */
function typedPrefix(value: string): string {
  const trimmed = value.trimStart();

  return /^['"]/.test(trimmed) && !/^(['"]).*\1\s*$/.test(trimmed) ? trimmed.slice(1) : trimmed;
}

/** La carpeta que se está recorriendo y el comienzo del nombre que se busca adentro. */
function splitTyped(value: string): { readonly folderText: string; readonly start: string } {
  const typed = typedPrefix(value);
  const cut = Math.max(typed.lastIndexOf('/'), process.platform === 'win32' ? typed.lastIndexOf('\\') : -1);

  return cut === -1
    ? { folderText: '', start: typed }
    : { folderText: typed.slice(0, cut + 1), start: typed.slice(cut + 1) };
}

/** Una carpeta (también un enlace a una). */
function isFolder(folder: string, entry: Dirent): boolean {
  if (entry.isDirectory()) {
    return true;
  }

  try {
    return entry.isSymbolicLink() && statSync(join(folder, entry.name)).isDirectory();
  } catch {
    return false;
  }
}

/** Un archivo (también un enlace a uno; un enlace roto, no). */
function isFile(folder: string, entry: Dirent): boolean {
  if (entry.isFile()) {
    return true;
  }

  try {
    return entry.isSymbolicLink() && statSync(join(folder, entry.name)).isFile();
  } catch {
    return false;
  }
}

interface Suggestion {
  readonly folder: boolean;
  readonly name: string;
  /** Un archivo con una de las extensiones que lee el campo; las carpetas no. */
  readonly valid: boolean;
}

/**
 * Lo que hay en la carpeta de lo escrito y empieza igual (sin distinguir mayúsculas): las carpetas primero, después
 * los archivos con una de `extensions` y al final los demás, sin los ocultos. Una carpeta que no existe o no se puede leer no sugiere nada.
 */
function listSuggestions(value: string, extensions: readonly string[]): Suggestion[] {
  const { folderText, start } = splitTyped(value);
  const folder = folderText ? resolveTypedPath(folderText) : homedir();
  let entries: Dirent[];

  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }

  const lowerStart = start.toLowerCase();
  const suggestions = entries.flatMap((entry): Suggestion[] => {
    const lower = entry.name.toLowerCase();

    if (entry.name.startsWith('.') || !lower.startsWith(lowerStart)) {
      return [];
    }

    if (isFolder(folder, entry)) {
      return [{ folder: true, name: entry.name, valid: false }];
    }

    return isFile(folder, entry)
      ? [
          {
            folder: false,
            name: entry.name,
            valid: extensions.some((extension) => lower.endsWith(extension.toLowerCase())),
          },
        ]
      : [];
  });

  return suggestions.sort(
    (left, right) =>
      Number(right.folder) - Number(left.folder) ||
      Number(right.valid) - Number(left.valid) ||
      left.name.localeCompare(right.name, 'es'),
  );
}

/** Lo que comparten al principio todos los nombres (sin distinguir mayúsculas), con las del primero. */
function commonStart(names: readonly string[]): string {
  const [first = '', ...rest] = names;
  let length = first.length;

  for (const name of rest) {
    let same = 0;

    while (same < length && same < name.length && name[same]?.toLowerCase() === first[same]?.toLowerCase()) {
      same += 1;
    }

    length = same;
  }

  return first.slice(0, length);
}

/**
 * Tab: con una sola que coincide, la completa (una carpeta, con la barra, para seguir adentro); con varias, completa
 * lo que tienen en común. Sin nada para completar, lo escrito queda igual.
 */
function completeTyped(value: string, suggestions: readonly Suggestion[]): string {
  const { folderText, start } = splitTyped(value);
  const [only] = suggestions;

  if (suggestions.length === 1 && only) {
    return `${folderText}${only.name}${only.folder ? sep : ''}`;
  }

  const shared = commonStart(suggestions.map(({ name }) => name));

  return shared.length > start.length ? `${folderText}${shared}` : value;
}

/** Lo que queda escrito al elegir una pista: la carpeta, con la barra para seguir adentro. */
function suggestionText(value: string, { folder, name }: Suggestion): string {
  return `${splitTyped(value).folderText}${name}${folder ? sep : ''}`;
}

/**
 * Una pista en tres colores: las carpetas en `info` y negrita, con la barra al final (que las distingue sin color),
 * los archivos del formato que lee el campo en `success` y los demás atenuados.
 *
 * @internal Exportado para los tests.
 */
export function suggestionRow({ folder, name, valid }: Suggestion): string {
  if (folder) {
    return bold(colorize(`${name}${sep}`, 'info'));
  }

  return colorize(name, valid ? 'success' : 'muted');
}

/**
 * Las pistas visibles, con la marcada en el medio de la página (`scrollWindow`) y una línea en blanco arriba y abajo
 * que las separa del campo y de las teclas.
 */
function suggestionRows(suggestions: readonly Suggestion[], selected: number): string[] {
  if (suggestions.length === 0) {
    return [];
  }

  const window = scrollWindow(suggestions.length, Math.max(selected, 0), MAX_SUGGESTIONS);
  const shown = suggestions
    .slice(window.start, window.end)
    .map((suggestion, index) => pointerRow(suggestionRow(suggestion), window.start + index === selected, bold));

  // Los avisos de arriba y abajo quedan en blanco sin nada oculto: la lista no cambia de alto al moverse.
  return ['', ...withScrollHints(window, { above: window.start, below: suggestions.length - window.end }, shown), ''];
}

/** Las teclas, en una linea `muted` debajo, como el "[esc] para volver" de las preguntas de texto. */
function keysLine(escapeLabel: string | undefined, hasSuggestions: boolean): string {
  const keys = [
    ...(hasSuggestions ? [`[${uiSymbol('keysMove')}] para mover`, '[enter] para elegir'] : []),
    '[tab] para completar',
    ...(escapeLabel ? [`[esc] para ${escapeLabel}`] : []),
  ];

  return colorize(keys.join(keysHelpSeparator()), 'muted');
}

/**
 * El campo de una ruta: se escribe, se pega o se arrastra el archivo a la terminal (con comillas o espacios
 * escapados, `normalizeDroppedPath`). Lo relativo es desde la carpeta personal, donde arranca: debajo sugiere las
 * carpetas y los archivos de la carpeta de lo escrito (los de `extensions` primero), sin los ocultos, y Tab completa.
 * Con ↑↓ se marca una pista: Enter entra a la carpeta o elige el archivo; escribir suelta la marca.
 * Devuelve la ruta absoluta. Como `textInput`, la validación es sincrona y su error se ve debajo del campo.
 */
export const pathInput = createPrompt((config: PathInputConfig, done: (value: string) => void) => {
  const theme = makeTheme(promptColors(), config.theme);
  const [status, setStatus] = useState<'done' | 'idle'>('idle');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  // La pista marcada con las flechas; -1, ninguna (Enter usa lo escrito).
  const [selected, setSelected] = useState(-1);
  const prefix = usePrefix({ status, theme });
  const suggestions = status === 'idle' ? listSuggestions(value, config.extensions) : [];

  useKeypress((key, rl) => {
    if (status !== 'idle') {
      return;
    }

    const chosen = suggestions[selected];

    if (isEnterKey(key) && chosen?.folder) {
      // Entra a la carpeta: readline ya vacio la linea y queda la ruta de la carpeta.
      const inside = suggestionText(value, chosen);

      rl.clearLine(0);
      rl.write(inside);
      setValue(inside);
      setSelected(-1);
      setError(undefined);
    } else if (isEnterKey(key)) {
      const typed = chosen ? suggestionText(value, chosen) : value;

      if (!typed.trim()) {
        setError(EMPTY_PATH);

        return;
      }

      const path = resolveTypedPath(typed);
      const valid = config.validate?.(path) ?? true;

      if (valid === true) {
        setError(undefined);
        setValue(typed);
        setStatus('done');
        done(path);
      } else {
        // Readline ya vacio la linea con el Enter: lo escrito vuelve para corregirlo.
        rl.write(typed);
        setValue(typed);
        setSelected(-1);
        setError(valid || EMPTY_PATH);
      }
    } else if (isUpKey(key) || isDownKey(key)) {
      // Las flechas no escriben: readline las tomaria como historial. Recorren las pistas y, pasadas las puntas,
      // vuelven a no marcar ninguna.
      const step = isUpKey(key) ? -1 : 1;
      const next = selected + step;

      rl.clearLine(0);
      rl.write(value);
      setSelected(next < -1 ? suggestions.length - 1 : next >= suggestions.length ? -1 : next);
    } else if (isTabKey(key)) {
      // Readline escribio el tab: se saca y queda lo completado.
      // Tab solo completa carpetas y archivos del formato: un archivo de otro no se elige completando.
      const completed = completeTyped(
        value,
        suggestions.filter(({ folder, valid }) => folder || valid),
      );

      rl.clearLine(0);
      rl.write(completed);
      setValue(completed);
      setSelected(-1);
      setError(undefined);
    } else {
      setValue(rl.line);
      setSelected(-1);
      setError(undefined);
    }
  });

  const message = theme.style.message(config.message, status);

  if (status === 'done') {
    return [prefix, message, theme.style.answer(value.trim())].filter(Boolean).join(' ');
  }

  const below = [
    ...(error ? [theme.style.error(error)] : []),
    ...suggestionRows(suggestions, selected),
    keysLine(config.escapeLabel, suggestions.length > 0),
  ];

  return [`${[prefix, message].filter(Boolean).join(' ')} ${value}`, below.join('\n')];
});
