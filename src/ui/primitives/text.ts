import stringWidth from 'string-width';

import { UI_THEME, type UiColorToken } from '../theme/theme';

import { usesAsciiBorders } from './symbols';

const BOLD = '\u001B[1m';
// Cierres puntuales (no un reset total) para no cortar un color ambiental en
// el que este texto quede anidado, por ejemplo un titulo dentro del borde
// coloreado que dibuja boxen.
const BOLD_OFF = '\u001B[22m';
const COLOR_OFF = '\u001B[39m';
const DIM = '\u001B[2m';
const INVERSE_OFF = '\u001B[27m';

export type OutputTarget = 'stderr' | 'stdout';
export type UiTextColor = UiColorToken;

// A donde va lo que se esta armando. Un panel no conoce su destino y adentro hay muchas llamadas a `colorize`:
// mientras dura `renderForTarget`, todas miran esa salida en lugar de stdout.
let defaultTarget: OutputTarget = 'stdout';

/** Corre `render` decidiendo los colores y links segun `target`. `render` tiene que ser sincrono. */
export function renderForTarget<T>(target: OutputTarget, render: () => T): T {
  const previous = defaultTarget;

  defaultTarget = target;

  try {
    return render();
  } finally {
    defaultTarget = previous;
  }
}

/**
 * Colores solo en una terminal real. Con la salida redirigida (pipe, archivo, `| jq`) `isTTY` es
 * `undefined`: antes se trataba como terminal y el JSON salia con codigos ANSI que lo rompian.
 * Precedencia: `NO_COLOR` los apaga siempre; `FORCE_COLOR` decide despues (los fuerza aunque no haya terminal, o los
 * apaga con `0`/`false`); `TERM=dumb` (una terminal sin secuencias de escape) los apaga; si no, solo con TTY.
 */
export function shouldUseColor(target: OutputTarget = defaultTarget): boolean {
  if (process.env.NO_COLOR) {
    return false;
  }

  const forceColor = process.env.FORCE_COLOR;

  if (forceColor !== undefined && forceColor !== '') {
    return forceColor !== '0' && forceColor.toLowerCase() !== 'false';
  }

  if (process.env.TERM === 'dumb') {
    return false;
  }

  const stream = target === 'stderr' ? process.stderr : process.stdout;

  return stream.isTTY === true;
}

function resolveTextColor(color: UiTextColor): string {
  return UI_THEME.colors[color];
}

// Envuelve cada linea por separado (en vez de todo el bloque de una vez) para
// que, si el contenido tiene varias lineas, el estilo no quede "abierto" en
// el salto de linea. Un panel que dibuja un borde entre cada linea de
// contenido insertaria ese borde dentro de un estilo todavia sin cerrar.
function wrapLines(value: string, open: string, close: string): string {
  return value
    .split('\n')
    .map((line) => `${open}${line}${close}`)
    .join('\n');
}

export function colorize(value: string, color: UiTextColor, target: OutputTarget = defaultTarget): string {
  if (!shouldUseColor(target)) {
    return value;
  }

  const open = resolveTextColor(color);

  return wrapLines(value, open, closingCode(color, open));
}

// El atenuado (muted) no se apaga con COLOR_OFF: si se cerrara asi quedaria prendido y apagaria todo lo que se
// imprime despues. Se cierra igual que la negrita. El fondo de `mark` (video inverso) tiene su propio cierre.
function closingCode(color: UiTextColor, open: string): string {
  if (color === 'mark') {
    return INVERSE_OFF;
  }

  return open === DIM ? BOLD_OFF : COLOR_OFF;
}

/**
 * Una fila marcada, como la categoria propia del monotributo: con color, el fondo `mark` de punta a punta de
 * `width` columnas (cada linea rellena con espacios). Sin color no pinta ni rellena: la marca tiene que leerse por
 * otro lado, como la `❯` de la fila.
 */
export function markRow(value: string, width: number, target: OutputTarget = defaultTarget): string {
  if (!shouldUseColor(target)) {
    return value;
  }

  return value
    .split('\n')
    .map((line) => colorize(padEndVisible(line, width), 'mark', target))
    .join('\n');
}

export function bold(value: string, target: OutputTarget = defaultTarget): string {
  if (!shouldUseColor(target)) {
    return value;
  }

  return wrapLines(value, BOLD, BOLD_OFF);
}

export function badge(label: string, color: UiTextColor): string {
  return bold(colorize(`${UI_THEME.badgeBrackets[0]}${label}${UI_THEME.badgeBrackets[1]}`, color));
}

export function toneText(value: string, color: UiTextColor): string {
  // Atenuado y negrita se pisan: segun la terminal, el texto queda normal o no se ve atenuado.
  return color === 'muted' ? colorize(value, color) : bold(colorize(value, color));
}

// Colores (SGR) y links (OSC 8): ninguno ocupa columnas.
// eslint-disable-next-line no-control-regex
const ANSI_ANYWHERE = /\u001B\[[0-9;]*m|\u001B\]8;[^;]*;.*?(?:\u0007|\u001B\\)/;
const ANSI_ALL = new RegExp(ANSI_ANYWHERE.source, 'g');
const ANSI_SEQUENCE = new RegExp(`^(?:${ANSI_ANYWHERE.source})`);

export function stripAnsi(value: string): string {
  return value.replace(ANSI_ALL, '');
}

/**
 * Columnas que ocupa `value` en la terminal, sin contar los codigos ANSI. Un emoji o un caracter chino ocupan dos y
 * una `é` armada con su acento aparte (NFD, como la pega macOS) ocupa una: `length` cuenta unidades de UTF-16 y
 * desarmaba los paneles. Mide igual que boxen, que dibuja el borde con `string-width`.
 */
export function visibleWidth(value: string): number {
  return stringWidth(stripAnsi(value));
}

/** `value` con espacios a la derecha hasta ocupar `width` columnas visibles (`padEnd` cuenta unidades de UTF-16). */
export function padEndVisible(value: string, width: number): string {
  return `${value}${' '.repeat(Math.max(0, width - visibleWidth(value)))}`;
}

/** `value` con espacios a la izquierda hasta ocupar `width` columnas visibles: un importe alineado a la derecha. */
export function padStartVisible(value: string, width: number): string {
  return `${' '.repeat(Math.max(0, width - visibleWidth(value)))}${value}`;
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function flattenVisibleLines(lines: readonly string[]): string[] {
  return lines.flatMap((line) => line.split('\n'));
}

// Corta `line` en la columna visible `column`, sin partir secuencias ANSI ni grafemas (un emoji, una letra con su
// acento aparte): los codigos que caen antes de esa columna (por ejemplo el cierre de una etiqueta en negrita) quedan
// en la primera parte. Si el primer grafema no entra (un emoji de dos columnas con una libre) va igual: si no, el
// corte de palabras largas no avanzaria.
function splitAtVisibleColumn(line: string, column: number): [string, string] {
  let visible = 0;
  let index = 0;

  while (index < line.length && visible < column) {
    const rest = line.slice(index);
    const ansi = ANSI_SEQUENCE.exec(rest);

    if (ansi) {
      index += ansi[0].length;
      continue;
    }

    // El texto hasta el proximo codigo ANSI, de a un grafema.
    const nextAnsi = rest.search(ANSI_ANYWHERE);
    const plain = nextAnsi === -1 ? rest : rest.slice(0, nextAnsi);
    let full = false;

    for (const { segment } of graphemeSegmenter.segment(plain)) {
      const width = stringWidth(segment);

      if (visible > 0 && visible + width > column) {
        full = true;
        break;
      }

      visible += width;
      index += segment.length;
    }

    if (full) {
      break;
    }
  }

  // Los codigos ANSI pegados al corte tambien van con la primera parte.
  for (let ansi = ANSI_SEQUENCE.exec(line.slice(index)); ansi; ansi = ANSI_SEQUENCE.exec(line.slice(index))) {
    index += ansi[0].length;
  }

  return [line.slice(0, index), line.slice(index)];
}

// Donde se puede partir una palabra que no entra en ninguna linea (un nombre de archivo, una ruta): despues de un
// guion, un punto, una barra o un guion bajo, mejor que en cualquier letra.
const WORD_BREAK_AFTER = new Set(['-', '.', '/', '\\', '_']);
/** Lo mínimo que tiene que quedar para la línea siguiente al partir en un guion o un punto. */
const MIN_WORD_TAIL = 5;

/**
 * Parte una palabra mas larga que `room`: en el ultimo guion, punto o barra que entre, si deja por lo menos un tercio
 * de la linea; si no, en la columna. `comprobantes-2026-11-26-` y `120000.db`, no `comprobantes-2026-11-26-120000.d`
 * y `b`.
 */
function splitLongWord(word: string, room: number): [string, string] {
  const plain = stripAnsi(splitAtVisibleColumn(word, room)[0]);
  const total = visibleWidth(word);

  for (let index = plain.length - 1; index >= 0; index -= 1) {
    if (WORD_BREAK_AFTER.has(plain.charAt(index))) {
      const column = stringWidth(plain.slice(0, index + 1));

      if (column * 3 < room) {
        break;
      }

      // Que no quede sola la extensión (`.db`): mejor el guion de antes.
      if (total - column >= MIN_WORD_TAIL) {
        return splitAtVisibleColumn(word, column);
      }
    }
  }

  return splitAtVisibleColumn(word, room);
}

// Un codigo de color o estilo (SGR) y lo que cierra cada uno: los mismos cierres puntuales que `colorize` y `bold`.
// eslint-disable-next-line no-control-regex
const SGR_ALL = /\u001B\[([0-9;]*)m/g;
const SGR_CLOSE: Readonly<Record<string, string>> = {
  background: '49',
  dim: '22',
  foreground: '39',
  hidden: '28',
  intense: '22',
  inverse: '27',
  italic: '23',
  strike: '29',
  underline: '24',
};
const SGR_OPEN_KIND: Readonly<Record<number, string>> = {
  1: 'intense',
  2: 'dim',
  3: 'italic',
  4: 'underline',
  7: 'inverse',
  8: 'hidden',
  9: 'strike',
};

function sgrOpenKind(code: number): string | undefined {
  if ((code >= 30 && code <= 38) || (code >= 90 && code <= 97)) {
    return 'foreground';
  }

  if ((code >= 40 && code <= 48) || (code >= 100 && code <= 107)) {
    return 'background';
  }

  return SGR_OPEN_KIND[code];
}

/** Lo que queda prendido despues de `sequence` (`\u001B[33m`, `\u001B[39m`, `\u001B[0m`). */
function applySgr(active: Map<string, string>, sequence: string, params: string): void {
  const code = Number(params.split(';')[0] || '0');

  if (code === 0) {
    active.clear();

    return;
  }

  const kind = sgrOpenKind(code);

  if (kind !== undefined) {
    active.set(kind, sequence);

    return;
  }

  for (const [open, close] of Object.entries(SGR_CLOSE)) {
    if (close === String(code)) {
      active.delete(open);
    }
  }
}

// Un comando o una opcion entre backticks, en una sola linea: `arcli config revisar`.
const CODE_SPAN = /`([^`\n]+)`/g;
// Marcas de `literal`: caracteres de control que no ocupan columnas y que `sanitizeTerminalText` saca si alguno
// llega a la terminal sin pasar por `codeSpans`.
const LITERAL_OPEN = '\u0002';
const LITERAL_CLOSE = '\u0003';
// eslint-disable-next-line no-control-regex
const LITERAL_MARKS = /[\u0002\u0003]/g;

/**
 * Si los comandos entre backticks van pintados: con color, sin ARCLI_ASCII y solo en una terminal real. `FORCE_COLOR`
 * no alcanza: lo que va a un pipe o a un archivo sale como hoy, con los backticks.
 */
function showsCodeSpans(target: OutputTarget): boolean {
  const stream = target === 'stderr' ? process.stderr : process.stdout;

  return stream.isTTY === true && shouldUseColor(target) && !usesAsciiBorders();
}

/**
 * Un dato de la persona o de ARCA (un nombre, un domicilio, una observacion, lo buscado) para meter en un texto que
 * pasa por `codeSpans`: sus backticks quedan como estan y no se emparejan con los del texto. Solo marca si tiene
 * backticks y `codeSpans` puede pintar en stdout o en stderr (el texto todavia no sabe adonde va); si no, devuelve el
 * mismo texto, byte por byte. Las marcas no ocupan columnas y no llegan a la salida: las sacan `codeSpans`, los paneles
 * que muestran todo tal cual, `renderJson` y `sanitizeTerminalText`.
 */
export function literal(value: string): string {
  return value.includes('`') && (showsCodeSpans('stdout') || showsCodeSpans('stderr'))
    ? `${LITERAL_OPEN}${value}${LITERAL_CLOSE}`
    : value;
}

/** El texto sin las marcas de `literal`: para lo que se muestra tal cual, sin pasar por `codeSpans`. */
export function dropLiteralMarks(value: string): string {
  return value.includes(LITERAL_OPEN) ? value.replace(LITERAL_MARKS, '') : value;
}

/** Si `codeSpans` cambiaria algo de `value`: para elegir entre pintar y partir o partir y pintar (ver `paintAndWrap`). */
function hasCodeSpans(value: string, target: OutputTarget): boolean {
  return value.includes('`') && showsCodeSpans(target);
}

/** Lo que queda prendido despues de `text`, a partir de `active`. */
function trackSgr(active: Map<string, string>, text: string): void {
  for (const match of text.matchAll(SGR_ALL)) {
    applySgr(active, match[0], match[1] ?? '');
  }
}

/**
 * Un comando pintado con `code`. Antes, si alrededor esta atenuado, apaga el atenuado (si no, el comando tambien lo
 * estaria); despues deja todo como estaba antes del comando, aunque el comando traiga sus propios estilos: cierra lo
 * que abrio y vuelve a abrir lo que apago.
 */
function paintCodeSpan(code: string, active: ReadonlyMap<string, string>): string {
  const lead = active.has('dim') ? BOLD_OFF : '';
  const open = resolveTextColor('code');
  const after = new Map(active);

  trackSgr(after, `${lead}${open}${code}${COLOR_OFF}`);

  const close = [...after.keys()]
    .filter((kind) => !active.has(kind))
    .map((kind) => `\u001B[${SGR_CLOSE[kind] ?? '0'}m`);
  const reopen = [...active.entries()]
    .filter(([kind, sequence]) => after.get(kind) !== sequence)
    .map(([, sequence]) => sequence);

  return `${lead}${open}${code}${COLOR_OFF}${[...new Set(close)].join('')}${reopen.join('')}`;
}

/**
 * Los comandos y opciones entre backticks de un texto (`` `arcli datos copias` ``), con el color `code` y sin los
 * backticks, asi se distinguen del texto que los rodea. Va sobre el texto ya pintado (con `toneText` o `colorize`):
 * al cerrar el comando vuelve el color de alrededor, y si alrededor esta atenuado, el comando no. Va antes de partir
 * las lineas, para que el ancho se mida sin los backticks. Lo marcado con `literal` (datos de la persona o de ARCA)
 * queda tal cual, con sus backticks. Sin color, con ARCLI_ASCII o fuera de una terminal, el texto tal cual.
 */
export function codeSpans(value: string, target: OutputTarget = defaultTarget): string {
  if (!hasCodeSpans(value, target)) {
    return dropLiteralMarks(value);
  }

  const active = new Map<string, string>();
  let result = '';
  let rest = value;

  while (rest.length > 0) {
    const literalStart = rest.indexOf(LITERAL_OPEN);
    const own = literalStart === -1 ? rest : rest.slice(0, literalStart);
    let last = 0;

    // Lo del texto: los comandos se pintan, sin cruzar a un dato.
    for (const match of own.matchAll(CODE_SPAN)) {
      const before = own.slice(last, match.index);

      trackSgr(active, before);
      result += `${before}${paintCodeSpan(match[1] ?? '', active)}`;
      last = match.index + match[0].length;
    }

    const tail = own.slice(last);

    trackSgr(active, tail);
    result += dropLiteralMarks(tail);

    if (literalStart === -1) {
      break;
    }

    // El dato, tal cual: hasta su cierre o, si falta, hasta el final.
    const data = rest.slice(literalStart + 1);
    const literalEnd = data.indexOf(LITERAL_CLOSE);
    const literalText = literalEnd === -1 ? data : data.slice(0, literalEnd);

    trackSgr(active, literalText);
    result += dropLiteralMarks(literalText);
    rest = literalEnd === -1 ? '' : data.slice(literalEnd + 1);
  }

  return result;
}

/**
 * `value` pintado con `paint` y partido con `wrap`, con sus comandos (`codeSpans`). Si hay comandos que pintar, primero
 * pinta y despues parte, para medir el ancho sin los backticks; si no, parte y pinta cada linea, como siempre.
 */
export function paintAndWrap(
  value: string,
  paint: (text: string) => string,
  wrap: (text: string) => string[],
  target: OutputTarget = defaultTarget,
): string[] {
  if (!hasCodeSpans(value, target)) {
    return wrap(dropLiteralMarks(value)).map(paint);
  }

  return wrap(codeSpans(paint(value), target));
}

/**
 * Las partes de una linea partida, cada una con sus estilos cerrados al final y vueltos a abrir en la siguiente: un
 * panel dibuja el borde y el relleno entre ellas, y un color sin cerrar los pintaria.
 *
 * @internal Exportado para los tests.
 */
export function carryStyles(lines: readonly string[]): string[] {
  const active = new Map<string, string>();

  return lines.map((line, index) => {
    const reopen = [...active.values()].join('');

    for (const match of line.matchAll(SGR_ALL)) {
      applySgr(active, match[0], match[1] ?? '');
    }

    const close =
      index === lines.length - 1
        ? ''
        : [...new Set([...active.keys()].map((kind) => `\u001B[${SGR_CLOSE[kind] ?? '0'}m`))].join('');

    // Después de la sangría: el estilo es del texto, no de los espacios que lo alinean.
    const lead = /^ */.exec(line)?.[0] ?? '';

    return `${lead}${reopen}${line.slice(lead.length)}${close}`;
  });
}

/**
 * `value` recortado para que ocupe hasta `width` columnas visibles, terminado en `ellipsis` si no entraba. Sin partir
 * grafemas ni codigos ANSI, como el corte de los paneles.
 */
export function truncateVisible(value: string, width: number, ellipsis: string): string {
  if (visibleWidth(value) <= width) {
    return value;
  }

  const room = Math.max(0, width - visibleWidth(ellipsis));

  return `${room > 0 ? splitAtVisibleColumn(value, room)[0].trimEnd() : ''}${ellipsis}`;
}

export function wrapPlainText(value: string, width: number): string[] {
  if (width <= 0) {
    return [value];
  }

  return value.split('\n').flatMap((line) => {
    if (visibleWidth(line) <= width) {
      return [line];
    }

    const words = line.split(/\s+/);
    const wrapped: string[] = [];
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;

      if (visibleWidth(candidate) <= width) {
        currentLine = candidate;
        continue;
      }

      if (currentLine) {
        wrapped.push(currentLine);
      }

      if (visibleWidth(word) <= width) {
        currentLine = word;
        continue;
      }

      let remaining = word;

      while (visibleWidth(remaining) > width) {
        const [head, tail] = splitLongWord(remaining, width);

        wrapped.push(head);
        remaining = tail;
      }

      currentLine = remaining;
    }

    if (currentLine) {
      wrapped.push(currentLine);
    }

    return wrapped.length > 0 ? carryStyles(wrapped) : [''];
  });
}

/**
 * Como `wrapPlainText`, pero si la ultima linea queda casi vacia (una palabra suelta, o menos de un tercio del ancho:
 * `…por fuera de ARCLI no` / `está.`), con las lineas parejas: las mismas lineas, cada una lo mas angosta posible.
 * Para texto centrado: leyendas y avisos.
 */
export function wrapBalancedText(value: string, width: number): string[] {
  return value.split('\n').flatMap((line) => {
    let best = wrapPlainText(line, width);
    const last = best.at(-1) ?? '';

    if (best.length < 2 || (/\s/.test(last.trim()) && visibleWidth(last) * 3 >= width)) {
      return best;
    }

    // Mas angosto que la palabra mas larga, la partiria.
    const longestWord = Math.max(...line.split(/\s+/).map((word) => visibleWidth(word)));

    for (let narrower = width - 1; narrower >= longestWord; narrower -= 1) {
      const candidate = wrapPlainText(line, narrower);

      // Una linea mas: hasta aca.
      if (candidate.length !== best.length) {
        break;
      }

      best = candidate;
    }

    return best;
  });
}

// Reparte palabras en lineas de `width` columnas visibles. La primera linea arranca con `firstPrefix`
// y las siguientes con `continuationPrefix`; las palabras mas largas que el espacio se cortan.
function wrapWords(words: readonly string[], firstPrefix: string, continuationPrefix: string, width: number): string[] {
  const wrapped: string[] = [];
  let currentLine = firstPrefix;
  let currentHasWords = false;

  for (const word of words) {
    const candidate = currentHasWords ? `${currentLine} ${word}` : `${currentLine}${word}`;

    if (visibleWidth(candidate) <= width) {
      currentLine = candidate;
      currentHasWords = true;
      continue;
    }

    // La primera palabra que no entra se corta desde la primera linea: si no, se perderia `firstPrefix` (la
    // etiqueta de una fila "etiqueta  valor").
    let prefix = continuationPrefix;

    if (currentHasWords) {
      wrapped.push(currentLine);
    } else {
      prefix = currentLine;
    }

    let remaining = word;

    for (let room = Math.max(1, width - visibleWidth(prefix)); visibleWidth(remaining) > room;) {
      const [head, tail] = splitLongWord(remaining, room);

      wrapped.push(`${prefix}${head}`);
      remaining = tail;
      prefix = continuationPrefix;
      room = Math.max(1, width - visibleWidth(prefix));
    }

    currentLine = `${prefix}${remaining}`;
    currentHasWords = true;
  }

  if (currentHasWords) {
    wrapped.push(currentLine);
  }

  return wrapped;
}

// Saca los espacios del final sin perder los codigos ANSI que haya entre ellos (el cierre de una negrita).
function trimTrailingSpaces(value: string): string {
  // eslint-disable-next-line no-control-regex
  const codes = value.match(/(?:\u001B\[[0-9;]*m)+\s*$/)?.[0]?.replace(/\s/g, '') ?? '';

  // eslint-disable-next-line no-control-regex
  return `${value.replace(/(?:\s|\u001B\[[0-9;]*m)+$/, '')}${codes}`;
}

// Filas "etiqueta + 2 o mas espacios + valor", como las de las tablas de los paneles.
const LABEL_VALUE_LINE = /^(\s*\S(?:.*?\S)?\s{2,})(\S.*)$/;
// Espacio minimo para el valor; con menos, conviene partir la linea entera.
const MIN_VALUE_COLUMN_WIDTH = 12;
// Item de una lista ("• texto", "- texto", "1. texto"): al partirse, el texto sigue debajo del texto.
const LIST_ITEM_MARKER = /^(?:[•*-]|\d+\.)\s+/;
const NO_COLUMNS: ReadonlyMap<number, number> = new Map();
// Sangria de un valor apilado debajo de su etiqueta, contada desde la de la etiqueta. Si con ella una palabra se
// partiria y con la angosta entra (un nombre de copia de 33 caracteres en 40 columnas), la columna va con la angosta.
const STACKED_VALUE_INDENT = 2;
const NARROW_STACKED_VALUE_INDENT = 1;

/**
 * Si las filas etiqueta/valor con el valor en `column` se apilan en `width` (la etiqueta arriba y el valor debajo,
 * `wrapPanelLines`) cuando no entran: no queda lugar para el valor. Para que otra tabla del mismo panel se parta igual.
 */
export function stacksAtColumn(column: number, width: number): boolean {
  return width - column < MIN_VALUE_COLUMN_WIDTH;
}

/**
 * Si alguna palabra del valor no entra en su columna pero sí debajo de la etiqueta (un nombre de archivo): la fila se
 * apila para que baje entera en vez de partirse.
 */
function wordDropsBelow(values: readonly string[], column: number, indent: string, width: number): boolean {
  const valueIndentWidth = indent.length + NARROW_STACKED_VALUE_INDENT;

  return values.some((word) => visibleWidth(word) > width - column && visibleWidth(word) <= width - valueIndentWidth);
}

/** La sangria del valor apilado de una fila: la angosta si asi entra una palabra que con la de siempre se partiria. */
function stackedValueIndent(values: readonly string[], indent: string, width: number): number {
  const room = width - indent.length;
  const fitsOnlyNarrow = (word: string) =>
    visibleWidth(word) > room - STACKED_VALUE_INDENT && visibleWidth(word) <= room - NARROW_STACKED_VALUE_INDENT;

  return values.some(fitsOnlyNarrow) ? NARROW_STACKED_VALUE_INDENT : STACKED_VALUE_INDENT;
}

/**
 * La columna del valor de una fila etiqueta/valor que no entra en `width` y se apila (sin lugar para el valor o con una
 * palabra que baja), con la sangria que pide su valor; `null` si no se apila.
 */
function stackedColumnOf(line: string, width: number): { column: number; valueIndent: number } | null {
  const match = LABEL_VALUE_LINE.exec(stripAnsi(line));

  if (match === null || visibleWidth(line) <= width) {
    return null;
  }

  const column = visibleWidth(match[1] ?? '');
  const indent = match[1]?.match(/^\s*/)?.[0] ?? '';

  const values = (match[2] ?? '').split(/\s+/);

  return stacksAtColumn(column, width) || wordDropsBelow(values, column, indent, width)
    ? { column, valueIndent: stackedValueIndent(values, indent, width) }
    : null;
}

// La etiqueta de una fila apilada, por palabras. Si se parte, cada linea abre y cierra su estilo: un panel dibuja
// un borde entre ellas, que no puede quedar adentro de un estilo sin cerrar.
function wrapLabel(label: string, indent: string, width: number): string[] {
  const visible = stripAnsi(label).trim();

  if (indent.length + visibleWidth(visible) <= width) {
    return [label];
  }

  // eslint-disable-next-line no-control-regex
  const open = label.match(/^\s*((?:\u001B\[[0-9;]*m)*)/)?.[1] ?? '';
  // eslint-disable-next-line no-control-regex
  const close = label.match(/((?:\u001B\[[0-9;]*m)*)$/)?.[1] ?? '';

  return wrapWords(visible.split(/\s+/), '', '', width - indent.length).map(
    (line) => `${indent}${open}${line}${close}`,
  );
}

/**
 * Parte lineas que no entran en `width` respetando su sangria.
 * Si la linea es una fila etiqueta/valor, el valor sigue debajo de su propia columna en vez de
 * pegarse a la etiqueta, asi la tabla no se desarma en terminales angostas. Las columnas de `stackedColumns` van
 * con la etiqueta en una linea y el valor debajo, aunque la fila entre, y el valor con la sangria que dice el mapa
 * (ver `wrapPanelLines`).
 *
 * @internal Exportado para los tests.
 */
export function wrapIndentedPlainText(
  value: string,
  width: number,
  stackedColumns: ReadonlyMap<number, number> = NO_COLUMNS,
): string[] {
  if (width <= 0) {
    return [value];
  }

  return value.split('\n').flatMap((line) => {
    // La columna se busca sobre el texto visible: con ANSI (etiquetas en negrita) la regex cortaria mal.
    const columnMatch = LABEL_VALUE_LINE.exec(stripAnsi(line));
    const prefixWidth = visibleWidth(columnMatch?.[1] ?? '');
    const stacked = columnMatch !== null && stackedColumns.has(prefixWidth);

    if (visibleWidth(line) <= width && !stacked) {
      return [line];
    }

    if (columnMatch) {
      const [prefix, rest] = splitAtVisibleColumn(line, prefixWidth);
      const values = rest.split(/\s+/);
      const indent = columnMatch[1]?.match(/^\s*/)?.[0] ?? '';
      const extraIndent = stackedColumns.get(prefixWidth) ?? stackedValueIndent(values, indent, width);
      const valueIndent = `${indent}${' '.repeat(extraIndent)}`;

      if (!stacksAtColumn(prefixWidth, width) && !stacked && !wordDropsBelow(values, prefixWidth, indent, width)) {
        return wrapWords(values, prefix, ' '.repeat(prefixWidth), width);
      }

      // Sin lugar para la columna, o con una palabra que no entra en ella pero si debajo (un nombre de archivo):
      // etiqueta en una linea y el valor debajo, con sangria. Asi la palabra baja entera en vez de partirse.
      return [
        ...wrapLabel(trimTrailingSpaces(prefix), indent, width),
        ...wrapWords(values, valueIndent, valueIndent, width),
      ];
    }

    const indent = line.match(/^\s*/)?.[0] ?? '';
    const content = line.slice(indent.length).trimStart();

    if (!content) {
      return [line];
    }

    const marker = LIST_ITEM_MARKER.exec(content)?.[0] ?? '';
    const wrapped = wrapWords(
      content.slice(marker.length).split(/\s+/),
      `${indent}${marker}`,
      `${indent}${' '.repeat(marker.length)}`,
      width,
    );

    return wrapped.length > 0 ? wrapped : [line];
  });
}

/**
 * Las lineas de un panel. Si una fila no entra y se apila (su columna no deja lugar para el valor, o una palabra baja
 * debajo de la etiqueta), se apilan todas las de esa columna: mezcladas con filas en columnas, la tabla se lee mal. Si
 * una fila necesita la sangria angosta para que su palabra no se parta, la llevan todas las de su columna.
 */
export function wrapPanelLines(lines: readonly string[], width: number): string[] {
  const flattened = flattenVisibleLines(lines);
  const stackedColumns = new Map<number, number>();

  for (const line of flattened) {
    const stacked = stackedColumnOf(line, width);

    if (stacked !== null) {
      const current = stackedColumns.get(stacked.column) ?? stacked.valueIndent;

      stackedColumns.set(stacked.column, Math.min(current, stacked.valueIndent));
    }
  }

  return flattened.flatMap((line) => carryStyles(wrapIndentedPlainText(line, width, stackedColumns)));
}

export function maxVisibleWidth(lines: readonly string[]): number {
  return Math.max(...flattenVisibleLines(lines).map((line) => visibleWidth(line)), 0);
}

export function centerText(value: string, width: number): string {
  const valueWidth = visibleWidth(value);
  const leftPadding = Math.max(0, Math.floor((width - valueWidth) / 2));

  return `${' '.repeat(leftPadding)}${value}`;
}

export function centerLines(lines: readonly string[], width: number): string[] {
  return flattenVisibleLines(lines).map((line) => centerText(line, width));
}
