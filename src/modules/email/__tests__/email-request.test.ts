import { describe, expect, it, vi } from 'vitest';

import { resolveVoucherEmail, voucherEmailFlags, voucherEmailWarnings } from '../email-request';

describe('resolveVoucherEmail', () => {
  it.each([
    ['uno', 'ana@ficticia.test', ['ana@ficticia.test']],
    ['varios con coma', 'ana@ficticia.test, juan@ficticia.test', ['ana@ficticia.test', 'juan@ficticia.test']],
    ['una lista', ['ana@ficticia.test', 'juan@ficticia.test'], ['ana@ficticia.test', 'juan@ficticia.test']],
    ['uno repetido, con otras mayúsculas', 'Ana@ficticia.test,ana@FICTICIA.test', ['Ana@ficticia.test']],
  ])('%s, y siempre con el PDF', (_name, email, expected) => {
    expect(resolveVoucherEmail({ email })).toEqual({ email: expected, pdf: true });
  });

  it('sin email, el PDF queda como estaba', () => {
    expect(resolveVoucherEmail({})).toEqual({});
    expect(resolveVoucherEmail({ pdf: false })).toEqual({ pdf: false });
  });

  it.each([
    [{ email: 'ana@ficticia.test,juan' }, /^"juan" no es un email válido/],
    [{ email: 'ana@ficticia.test,' }, /^"" no es un email válido/],
    [{ email: 'a\r\nb' }, /^"a b" no es un email válido/],
    [{ email: ' ' }, /^Falta a qué dirección/],
    [{ email: [] }, /^Falta a qué dirección/],
    [{ email: 'ana@ficticia.test', pdf: false }, /`--email` o `--sin-pdf`/],
    [{ asunto: '  ', email: 'ana@ficticia.test' }, /^El asunto del email no puede estar vacío/],
    [{ asunto: '{monto}', email: 'ana@ficticia.test' }, /^La variable "\{monto\}" no existe/],
  ])('%j es un error de entrada', (written, message) => {
    expect(() => resolveVoucherEmail(written)).toThrow(
      expect.objectContaining({ code: 'INPUT_VALIDATION_ERROR', message: expect.stringMatching(message) }),
    );
  });
});

describe('voucherEmailWarnings', () => {
  const email = ['ana@ficticia.test'];

  it('sin email no mira la config', () => {
    const gap = vi.fn();

    expect(voucherEmailWarnings({}, { emits: true, gap })).toEqual([]);
    expect(gap).not.toHaveBeenCalled();
  });

  it('avisa sin emitir, sin configurar y con un asunto de más', () => {
    const gap = () => undefined;

    expect(voucherEmailWarnings({ email }, { emits: true, gap })).toEqual([]);
    expect(voucherEmailWarnings({ email }, { emits: false, gap })).toEqual([expect.stringContaining('solo al emitir')]);
    expect(voucherEmailWarnings({ email }, { emits: true, gap: () => 'Falta algo.' })).toEqual([
      expect.stringMatching(/^Falta algo\. Se puede emitir igual.*arcli email configurar/),
    ]);
    expect(voucherEmailWarnings({ emailSubject: 'Hola' }, { emits: true, gap })).toHaveLength(1);
  });
});

it('los flags para el comando equivalente', () => {
  expect(voucherEmailFlags({ email: ['a@ficticia.test', 'b@ficticia.test'], emailSubject: 'Hola {receptor}' })).toEqual(
    ['--email', 'a@ficticia.test,b@ficticia.test', '--asunto', 'Hola {receptor}'],
  );
  expect(voucherEmailFlags({})).toEqual([]);
});
