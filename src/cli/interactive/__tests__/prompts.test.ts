import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { completeDateInput } from '../../../modules/interactive/date-input';
import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { listSelect } from '../list-select';
import {
  askText,
  askTextStep,
  chooseOne,
  chooseStep,
  chooseStepWhileLoading,
  confirm,
  isPromptCancellation,
} from '../prompts';
import { SKIP_HINT } from '../text-hints';
import { textInput } from '../text-input';

vi.mock('../list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../text-input', () => ({ textInput: vi.fn() }));

const selectMock = vi.mocked(listSelect);
const textInputMock = vi.mocked(textInput);

describe('prompts', () => {
  // Las respuestas dejan su linea "✔ pregunta respuesta" en stdout: se captura para mirarla y no ensuciar la salida.
  let write: MockInstance<typeof process.stdout.write>;

  beforeEach(() => {
    write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    write.mockRestore();
    vi.clearAllMocks();
  });

  it('chooseOne pasa las opciones y devuelve la elegida', async () => {
    selectMock.mockResolvedValueOnce('b' as never);

    expect(
      await chooseOne(
        '¿Cual?',
        [
          { name: 'A', value: 'a' },
          { name: 'B', value: 'b' },
        ],
        'a',
      ),
    ).toBe('b');
    expect(selectMock.mock.calls[0]?.[0]).toMatchObject({ default: 'a', message: '¿Cual?' });
  });

  it('chooseStep agrega "Volver" fijo debajo de las opciones', async () => {
    selectMock.mockResolvedValueOnce(BACK as never);

    expect(await chooseStep('¿Cual?', [{ name: 'A', value: 'a' }])).toBe(BACK);
    expect(selectMock.mock.calls[0]?.[0]).toMatchObject({
      back: { label: '← Volver', value: BACK },
      choices: [{ name: 'A', value: 'a' }],
    });
    // La respuesta queda como "✔ ¿Cual? ← Volver".
    expect(stripAnsi(String(write.mock.calls[0]?.[0]))).toBe('✔ ¿Cual? ← Volver\n');
  });

  it('chooseOne con `back` deja la respuesta con el texto del boton', async () => {
    selectMock.mockResolvedValueOnce('volver' as never);

    expect(
      await chooseOne('¿Cual?', [{ name: 'A', value: 'a' }], undefined, {
        back: { label: '← Volver al menú', value: 'volver' },
        escapeValue: 'volver',
      }),
    ).toBe('volver');
    expect(stripAnsi(String(write.mock.calls[0]?.[0]))).toBe('✔ ¿Cual? ← Volver al menú\n');
  });

  it('chooseStepWhileLoading devuelve lo cargado y cierra la lista sin dejar rastro', async () => {
    selectMock.mockImplementationOnce(
      (_config, context) =>
        new Promise((_resolve, reject) => {
          context?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('abort'), { name: 'AbortPromptError' })),
          );
        }) as never,
    );

    const result = await chooseStepWhileLoading('¿Cual?', [{ name: 'A', value: 'a' }], 'a', 12, Promise.resolve([1]));

    expect(result).toEqual({ loaded: [1] });
    expect(selectMock.mock.calls[0]?.[1]).toMatchObject({ clearPromptOnDone: true });
  });

  it('chooseStepWhileLoading devuelve la opcion elegida antes de que termine la carga', async () => {
    selectMock.mockResolvedValueOnce('a' as never);

    const result = await chooseStepWhileLoading('¿Cual?', [{ name: 'A', value: 'a' }], 'a', 12, new Promise(() => {}));

    expect(result).toEqual({ answer: 'a' });
    expect(String(write.mock.calls[0]?.[0])).toContain('A');
  });

  it('askText recorta la respuesta', async () => {
    textInputMock.mockResolvedValueOnce('  hola  ' as never);

    expect(await askText('Texto:')).toBe('hola');
  });

  it('askText: lo escrito antes arranca escrito y editable (se puede borrar); sin eso, el valor por defecto', async () => {
    textInputMock.mockResolvedValue('' as never);

    expect(await askText('Descripción:', { previousAnswer: 'Soporte mensual' })).toBe('');
    await askText('Descripción:', { defaultValue: 'ACME', previousAnswer: '  ' });
    await askText('Descripción:', { defaultValue: 'ACME' });

    // La respuesta anterior no es el valor por defecto: borrarla entera no la devuelve.
    expect(textInputMock.mock.calls[0]?.[0]).toMatchObject({ default: undefined, initial: 'Soporte mensual' });
    expect(textInputMock.mock.calls[1]?.[0]).toMatchObject({ default: 'ACME', initial: undefined });
    expect(textInputMock.mock.calls[2]?.[0]).toMatchObject({ default: 'ACME', initial: undefined });
    textInputMock.mockReset();
  });

  it('askTextStep: "<" vuelve atras y lo demas pasa por la validacion', async () => {
    const validate = vi.fn((value: string) => (value === 'ok' ? true : 'mal'));

    textInputMock.mockResolvedValueOnce('<' as never);
    expect(await askTextStep('Monto:', { validate })).toBe(BACK);

    const options = textInputMock.mock.calls[0]?.[0] as {
      help: string;
      message: string;
      validate: (value: string) => string | true;
    };

    expect(options.message).toBe('Monto:');
    expect(options.help).toBe('[esc] para volver');
    expect(options.validate('<')).toBe(true);
    expect(options.validate('x')).toBe('mal');

    textInputMock.mockResolvedValueOnce('ok' as never);
    expect(await askTextStep('Monto:', { validate })).toBe('ok');
  });

  it('askTextStep: lo escrito antes arranca escrito y editable, con el valor por defecto aparte', async () => {
    textInputMock.mockResolvedValue('1' as never);

    await askTextStep('Monto:', { defaultValue: '4', previousAnswer: '1.500' });
    await askTextStep('Monto:', { defaultValue: '4', previousAnswer: '  ' });
    await askTextStep('Monto:');

    // Borrada la respuesta anterior, queda el valor por defecto como la primera vez.
    expect(textInputMock.mock.calls[0]?.[0]).toMatchObject({ default: '4', initial: '1.500' });
    expect(textInputMock.mock.calls[1]?.[0]).toMatchObject({ default: '4', initial: undefined });
    expect(textInputMock.mock.calls[2]?.[0]).toMatchObject({ default: undefined, initial: undefined });
    textInputMock.mockReset();
  });

  it('Esc vuelve al paso anterior en texto y en listas, sin dejar la pregunta en pantalla', async () => {
    const waitForAbort = (_config: unknown, context?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        context?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('abort'), { name: 'AbortPromptError' })),
        );
      }) as never;

    textInputMock.mockImplementationOnce(waitForAbort);
    selectMock.mockImplementationOnce(waitForAbort);

    const text = askTextStep('Monto:');

    process.stdin.emit('keypress', '', { name: 'escape' });
    expect(await text).toBe(BACK);

    const list = chooseStep('¿Cual?', [{ name: 'A', value: 'a' }]);

    process.stdin.emit('keypress', '', { name: 'escape' });
    expect(await list).toBe(BACK);
    expect(textInputMock.mock.calls[0]?.[1]).toMatchObject({ clearPromptOnDone: true });
    expect(write).not.toHaveBeenCalled();
  });

  it('al responder deja la linea "✔ pregunta respuesta" sin la ayuda de Esc', async () => {
    textInputMock.mockResolvedValueOnce('150' as never);
    await askTextStep('Monto:');

    const line = stripAnsi(String(write.mock.calls[0]?.[0]));

    expect(line).toBe('✔ Monto: 150\n');
  });

  it('la aclaracion "(Enter para omitirlo)" se ve al preguntar, y un Enter vacio deja la respuesta vacia (TUI-19)', async () => {
    textInputMock.mockResolvedValueOnce('' as never);
    textInputMock.mockResolvedValueOnce('' as never);
    await askTextStep('Alias del CBU:', { hint: SKIP_HINT });
    await askText('Domicilio del receptor:', { hint: SKIP_HINT });

    const message = (call: unknown[] | undefined) => stripAnsi((call?.[0] as { message: string }).message);

    expect(message(textInputMock.mock.calls[0])).toBe('Alias del CBU (Enter para omitirlo):');
    expect(message(textInputMock.mock.calls[1])).toBe('Domicilio del receptor (Enter para omitirlo):');
    expect(textInputMock.mock.calls[1]?.[1]).toMatchObject({ clearPromptOnDone: true });
    expect(write.mock.calls.map((call) => stripAnsi(String(call[0])))).toEqual([
      '✔ Alias del CBU: \n',
      '✔ Domicilio del receptor: \n',
    ]);
  });

  // La ayuda de lo que se puede escribir va como placeholder dentro del campo (`textInput`), no en la pregunta, y la
  // linea de respuesta puede mostrar lo resuelto (TUI-18).
  it('askTextStep: la ayuda va como placeholder y la linea muestra la respuesta resuelta', async () => {
    textInputMock.mockResolvedValueOnce('-1' as never);
    await askTextStep('Fecha:', { answered: () => '17/11/2026', inputHelp: 'hoy, ayer, mañana, +N o -N' });

    expect(textInputMock.mock.calls[0]?.[0]).toMatchObject({
      help: '[esc] para volver',
      message: 'Fecha:',
      placeholder: 'hoy, ayer, mañana, +N o -N',
    });
    expect(stripAnsi(String(write.mock.calls[0]?.[0]))).toBe('✔ Fecha: 17/11/2026\n');

    // Con las dos: la aclaracion antes de los dos puntos y lo que se puede escribir como placeholder.
    textInputMock.mockResolvedValueOnce('' as never);
    await askTextStep('Fecha de pago:', { hint: SKIP_HINT, inputHelp: 'hoy, ayer, mañana, +N o -N' });
    expect(textInputMock.mock.calls[1]?.[0]).toMatchObject({
      message: 'Fecha de pago (Enter para omitirlo):',
      placeholder: 'hoy, ayer, mañana, +N o -N',
    });
  });

  // `completeDateInput` tira con "<": la linea de respuesta no lo pasa por `answered`.
  it('askTextStep: "<" con `answered` de fecha vuelve atras sin tirar', async () => {
    textInputMock.mockResolvedValueOnce('<' as never);

    expect(await askTextStep('Fecha:', { answered: (value) => completeDateInput(value, new Date()) })).toBe(BACK);
  });

  it('Esc en una confirmacion cuenta como no', async () => {
    selectMock.mockImplementationOnce(
      (_config, context) =>
        new Promise((_resolve, reject) => {
          context?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('abort'), { name: 'AbortPromptError' })),
          );
        }) as never,
    );

    const answer = confirm('¿Seguro?', 'Si');

    process.stdin.emit('keypress', '', { name: 'escape' });
    expect(await answer).toBe(false);
  });

  it('las listas dejan aire: dos lineas arriba, una bajo la pregunta y otra bajo la descripcion', async () => {
    selectMock.mockResolvedValueOnce('a' as never);

    await chooseOne('¿Cual?', [{ name: 'A', value: 'a' }]);

    const { theme } = selectMock.mock.calls[0]?.[0] as unknown as {
      theme: {
        prefix: { idle: string };
        style: { description: (text: string) => string; message: (text: string, status: string) => string };
      };
    };

    expect(theme.prefix.idle).toMatch(/^\n\n/);
    expect(stripAnsi(theme.style.message('¿Cual?', 'idle'))).toBe('¿Cual?\n');
    expect(stripAnsi(theme.style.message('¿Cual?', 'done'))).toBe('¿Cual?');
    expect(stripAnsi(theme.style.description('Ayuda'))).toBe('Ayuda\n');
  });

  it('confirm devuelve true o false segun la opcion', async () => {
    selectMock.mockResolvedValueOnce(true as never);

    expect(await confirm('¿Seguro?', 'Si')).toBe(true);
  });

  it('confirm y chooseOne no filtran al escribir; solo la lista de datos que lo pide', async () => {
    selectMock.mockResolvedValueOnce(true as never);
    await confirm('¿Seguro?', 'Si');
    expect(selectMock.mock.calls.at(-1)?.[0]).not.toHaveProperty('filter', true);

    selectMock.mockResolvedValueOnce('a' as never);
    await chooseOne('¿Cual?', [{ name: 'A', value: 'a' }]);
    expect(selectMock.mock.calls.at(-1)?.[0]).not.toHaveProperty('filter', true);

    selectMock.mockResolvedValueOnce('a' as never);
    await chooseOne('¿Cual?', [{ name: 'A', value: 'a' }], undefined, { filter: true });
    expect(selectMock.mock.calls.at(-1)?.[0]).toMatchObject({ filter: true });
  });

  it('reconoce la cancelacion con Ctrl+C', () => {
    const cancellation = Object.assign(new Error('cancelado'), { name: 'ExitPromptError' });

    expect(isPromptCancellation(cancellation)).toBe(true);
    expect(isPromptCancellation(new Error('otro'))).toBe(false);
  });
});
