import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bold, colorize, uiSymbol } from '../../../ui';
import { type BatchReviewConfig, batchReviewPrompt, NOTHING_MARKED } from '../batch-review-prompt';

import { VirtualTerminal } from './virtual-terminal';

const ENTER = '\r';
const SPACE = ' ';
const LEFT = '\u001B[D';
const RIGHT = '\u001B[C';
const UP = '\u001B[A';
const DOWN = '\u001B[B';
const ESCAPE = '\u001B';
const CTRL_C = '\u0003';
const PAGE_DOWN = '\u001B[6~';
const PAGE_UP = '\u001B[5~';
const HOME = '\u001B[H';
const END = '\u001B[F';
const DIM = '\u001B[2m';
const CYAN = '\u001B\\[36m';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/** Un recuadro por comprobante, como el de la vista previa: el titulo dice su lugar en el archivo. */
function items(count: number, lines = 3): BatchReviewConfig['items'] {
  return Array.from({ length: count }, (_, position) => {
    const panel = [
      `FACTURA C · ${position + 1} DE ${count}`,
      ...Array.from({ length: lines - 1 }, (_line, row) => `fila ${row + 1} del #${position + 1}`),
    ].join('\n');

    // Sacado, el pie dice que no se emite: el de verdad, "NO SE EMITIRÁ" (`reviewBatch`).
    return { index: position + 1, panel, skippedPanel: `${panel}\nNO SE EMITIRÁ` };
  });
}

const originalColumns = process.stdout.columns;

afterEach(() => {
  vi.unstubAllEnvs();
  process.stdout.columns = originalColumns;
});

/** Con color, como en una terminal; el hook de pre-commit corre con NO_COLOR, que gana sobre FORCE_COLOR. */
function withColor(): void {
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '1');
  vi.stubEnv('ARCLI_ASCII', '');
}

function withoutColor(): void {
  vi.stubEnv('NO_COLOR', '1');
  vi.stubEnv('ARCLI_ASCII', '');
}

/**
 * Corre la vista de verdad: las teclas entran por `input` y lo dibujado va a una terminal virtual. Devuelve lo que
 * se veia despues de cada tecla (el primero, al abrir), lo escrito crudo y la respuesta.
 */
async function run(
  keys: readonly string[],
  options: { readonly columns?: number; readonly config?: Partial<BatchReviewConfig>; readonly rows?: number } = {},
) {
  const columns = options.columns ?? 80;
  const rows = options.rows ?? 24;

  // El ancho de la tira y de la ayuda sale de stdout, como el de los recuadros.
  process.stdout.columns = columns;

  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns, rows });
  const terminal = new VirtualTerminal(columns, rows);
  const frames: string[][] = [];
  /** Lo mismo, con las lineas en blanco. */
  const screens: string[][] = [];
  let raw = '';

  output.on('data', (chunk: Buffer) => {
    raw += chunk.toString();
    terminal.write(chunk.toString());
  });

  const answer = batchReviewPrompt({ items: items(3), rows, ...options.config }, { input, output });
  const settled = answer.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );

  await tick();
  frames.push(terminal.screen().filter(Boolean));
  screens.push(terminal.screen());

  for (const key of keys) {
    input.write(key);
    // Esc solo: readline espera un rato por si es el comienzo de una secuencia.
    await tick(key === ESCAPE ? 600 : 5);
    frames.push(terminal.screen().filter(Boolean));
    screens.push(terminal.screen());
  }

  return { frames, raw, result: await settled, screens, terminal };
}

/** `text` centrado en `width`, como el paginador: espacios a la izquierda. */
const centered = (text: string, width = 80) => `${' '.repeat(Math.floor((width - text.length) / 2))}${text}`;

/**
 * Las lineas del paginador, arriba del recuadro y sin el centrado: la posicion (una o mas lineas) y la tira de marcas.
 */
function pagerLines(frame: readonly string[] | undefined): string[] {
  const lines = frame ?? [];
  const start = lines.findIndex((line) => /^\s*\d+ de \d+/.test(line));

  if (start < 0) {
    return [];
  }

  const end = lines.findIndex((line, index) => index > start && /^\s*[●○◉◎✓✕!◌←<*vxo[-]/.test(line));

  return lines.slice(start, end + 1).map((line) => line.trim());
}

/** El paginador en una linea, para comparar de un vistazo: las marcas y despues la posicion. */
const stripOf = (frame: readonly string[] | undefined) => {
  const lines = pagerLines(frame);

  return lines.length === 0 ? undefined : `${lines.at(-1)}  ${lines.slice(0, -1).join(' ')}`;
};

describe('la vista del lote', () => {
  it('muestra un comprobante por vez: arriba el paginador centrado, debajo su recuadro y las teclas', async () => {
    withoutColor();

    const { frames } = await run([ENTER]);

    expect(frames[0]).toEqual([
      centered('1 de 3 · 3 se emiten'),
      centered('◉ ● ●'),
      'FACTURA C · 1 DE 3',
      'fila 1 del #1',
      'fila 2 del #1',
      '←→ otro comprobante · espacio no emitir · ⏎ seguir · esc salir',
    ]);
    expect(frames[0]?.[0]).toBe(`${' '.repeat(30)}1 de 3 · 3 se emiten`);
  });

  it('el paginador tiene el mismo aire arriba y abajo: dos líneas en blanco hasta el recuadro', async () => {
    withoutColor();

    const { screens } = await run([ENTER]);
    const screen = screens[0] ?? [];
    const marks = screen.findIndex((line) => line.trim() === '◉ ● ●');

    expect(screen.slice(marks - 2, marks + 4).map((line) => line.trim())).toEqual([
      '',
      '1 de 3 · 3 se emiten',
      '◉ ● ●',
      '',
      '',
      'FACTURA C · 1 DE 3',
    ]);
  });

  it('en una terminal ancha, el paginador va centrado sobre el recuadro, en el ancho de las cajas de ARCLI', async () => {
    withoutColor();

    const { frames } = await run([ENTER], { columns: 160 });

    expect(frames[0]?.slice(0, 2)).toEqual([centered('1 de 3 · 3 se emiten', 92), centered('◉ ● ●', 92)]);
  });

  it('el paginador queda en el mismo lugar aunque el recuadro cambie de alto', async () => {
    withoutColor();

    const config = {
      items: [
        { index: 1, panel: 'FACTURA C · 1 DE 2\nuna fila' },
        { index: 2, panel: ['FACTURA C · 2 DE 2', ...Array.from({ length: 8 }, (_, row) => `fila ${row}`)].join('\n') },
      ],
    };
    const { frames } = await run([RIGHT, LEFT, ENTER], { config });

    expect(frames.slice(0, 3).map((frame) => frame.slice(0, 2).map((line) => line.trim()))).toEqual([
      ['1 de 2 · 2 se emiten', '◉ ●'],
      ['2 de 2 · 2 se emiten', '● ◉'],
      ['1 de 2 · 2 se emiten', '◉ ●'],
    ]);
  });

  it('←→ cambian el comprobante y no pasan del primero ni del último', async () => {
    withoutColor();

    const { frames, result } = await run([LEFT, RIGHT, RIGHT, RIGHT, LEFT, ENTER]);

    expect(frames.map(stripOf)).toEqual([
      '◉ ● ●  1 de 3 · 3 se emiten',
      // ← en el primero no hace nada.
      '◉ ● ●  1 de 3 · 3 se emiten',
      '● ◉ ●  2 de 3 · 3 se emiten',
      '● ● ◉  3 de 3 · 3 se emiten',
      // → en el último tampoco.
      '● ● ◉  3 de 3 · 3 se emiten',
      '● ◉ ●  2 de 3 · 3 se emiten',
      // Enter: queda la línea final, sin la tira.
      undefined,
    ]);
    expect(frames[3]).toContain('FACTURA C · 3 DE 3');
    expect(result).toEqual({ value: [1, 2, 3] });
  });

  it('espacio saca el actual y lo vuelve a sumar; la tira y la cantidad cambian', async () => {
    withoutColor();

    const { frames, result } = await run([RIGHT, SPACE, RIGHT, SPACE, SPACE, ENTER]);

    expect(frames.map(stripOf).slice(0, 6)).toEqual([
      '◉ ● ●  1 de 3 · 3 se emiten',
      '● ◉ ●  2 de 3 · 3 se emiten',
      '● ◎ ●  2 de 3 · 2 se emiten',
      '● ○ ◉  3 de 3 · 2 se emiten',
      '● ○ ◎  3 de 3 · 1 se emite',
      '● ○ ◉  3 de 3 · 2 se emiten',
    ]);
    // Con el actual sacado, la tecla dice que lo vuelve a sumar.
    expect(frames[2]?.at(-1)).toContain('espacio emitir');
    // Enter sigue con los marcados: su lugar en el archivo.
    expect(result).toEqual({ value: [1, 3] });
    expect(frames.at(-1)).toEqual(['✔ Lote: se emiten 2 de 3: #1 y #3']);
  });

  it('con color, el sacado se ve atenuado', async () => {
    withColor();

    const { raw } = await run([SPACE, ENTER]);

    expect(raw).toContain(`${DIM}FACTURA C · 1 DE 3`);
  });

  it('con color, la marca del actual va en color, para encontrarla en una tira larga', async () => {
    withColor();

    const { raw } = await run([SPACE, ENTER]);

    expect(raw).toMatch(new RegExp(`${CYAN}[^ ]*◉`));
    expect(raw).toMatch(new RegExp(`${CYAN}[^ ]*◎`));
  });

  it.each([
    ['NO_COLOR', { ARCLI_ASCII: '', NO_COLOR: '1' }, '◎ ● ●  1 de 3 · 2 se emiten'],
    ['ARCLI_ASCII', { ARCLI_ASCII: '1', NO_COLOR: '1' }, '[-] * *  1 de 3 - 2 se emiten'],
  ])('sin color (%s), el sacado lo dice con texto', async (_name, env, strip) => {
    for (const [key, value] of Object.entries(env)) {
      vi.stubEnv(key, value);
    }

    const { frames, raw } = await run([SPACE, SPACE, ENTER]);

    expect(stripOf(frames[1])).toBe(strip);
    // El recuadro del sacado lo dice; con espacio otra vez, vuelve el de siempre.
    expect(frames[1]).toContain('NO SE EMITIRÁ');
    expect(frames[2]).not.toContain('NO SE EMITIRÁ');
    expect(raw).not.toContain(DIM);
  });

  it('con ARCLI_ASCII, la tira y las teclas van en ASCII', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    vi.stubEnv('NO_COLOR', '1');

    const { frames } = await run([RIGHT, SPACE, ENTER]);

    expect(stripOf(frames[1])).toBe('* [*] *  2 de 3 - 3 se emiten');
    expect(stripOf(frames[2])).toBe('* [-] *  2 de 3 - 2 se emiten');
    expect(frames[1]?.at(-1)).toBe('<> otro comprobante - espacio no emitir - enter seguir - esc salir');
  });
});

describe('salir de la vista', () => {
  it('Enter sin ninguno marcado no sigue: dice que falta marcar y queda en la vista', async () => {
    withoutColor();

    const { frames, result } = await run([SPACE, RIGHT, SPACE, RIGHT, SPACE, ENTER, SPACE, ENTER]);

    expect(stripOf(frames[5])).toBe('○ ○ ◎  3 de 3 · ninguno se emite');
    expect(frames[6]).toContain(`> ${NOTHING_MARKED}`);
    expect(stripOf(frames[6])).toBe('○ ○ ◎  3 de 3 · ninguno se emite');
    // La próxima tecla borra el aviso.
    expect(frames[7]).not.toContain(`> ${NOTHING_MARKED}`);
    expect(result).toEqual({ value: [3] });
  });

  it('Esc sale sin ninguno: false, y no deja la vista en pantalla', async () => {
    withoutColor();

    const { result, terminal } = await run([RIGHT, ESCAPE]);

    expect(result).toEqual({ value: false });
    expect(terminal.screen().join('\n')).not.toContain('FACTURA C');
  });

  it('Ctrl+C la corta con ExitPromptError, como cualquier pregunta', async () => {
    withoutColor();

    const { result } = await run([CTRL_C]);

    expect(result).toEqual({ error: expect.objectContaining({ name: 'ExitPromptError' }) });
  });
});

describe('terminales chicas', () => {
  it('a 40 columnas, nada pasa del ancho: la posición baja a su línea y las teclas se parten', async () => {
    withoutColor();

    const { frames, terminal } = await run([SPACE, ENTER], {
      columns: 40,
      config: { items: items(7) },
    });

    expect(frames[0]?.slice(0, 3)).toEqual([
      centered('1 de 7 · 7 se emiten', 40),
      centered('◉ ● ● ● ● ● ●', 40),
      'FACTURA C · 1 DE 7',
    ]);
    expect(frames[1]?.slice(0, 2)).toEqual([centered('1 de 7 · 6 se emiten', 40), centered('◎ ● ● ● ● ● ●', 40)]);
    expect(terminal.history().every((line) => line.length <= 40)).toBe(true);
  });

  it.each([
    ['NO_COLOR', '', '← 9 ● ● ● ● ● ● ● ◉ ● ● ● ● ● ● ● 6 →'],
    ['ARCLI_ASCII', '1', '< 9 * * * * * * * [*] * * * * * * 7 >'],
  ])(
    'a 40 columnas (%s), lo que no entra a los costados dice cuántos quedan, con su flecha, sin pasar del ancho',
    async (_name, ascii, strip) => {
      vi.stubEnv('NO_COLOR', '1');
      vi.stubEnv('ARCLI_ASCII', ascii);

      const { frames, terminal } = await run([...Array.from({ length: 16 }, () => RIGHT), ENTER], {
        columns: 40,
        config: { items: items(30) },
      });

      expect(pagerLines(frames[16]).at(-1)).toBe(strip);
      expect(terminal.history().every((line) => line.length <= 40)).toBe(true);
    },
  );

  it('con muchos comprobantes, la tira muestra los de alrededor del actual', async () => {
    withoutColor();

    const { frames } = await run([...Array.from({ length: 16 }, () => RIGHT), ENTER], {
      columns: 40,
      config: { items: items(30) },
    });

    expect(frames[5]?.slice(0, 2)).toEqual([
      centered('6 de 30 · 30 se emiten', 40),
      centered('● ● ● ● ● ◉ ● ● ● ● ● ● ● ● ● 15 →', 40),
    ]);
    // Más adelante, quedan marcas de los dos lados y el actual en el medio.
    expect(pagerLines(frames[16])).toEqual(['17 de 30 · 30 se emiten', '← 9 ● ● ● ● ● ● ● ◉ ● ● ● ● ● ● ● 6 →']);
  });

  it('la línea final junta los seguidos en rangos, como "Sin procesar"', async () => {
    withoutColor();

    const keys = [...Array.from({ length: 49 }, () => RIGHT), SPACE, ENTER];
    const { frames } = await run(keys, { config: { items: items(100) } });

    expect(frames.at(-1)).toEqual(['✔ Lote: se emiten 99 de 100: #1 a #49 y #51 a #100']);
  });
});

/*
 * El resultado de un lote en la terminal, con la misma vista (`mode: 'result'`): un comprobante por vez, la tira marca
 * los que tuvieron problemas (rechazo, PDF que no se guardó, cliente que no se guardó) y no hay nada que sacar. Cada
 * item trae `problem`; su recuadro ya viene con sus avisos y problemas debajo.
 */
describe('el resultado del lote', () => {
  /** Recuadros del resultado; los de `withProblems` (lugar en el archivo) tuvieron problemas. */
  function resultConfig(withProblems: readonly number[], count = 3, lines = 3): Partial<BatchReviewConfig> {
    return {
      items: items(count, lines).map((item) => ({ ...item, problem: withProblems.includes(item.index) })),
      mode: 'result',
    } as Partial<BatchReviewConfig>;
  }

  /** El paginador del resultado: marcas de los que salieron bien, con problemas, el actual y la posición. */
  const resultStrip = stripOf;

  it('muestra un comprobante por vez: el paginador arriba marca los que tuvieron problemas y las teclas no ofrecen sacar', async () => {
    withoutColor();

    const { frames } = await run([ENTER], { config: resultConfig([2]) });

    expect(frames[0]).toEqual([
      centered('1 de 3'),
      centered('[✓] ✕ ✓'),
      'FACTURA C · 1 DE 3',
      'fila 1 del #1',
      'fila 2 del #1',
      '←→ otro comprobante · ⏎ salir',
    ]);
  });

  it('←→ recorren el resultado; la posición dice solo dónde se está (lo demás, el resumen y las marcas)', async () => {
    withoutColor();

    const { frames } = await run([RIGHT, RIGHT, LEFT, ENTER], { config: resultConfig([2, 3]) });

    expect(frames.slice(0, 4).map(resultStrip)).toEqual([
      '[✓] ✕ ✕  1 de 3',
      '✓ [✕] ✕  2 de 3',
      '✓ ✕ [✕]  3 de 3',
      '✓ [✕] ✕  2 de 3',
    ]);
    expect(frames[2]).toContain('FACTURA C · 3 DE 3');
  });

  it('espacio no saca nada: lo emitido ya está emitido', async () => {
    withoutColor();

    const { frames } = await run([SPACE, RIGHT, SPACE, ENTER], { config: resultConfig([2]) });

    expect(frames.slice(0, 4).map(resultStrip)).toEqual([
      '[✓] ✕ ✓  1 de 3',
      '[✓] ✕ ✓  1 de 3',
      '✓ [✕] ✓  2 de 3',
      '✓ [✕] ✓  2 de 3',
    ]);
    expect(frames.slice(0, 4).join('\n')).not.toMatch(/se emite|no emitir/);
  });

  it('con color, la marca de los que tuvieron problemas es un punto rojo', async () => {
    withColor();

    const { frames, raw } = await run([ENTER], { config: resultConfig([2]) });

    expect(raw).toContain(colorize(uiSymbol('batchKept'), 'danger'));
    expect(resultStrip(frames[0])).toBe('◉ ● ●  1 de 3');
  });

  /** Como `resultConfig`, y los de `withWarnings` tienen avisos. */
  function withWarnings(withProblems: readonly number[], warnings: readonly number[]): Partial<BatchReviewConfig> {
    const config = resultConfig(withProblems, 4);

    return {
      ...config,
      items: (config.items ?? []).map((item) => ({ ...item, warning: warnings.includes(item.index) })),
    } as Partial<BatchReviewConfig>;
  }

  // Revisión de la 2.8: con color, el paginador va con puntos del color de cómo salió; los íconos quedan en el resumen.
  it('con color, un punto por cada uno, del color de cómo salió: rojo con problemas, amarillo con avisos, verde bien', async () => {
    withColor();

    const { frames, raw } = await run([ENTER], { config: withWarnings([2], [3]) });
    const strip = [
      colorize(bold(uiSymbol('batchCurrent')), 'success'),
      colorize(uiSymbol('batchKept'), 'danger'),
      colorize(uiSymbol('batchKept'), 'warning'),
      colorize(uiSymbol('batchKept'), 'success'),
    ].join(' ');

    expect(raw).toContain(strip);
    expect(resultStrip(frames[0])).toBe('◉ ● ● ●  1 de 4');
  });

  it.each([
    [2, 'danger'],
    [3, 'warning'],
  ] as const)(
    'con color, el actual (#%i) es el punto lleno del color de su estado, en negrita',
    async (index, color) => {
      withColor();

      const { raw } = await run([...Array.from({ length: index - 1 }, () => RIGHT), ENTER], {
        config: withWarnings([2], [3]),
      });

      expect(raw).toContain(colorize(bold(uiSymbol('batchCurrent')), color));
    },
  );

  it('con color y ARCLI_ASCII, el paginador va con los íconos, que se distinguen solos', async () => {
    withColor();
    vi.stubEnv('ARCLI_ASCII', '1');

    const { frames } = await run([RIGHT, ENTER], { config: withWarnings([2], [3]) });

    expect(resultStrip(frames[1])).toBe('v [x] ! v  2 de 4');
  });

  it('sin color, la posición tampoco suma el estado del actual: lo dice su ícono', async () => {
    withoutColor();

    const { frames } = await run([RIGHT, RIGHT, ENTER], { config: withWarnings([2], [3]) });

    expect(resultStrip(frames[2])).toBe('✓ ✕ [!] ✓  3 de 4');
  });

  it('con ARCLI_ASCII, la tira y las teclas van en ASCII', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    vi.stubEnv('NO_COLOR', '1');

    const { frames } = await run([RIGHT, ENTER], { config: resultConfig([2]) });

    expect(resultStrip(frames[0])).toBe('[v] x v  1 de 3');
    expect(resultStrip(frames[1])).toBe('v [x] v  2 de 3');
    expect(frames[0]?.at(-1)).toBe('<> otro comprobante - enter salir');
  });

  /** Uno por estado, en orden: bien, con avisos, con problemas (también con avisos) y sin emitir, y otra vez bien. */
  const EVERY_OUTCOME: Partial<BatchReviewConfig> = {
    items: items(5).map((item) => ({
      ...item,
      pending: item.index === 4,
      problem: item.index === 3,
      warning: item.index === 2 || item.index === 3,
    })),
    mode: 'result',
  } as Partial<BatchReviewConfig>;

  it.each([
    ['NO_COLOR', '', ['[✓] ! ✕ ◌ ✓', '✓ [!] ✕ ◌ ✓', '✓ ! [✕] ◌ ✓', '✓ ! ✕ [◌] ✓']],
    ['ARCLI_ASCII', '1', ['[v] ! x o v', 'v [!] x o v', 'v ! [x] o v', 'v ! x [o] v']],
  ])(
    'sin color (%s), a 40 columnas, cada estado se distingue solo por su ícono, también el actual',
    async (_name, ascii, strips) => {
      vi.stubEnv('NO_COLOR', '1');
      vi.stubEnv('ARCLI_ASCII', ascii);

      const { frames, raw, terminal } = await run([RIGHT, RIGHT, RIGHT, ENTER], { columns: 40, config: EVERY_OUTCOME });

      expect(frames.slice(0, 4).map((frame) => pagerLines(frame).at(-1))).toEqual(strips);
      expect(['31', '32', '33', '36', '2'].filter((code) => raw.includes(`\u001B[${code}m`))).toEqual([]);
      expect(terminal.history().every((line) => line.length <= 40)).toBe(true);
    },
  );

  /** Lo que queda en pantalla al cerrar: ni los recuadros ni la línea de la vista previa (el resumen va arriba). */
  async function closeWith(key: string) {
    withoutColor();

    const { result, terminal } = await run([RIGHT, key], { config: resultConfig([2]) });
    const screen = terminal.screen().join('\n');

    expect(result).not.toHaveProperty('error');
    expect(screen).not.toContain('FACTURA C');
    expect(screen).not.toMatch(/se emite/);
  }

  it('Enter cierra el resultado sin dejar los recuadros en pantalla', () => closeWith(ENTER));

  it('Esc también lo cierra, sin dejar los recuadros', () => closeWith(ESCAPE));
});

/*
 * Una página más alta que la terminal se imprime entera y se recorre con la rueda o la barra de la terminal. La
 * terminal virtual guarda el historial: ahí cada dibujo tiene que quedar entero, y en lo visible nada del anterior.
 */
describe.each([24, 50])('una página más alta que una terminal de %i filas', (rows) => {
  /** Alta: el #1 y el #3; baja: el #2. */
  const MIXED: BatchReviewConfig['items'] = [1, 2, 3].map((index) => {
    const lines = index === 2 ? 3 : rows * 2;
    const panel = Array.from({ length: lines }, (_, row) => `#${index} fila ${row + 1}`).join('\n');

    return { index, panel, skippedPanel: `${panel}\n#${index} NO SE EMITIRÁ` };
  });

  /** Cuántas veces quedó cada recuadro en el historial (su primera fila) y si cada copia tiene todas sus filas. */
  const copies = (history: readonly string[], index: number) => {
    const first = history.filter((line) => line === `#${index} fila 1`).length;
    const rowsSeen = history.filter((line) => line.startsWith(`#${index} fila `)).length;

    return { first, whole: rowsSeen === first * (index === 2 ? 3 : rows * 2) };
  };

  const view = (keys: readonly string[], config: Partial<BatchReviewConfig> = {}) =>
    run(keys, { config: { items: MIXED, ...config }, rows });

  it('sale entera, con el paginador arriba y otra vez abajo, junto a las teclas', async () => {
    withoutColor();

    const { frames, terminal } = await view([CTRL_C]);
    const history = terminal.history();

    expect(copies(history, 1)).toEqual({ first: 1, whole: true });
    expect(history.filter((line) => line.trim() === '1 de 3 · 3 se emiten')).toHaveLength(2);
    // Lo que se ve es el final: dónde estás y las teclas, sin las de una ventana que ya no está.
    expect(frames[0]?.map((line) => line.trim()).slice(-3)).toEqual([
      '1 de 3 · 3 se emiten',
      '◉ ● ●',
      '←→ otro comprobante · espacio no emitir · ⏎ seguir · esc salir',
    ]);
    expect(frames[0]?.join('\n')).not.toMatch(/↑|↓|ver más/);
  });

  it('←→ no dejan en pantalla nada de la anterior, y en el historial cada una queda entera', async () => {
    withoutColor();

    const { frames, raw, terminal } = await view([RIGHT, RIGHT, LEFT, LEFT, CTRL_C]);

    // Alta a baja, baja a alta, y vuelta.
    for (const [frame, index] of [
      [1, 2],
      [2, 3],
      [3, 2],
      [4, 1],
    ] as const) {
      const visible = frames[frame]?.filter((line) => line.startsWith('#')) ?? [];

      expect(visible.length).toBeGreaterThan(0);
      expect(visible.every((line) => line.startsWith(`#${index} `))).toBe(true);
    }
    // La baja empieza arriba de la pantalla, como si se abriera sola.
    expect(frames[1]?.[0]?.trim()).toBe('2 de 3 · 3 se emiten');

    const history = terminal.history();

    expect(copies(history, 1)).toEqual({ first: 2, whole: true });
    expect(copies(history, 3)).toEqual({ first: 1, whole: true });
    // La baja entra en la pantalla: al pasar de ella se borra como siempre.
    expect(copies(history, 2)).toEqual({ first: 0, whole: true });
    // Nunca se borra el historial de la persona.
    expect(raw).not.toContain('\u001B[3J');
    expect(raw).not.toContain('\u001B[2J');
  });

  it('una tecla que no cambia nada no la vuelve a imprimir', async () => {
    withoutColor();

    const { raw, terminal } = await view([LEFT, UP, DOWN, PAGE_UP, PAGE_DOWN, HOME, END, 'x', CTRL_C]);

    expect(copies(terminal.history(), 1)).toEqual({ first: 1, whole: true });
    expect(raw.split('#1 fila 1\n').length).toBeLessThanOrEqual(2);
  });

  it('espacio saca el actual y lo vuelve a sumar; Enter sigue y deja la línea final', async () => {
    withoutColor();

    const { frames, result, terminal } = await view([SPACE, SPACE, SPACE, ENTER]);

    expect(frames[1]?.join('\n')).toContain('#1 NO SE EMITIRÁ');
    expect(frames[2]?.join('\n')).not.toContain('NO SE EMITIRÁ');
    expect(result).toEqual({ value: [2, 3] });
    expect(frames.at(-1)).toEqual(['✔ Lote: se emiten 2 de 3: #2 y #3']);
    expect(copies(terminal.history(), 1)).toEqual({ first: 4, whole: true });
  });

  it('el aviso de Enter sin ninguno marcado se ve, y no se vuelve a imprimir por repetirlo ni por una tecla sin efecto', async () => {
    withoutColor();

    const { frames, terminal } = await view([SPACE, RIGHT, SPACE, RIGHT, SPACE, ENTER, ENTER, UP, CTRL_C]);

    expect(frames[6]).toContain(`> ${NOTHING_MARKED}`);
    expect(frames[8]).toContain(`> ${NOTHING_MARKED}`);
    // #3: al llegar, al sacarlo y con el aviso.
    expect(copies(terminal.history(), 3)).toEqual({ first: 3, whole: true });
  });

  it('`e` la cierra para editar y no queda nada a medias', async () => {
    withoutColor();

    const { result, terminal } = await view(['e'], { editable: true });

    expect(result).toEqual({ value: { edit: 1, kept: [1, 2, 3] } });
    expect(terminal.screen().join('')).toBe('');
    expect(copies(terminal.history(), 1)).toEqual({ first: 1, whole: true });
  });

  it.each([
    ['Esc en la vista previa', ESCAPE, 'review'],
    ['Enter en el resultado', ENTER, 'result'],
    ['Esc en el resultado', ESCAPE, 'result'],
    ['q en las escenas', 'q', 'scenes'],
  ] as const)(
    '%s la cierra: la pantalla queda limpia y la página, entera en el historial',
    async (_name, key, mode) => {
      withoutColor();

      const { result, terminal } = await view([key], { mode });

      expect(result).toEqual({ value: false });
      expect(terminal.screen().join('')).toBe('');
      expect(copies(terminal.history(), 1)).toEqual({ first: 1, whole: true });
    },
  );

  it('Ctrl+C la corta y la página queda entera, sin borrar a medias', async () => {
    withoutColor();

    const { result, terminal } = await view([CTRL_C]);

    expect(result).toEqual({ error: expect.objectContaining({ name: 'ExitPromptError' }) });
    expect(copies(terminal.history(), 1)).toEqual({ first: 1, whole: true });
  });
});

/*
 * Los bordes de alto, en líneas de toda la pantalla: con sus líneas en blanco ocupa las del recuadro más 7 (paginador,
 * blancas y teclas) y sin ellas, más 3. Entra si ocupa menos que la terminal, que deja una para el cursor.
 */
describe('los bordes de alto de la página', () => {
  const ROWS = 24;

  /** Dos recuadros iguales de `lines` líneas; `width`, el ancho de su primera línea. */
  const pair = (lines: number, width = 0): BatchReviewConfig['items'] =>
    [1, 2].map((index) => ({
      index,
      panel: Array.from({ length: lines }, (_, row) =>
        `#${index} fila ${row + 1}`.padEnd(row === 0 ? width : 0, '.'),
      ).join('\n'),
    }));

  async function after(items: BatchReviewConfig['items']) {
    withoutColor();

    const { frames, terminal } = await run([RIGHT, LEFT, CTRL_C], { config: { items }, rows: ROWS });
    const history = terminal.history();

    return {
      blanks: history.join('\n').includes('\n\n\n#1 fila 1'),
      /** Cuántas veces quedó cada recuadro en el historial. */
      copies: [1, 2].map((index) => history.filter((line) => new RegExp(`^#${index} fila 1\\.*$`).test(line)).length),
      /** De qué recuadros hay filas en pantalla después de → y después de ←. */
      screens: [1, 2].map((key) => [
        ...new Set(frames[key]?.filter((line) => line.startsWith('#')).map((line) => line.slice(0, 2))),
      ]),
    };
  }

  const screens = [['#2'], ['#1']];

  it.each([
    ['con las blancas, una menos que la terminal', ROWS - 8, true],
    ['con las blancas, las de la terminal: entra solo sin ellas', ROWS - 7, false],
    ['con las blancas, una más: entra solo sin ellas', ROWS - 6, false],
    ['sin las blancas, una menos que la terminal', ROWS - 4, false],
  ])('%s: se redibuja en el lugar', async (_name, lines, blanks) => {
    expect(await after(pair(lines))).toEqual({ blanks, copies: [1, 0], screens });
  });

  it.each([
    ['sin las blancas, las de la terminal', ROWS - 3],
    ['sin las blancas, una más que la terminal', ROWS - 2],
  ])('%s: sale entera y cada una que se vio queda en el historial', async (_name, lines) => {
    expect(await after(pair(lines))).toEqual({ blanks: true, copies: [2, 1], screens });
  });

  it('una línea más ancha que la terminal cuenta las dos que ocupa', async () => {
    // Por líneas entraría (una menos que la terminal, sin las blancas); partida, no.
    expect(await after(pair(ROWS - 4, 100))).toEqual({ blanks: true, copies: [2, 1], screens });
  });

  it('si la terminal se achica al alto de lo dibujado, antes de redibujar lo manda al historial', async () => {
    withoutColor();

    const originalRows = process.stdout.rows;
    const input = new PassThrough();
    const terminal = new VirtualTerminal(80, ROWS);
    const output = Object.assign(new PassThrough(), { columns: 80, rows: ROWS });

    process.stdout.columns = 80;
    process.stdout.rows = 40;
    output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

    // Sin `rows`: el alto es el de stdout al momento de cada tecla. La página ocupa justo `ROWS` líneas.
    const answer = batchReviewPrompt({ items: pair(ROWS - 7) }, { input, output }).catch(() => undefined);

    await tick();
    process.stdout.rows = ROWS;
    input.write(RIGHT);
    await tick();
    input.write(CTRL_C);
    await answer;
    process.stdout.rows = originalRows;

    expect(terminal.history().filter((line) => line === '#1 fila 1')).toHaveLength(1);
  });
});
