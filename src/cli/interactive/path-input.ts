import { createPrompt, isEnterKey, isTabKey, makeTheme, useKeypress, usePrefix, useState } from '@inquirer/core';
import { type Dirent, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { bold, colorize, scrollHint, uiSymbol } from '../../ui';

/** Las sugerencias que se ven a la vez debajo del campo; el resto, con "↓ N más" (`scrollHint`). */
const MAX_SUGGESTIONS = 8;

export interface PathInputConfig {
  /** Las extensiones de archivo que se sugieren, con el punto (`.json`). Las carpetas se sugieren siempre. */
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
}

/**
 * Lo que hay en la carpeta de lo escrito y empieza igual (sin distinguir mayúsculas): las carpetas primero y después
 * los archivos con una de `extensions`, sin los ocultos. Una carpeta que no existe o no se puede leer no sugiere nada.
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
      return [{ folder: true, name: entry.name }];
    }

    return extensions.some((extension) => lower.endsWith(extension.toLowerCase())) && isFile(folder, entry)
      ? [{ folder: false, name: entry.name }]
      : [];
  });

  return suggestions.sort(
    (left, right) => Number(right.folder) - Number(left.folder) || left.name.localeCompare(right.name, 'es'),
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

/** Una sugerencia: las carpetas con la barra al final, en negrita, como en una terminal. */
function suggestionRow({ folder, name }: Suggestion): string {
  return folder ? bold(`${name}${sep}`) : name;
}

function suggestionRows(suggestions: readonly Suggestion[]): string[] {
  const shown = suggestions.slice(0, MAX_SUGGESTIONS).map((suggestion) => `  ${suggestionRow(suggestion)}`);
  const hidden = suggestions.length - MAX_SUGGESTIONS;

  return hidden > 0 ? [...shown, scrollHint('below', hidden)] : shown;
}

/** Las teclas, en una linea `muted` debajo, como el "[esc] para volver" de las preguntas de texto. */
function keysLine(escapeLabel: string | undefined): string {
  const keys = ['[tab] para completar', ...(escapeLabel ? [`[esc] para ${escapeLabel}`] : [])];

  return colorize(keys.join(` ${uiSymbol('separator')} `), 'muted');
}

/**
 * El campo de una ruta: se escribe, se pega o se arrastra el archivo a la terminal (con comillas o espacios
 * escapados, `normalizeDroppedPath`). Lo relativo es desde la carpeta personal, donde arranca: debajo sugiere las
 * carpetas y los archivos con una de `extensions` de la carpeta de lo escrito, sin los ocultos, y Tab completa.
 * Devuelve la ruta absoluta. Como `textInput`, la validación es sincrona y su error se ve debajo del campo.
 */
export const pathInput = createPrompt((config: PathInputConfig, done: (value: string) => void) => {
  const theme = makeTheme(config.theme);
  const [status, setStatus] = useState<'done' | 'idle'>('idle');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const prefix = usePrefix({ status, theme });
  const suggestions = status === 'idle' ? listSuggestions(value, config.extensions) : [];

  useKeypress((key, rl) => {
    if (status !== 'idle') {
      return;
    }

    if (isEnterKey(key)) {
      if (!value.trim()) {
        setError(EMPTY_PATH);

        return;
      }

      const path = resolveTypedPath(value);
      const valid = config.validate?.(path) ?? true;

      if (valid === true) {
        setError(undefined);
        setStatus('done');
        done(path);
      } else {
        // Readline ya vacio la linea con el Enter: lo escrito vuelve para corregirlo.
        rl.write(value);
        setError(valid || EMPTY_PATH);
      }
    } else if (isTabKey(key)) {
      // Readline escribio el tab: se saca y queda lo completado.
      const completed = completeTyped(value, suggestions);

      rl.clearLine(0);
      rl.write(completed);
      setValue(completed);
      setError(undefined);
    } else {
      setValue(rl.line);
      setError(undefined);
    }
  });

  const message = theme.style.message(config.message, status);

  if (status === 'done') {
    return [prefix, message, theme.style.answer(value.trim())].filter(Boolean).join(' ');
  }

  const below = [
    ...(error ? [theme.style.error(error)] : []),
    ...suggestionRows(suggestions),
    keysLine(config.escapeLabel),
  ];

  return [`${[prefix, message].filter(Boolean).join(' ')} ${value}`, below.join('\n')];
});
