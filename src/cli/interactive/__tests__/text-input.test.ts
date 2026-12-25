import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { colorize } from '../../../ui';
import { TAB_ANSWER } from '../text-hints';
import { INVALID_ANSWER, textInput, type TextInputConfig } from '../text-input';

import { VirtualTerminal } from './virtual-terminal';

const ENTER = '\r';
const BACKSPACE = '\u007F';
const TAB = '\t';
const CTRL_C = '\u0003';
const PLACEHOLDER = 'como 3-1234 o 00003-00001234';
const THEME = { style: { defaultAnswer: (text: string) => `enter: ${text}` } };

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * Corre la pregunta de verdad: las teclas entran por `input` y lo dibujado va a una terminal virtual. Devuelve la
 * respuesta, lo que se veia antes de cada tecla y lo escrito crudo, con los colores.
 */
async function run(keys: readonly string[], config: Partial<TextInputConfig> = {}, columns = 80) {
  const input = new PassThrough();
  // @inquirer/core parte las lineas al ancho de la salida.
  const output = Object.assign(new PassThrough(), { columns });
  const terminal = new VirtualTerminal(columns, 24);
  const frames: string[][] = [];
  let raw = '';

  output.on('data', (chunk: Buffer) => {
    raw += chunk.toString();
    terminal.write(chunk.toString());
  });

  const answer = textInput(
    {
      help: '[esc] para volver',
      message: 'Punto de venta y número:',
      placeholder: PLACEHOLDER,
      theme: THEME,
      ...config,
    },
    { input, output },
  );

  for (const key of keys) {
    await tick();
    frames.push(terminal.screen().filter(Boolean));
    input.write(key);
  }

  return { answer: await answer, frames, raw, terminal };
}

/** Abre la pregunta sin teclas, para cerrarla desde afuera (Esc, Ctrl+C). */
function open(context: { readonly clearPromptOnDone?: boolean; readonly signal?: AbortSignal } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const terminal = new VirtualTerminal(80, 24);

  output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

  const answer = textInput(
    { help: '[esc] para volver', message: 'CAE:', placeholder: '14 dígitos', theme: THEME },
    { input, output, ...context },
  );

  return { answer, input, terminal };
}

/** Con color, como en una terminal; el hook de pre-commit corre con NO_COLOR, que gana sobre FORCE_COLOR. */
function withColor(): void {
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '1');
  vi.stubEnv('ARCLI_ASCII', '');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('textInput', () => {
  it('con color, la ayuda se ve atenuada dentro del campo y desaparece al escribir; Esc va en una linea abajo', async () => {
    withColor();

    const { answer, frames, raw } = await run(['3', '-', '1', ENTER]);

    expect(frames[0]).toEqual([`? Punto de venta y número: ${PLACEHOLDER}`, '[esc] para volver']);
    expect(raw).toContain(colorize(PLACEHOLDER, 'muted'));
    expect(frames[1]).toEqual(['? Punto de venta y número: 3', '[esc] para volver']);
    expect(frames.slice(1).join('\n')).not.toContain('como');
    expect(answer).toBe('3-1');
  });

  it('borrar lo escrito vuelve a mostrar la ayuda', async () => {
    withColor();

    const { frames } = await run(['3', BACKSPACE, ENTER]);

    expect(frames[2]?.[0]).toBe(`? Punto de venta y número: ${PLACEHOLDER}`);
  });

  it.each([
    ['NO_COLOR', { NO_COLOR: '1' }],
    ['ARCLI_ASCII', { ARCLI_ASCII: '1', FORCE_COLOR: '1', NO_COLOR: '' }],
  ])('sin color (%s), la ayuda va entre paréntesis', async (_name, env) => {
    for (const [key, value] of Object.entries(env)) {
      vi.stubEnv(key, value);
    }

    const { frames, raw } = await run(['3', ENTER]);

    expect(frames[0]?.[0]).toBe(`? Punto de venta y número: (${PLACEHOLDER})`);
    // Ni atenuada: entre parentesis se distingue sola de lo escrito.
    expect(raw).not.toContain(`\u001B[2m${PLACEHOLDER}`);
  });

  it('con un valor por defecto no se ve la ayuda, y Enter acepta el valor por defecto', async () => {
    withColor();

    const { answer, frames } = await run([ENTER], { default: '4', message: 'Punto de venta:' });

    expect(frames[0]?.[0]).toBe('? Punto de venta: enter: 4');
    expect(answer).toBe('4');
  });

  it('Enter con el campo vacio no acepta la ayuda: devuelve vacio y lo valida', async () => {
    withColor();

    const validate = vi.fn((value: string) => (value ? true : 'Escribí el punto de venta y el número.'));
    const { answer, frames } = await run([ENTER, '3', ENTER], { validate });

    expect(validate).toHaveBeenNthCalledWith(1, '');
    // Rechazado el vacio, el error va debajo del campo, arriba de la ayuda de Esc, y la ayuda sigue en el campo.
    expect(frames[1]).toEqual([
      `? Punto de venta y número: ${PLACEHOLDER}`,
      '> Escribí el punto de venta y el número.',
      '[esc] para volver',
    ]);
    expect(answer).toBe('3');

    // Sin validacion, el vacio es la respuesta: nunca la ayuda.
    expect((await run([ENTER])).answer).toBe('');
  });

  it('una respuesta anterior arranca escrita y editable, sin la ayuda', async () => {
    withColor();

    const { answer, frames } = await run([BACKSPACE, '5', ENTER], { initial: '3-1234' });

    expect(frames[0]?.[0]).toBe('? Punto de venta y número: 3-1234');
    expect(answer).toBe('3-1235');
  });

  it('borrar entera la respuesta anterior y dar Enter deja el campo vacio, no la devuelve', async () => {
    withColor();

    const { answer, frames } = await run([BACKSPACE, BACKSPACE, BACKSPACE, ENTER], {
      initial: 'abc',
    });

    // Borrada, vuelve la ayuda del campo vacio y no un "enter: abc".
    expect(frames[3]?.[0]).toBe(`? Punto de venta y número: ${PLACEHOLDER}`);
    expect(answer).toBe('');
  });

  it('en una pregunta obligatoria, borrar entera la respuesta anterior y dar Enter muestra el error de vacio', async () => {
    withColor();

    const validate = vi.fn((value: string) => (value ? true : 'Escribí el punto de venta y el número.'));
    const { answer, frames } = await run([BACKSPACE, BACKSPACE, ENTER, '7', ENTER], {
      initial: '3-',
      validate,
    });

    expect(validate).toHaveBeenNthCalledWith(1, '');
    expect(frames[3]).toEqual([
      `? Punto de venta y número: ${PLACEHOLDER}`,
      '> Escribí el punto de venta y el número.',
      '[esc] para volver',
    ]);
    expect(answer).toBe('7');
  });

  it('con una respuesta anterior y un valor por defecto, borrar la respuesta deja ver el valor por defecto', async () => {
    withColor();

    const { answer, frames } = await run([BACKSPACE, ENTER], {
      default: '4',
      initial: '7',
      message: 'Punto de venta:',
    });

    expect(frames[0]?.[0]).toBe('? Punto de venta: 7');
    expect(frames[1]?.[0]).toBe('? Punto de venta: enter: 4');
    expect(answer).toBe('4');

    // Otro Backspace descarta el valor por defecto, como la primera vez.
    expect((await run([BACKSPACE, BACKSPACE, ENTER], { default: '4', initial: '7' })).answer).toBe('');
  });

  it('sin ayuda de Esc (askText), la pregunta es una sola linea y la respuesta anterior se borra igual', async () => {
    withColor();

    const { answer, frames } = await run([BACKSPACE, BACKSPACE, ENTER], {
      help: undefined,
      initial: 'ab',
      message: 'Descripción del comprobante:',
      placeholder: undefined,
    });

    expect(frames[0]).toEqual(['? Descripción del comprobante: ab']);
    expect(frames[2]).toEqual(['? Descripción del comprobante:']);
    expect(answer).toBe('');
  });

  it('Tab escribe el valor por defecto; Backspace lo descarta y vuelve la ayuda', async () => {
    withColor();

    expect((await run([TAB, '0', ENTER], { default: '4' })).answer).toBe('40');

    const { answer, frames } = await run([BACKSPACE, ENTER], { default: '4' });

    expect(frames[1]?.[0]).toBe(`? Punto de venta y número: ${PLACEHOLDER}`);
    expect(answer).toBe('');
  });

  it('al responder queda la pregunta con la respuesta, sin la ayuda ni la linea de Esc', async () => {
    withColor();

    const output = new PassThrough();
    const input = new PassThrough();
    const terminal = new VirtualTerminal(80, 24);

    output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

    const answer = textInput(
      { help: '[esc] para volver', message: 'CAE:', placeholder: '14 dígitos', theme: THEME },
      { input, output },
    );

    await tick();
    input.write('7');
    await tick();
    input.write(ENTER);
    await answer;

    expect(terminal.screen().filter(Boolean)).toEqual(['✔ CAE: 7']);
  });

  it('lo escrito vuelve despues de una validacion rechazada, para seguir escribiendo', async () => {
    withColor();

    const { answer, frames } = await run(['a', 'b', 'c', ENTER, 'd', ENTER], {
      validate: (value) => value === 'abcd' || 'mal',
    });

    expect(frames[4]).toEqual(['? Punto de venta y número: abc', '> mal', '[esc] para volver']);
    expect(answer).toBe('abcd');
  });

  it('un rechazo sin mensaje muestra uno generico, en vez de dejar Enter trabado en silencio', async () => {
    withColor();

    const { answer, frames } = await run(['x', ENTER, BACKSPACE, 'y', ENTER], {
      validate: (value) => (value === 'y' ? true : ''),
    });

    expect(frames[2]).toContain(`> ${INVALID_ANSWER}`);
    expect(answer).toBe('y');
  });

  it('Esc (el signal) con clearPromptOnDone borra la pregunta y la linea de Esc', async () => {
    withColor();

    const controller = new AbortController();
    const { answer, terminal } = open({ clearPromptOnDone: true, signal: controller.signal });

    await tick();
    expect(terminal.screen().filter(Boolean)).toEqual(['? CAE: 14 dígitos', '[esc] para volver']);
    controller.abort('esc');
    await expect(answer).rejects.toMatchObject({ name: 'AbortPromptError' });
    expect(terminal.screen().filter(Boolean)).toEqual([]);
  });

  it('Ctrl+C cierra la pregunta como en el resto del asistente', async () => {
    withColor();

    const { answer, input } = open();

    await tick();
    input.write(CTRL_C);
    await expect(answer).rejects.toMatchObject({ name: 'ExitPromptError' });
  });

  it('en 40 columnas, el placeholder partido en dos lineas se borra entero con la primera letra', async () => {
    withColor();

    const help = 'empieza con https://www.arca.gob.ar/fe/qr/';
    const { answer, frames, terminal } = await run(
      ['h', 't', ENTER],
      { message: 'URL del QR:', placeholder: help },
      40,
    );

    // Partido: no entra en 40 columnas.
    expect(frames[0]).toEqual(['? URL del QR: empieza con https://www.ar', 'ca.gob.ar/fe/qr/', '[esc] para volver']);
    expect(frames[1]).toEqual(['? URL del QR: h', '[esc] para volver']);
    expect(answer).toBe('ht');
    expect(terminal.screen().filter(Boolean)).toEqual(['✔ URL del QR: ht']);
  });

  it('en 40 columnas, el cursor queda despues de la primera letra y no del placeholder', async () => {
    withColor();

    const input = new PassThrough();
    const output = Object.assign(new PassThrough(), { columns: 40 });
    const terminal = new VirtualTerminal(40, 24);

    output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

    const answer = textInput(
      {
        help: '[esc] para volver',
        message: 'URL del QR:',
        placeholder: 'empieza con https://www.arca.gob.ar/fe/qr/',
        theme: THEME,
      },
      { input, output },
    );

    await tick();
    input.write('h');
    await tick();

    const row = terminal.screen().indexOf('? URL del QR: h');

    expect(terminal.cursor()).toEqual({ column: '? URL del QR: h'.length, row });
    input.write(ENTER);
    await answer;
  });

  it('acepta letras de mas de un byte y un pegado de varias letras', async () => {
    withColor();

    const { answer, frames } = await run(['ñ', 'á', ENTER]);

    expect(frames[2]?.[0]).toBe('? Punto de venta y número: ñá');
    expect(answer).toBe('ñá');

    const pasted = await run(['3-1234', ENTER]);

    expect(pasted.frames[1]?.[0]).toBe('? Punto de venta y número: 3-1234');
    expect(pasted.answer).toBe('3-1234');
  });
});

describe('textInput con un secreto', () => {
  const SECRET = { message: 'Contraseña:', placeholder: undefined, secret: true };

  it('muestra un * por letra y nunca lo escrito, ni al terminar', async () => {
    const { answer, frames, raw } = await run(['clave', BACKSPACE, 'X', ENTER], SECRET);

    expect(answer).toBe('clavX');
    expect(frames.map(([line]) => line)).toEqual([
      '? Contraseña:',
      '? Contraseña: *****',
      '? Contraseña: ****',
      '? Contraseña: *****',
    ]);
    expect(raw).not.toMatch(/clav|X/);
  });

  it('si no es válida, se vacía el campo: no se ve qué corregir', async () => {
    const validate = (value: string) => (value === 'buena' ? true : 'No es esa.');
    const { answer, frames, raw } = await run(['mala', ENTER, 'buena', ENTER], { ...SECRET, validate });

    expect(answer).toBe('buena');
    expect(frames[2]).toEqual(['? Contraseña:', '> No es esa.', '[esc] para volver']);
    expect(raw).not.toMatch(/mala|buena/);
  });
});

describe('textInput con Tab', () => {
  it('con `tab`, Tab cierra la pregunta sin responder y avisa cuál fue la salida', async () => {
    const { answer } = await run(['1', TAB], { tab: true });

    expect(answer).toBe(TAB_ANSWER);
  });

  it('sin `tab`, Tab no cierra la pregunta', async () => {
    const { answer } = await run(['5', TAB, ENTER]);

    expect(answer).not.toBe(TAB_ANSWER);
    expect(answer).toContain('5');
  });
});
