import { describe, expect, it } from 'vitest';

import { whatsappPhone } from '../whatsapp-phone';

describe('un número argentino, escrito como sea', () => {
  it.each([
    ['11 5555-0100', '5491155550100'],
    ['(011) 5555-0100', '5491155550100'],
    ['11 15 5555-0100', '5491155550100'],
    ['011 15 5555-0100', '5491155550100'],
    ['351 555-0100', '5493515550100'],
    ['0351 15 555-0100', '5493515550100'],
    ['03546 45-0100', '5493546450100'],
    ['2966 15 420100', '5492966420100'],
    ['+54 11 5555-0100', '5491155550100'],
    ['+54 9 11 5555-0100', '5491155550100'],
    ['+54 (011) 15-5555-0100', '5491155550100'],
    ['(+54) 11 5555-0100', '5491155550100'],
    ['54 9 11 5555-0100', '5491155550100'],
    ['0054 11 5555-0100', '5491155550100'],
    // El 9 y el 15 a la vez.
    ['+54 9 0351 15 555-0100', '5493515550100'],
    // El 15 es parte del número y no el de los celulares.
    ['0264 615-0100', '5492646150100'],
  ])('%s', async (written, expected) => {
    expect(await whatsappPhone(written)).toBe(expected);
  });
});

describe('un número de otro país', () => {
  it.each([
    ['+598 99 123 456', '59899123456'],
    ['+598 099 123 456', '59899123456'],
    ['(+598) 99 123 456', '59899123456'],
    ['+55 011 91234-5678', '5511912345678'],
    ['+44 07911 123456', '447911123456'],
    ['+44 (0)7911 123456', '447911123456'],
    ['+56 9 4444 5555', '56944445555'],
    ['+1 305 555 0100', '13055550100'],
    ['00598 99 123 456', '59899123456'],
  ])('%s, sea o no el cliente del exterior', async (written, expected) => {
    expect(await whatsappPhone(written)).toBe(expected);
    expect(await whatsappPhone(written, { foreign: true })).toBe(expected);
  });

  it.each(['305 555 0100', '11 5555-0100', '598 99 123 456'])(
    'de alguien del exterior sin `+` ni `00` no se adivina: %s',
    async (written) => {
      expect(await whatsappPhone(written, { foreign: true })).toBeUndefined();
    },
  );
});

describe('dudosos', () => {
  it.each([
    ['no existe en la Argentina', '2200000000'],
    ['no existe en la Argentina', '3999999999'],
    ['no existe ese país', '+999 12345678'],
    ['no existe en ese país', '+12345678'],
    ['sin código de área', '5555-0100'],
    ['sin código de área, con 15', '15 5555-0100'],
    ['sin código de área, con +54 9', '+54 9 4444-5555'],
    ['0800', '0800 222 1234'],
    ['0810', '0810 222 1234'],
    ['0800 con +54 9', '+54 9 800 222 1234'],
    ['con interno', '11 4444-5555 int 23'],
    ['con interno', '11 4444-5555 x23'],
    ['dos números', '11 4444-5555 / 11 6666-7777'],
    ['una barra que la librería ignora', '+49 30 123456/78'],
    ['un + en el medio', '11 +5555-0100'],
    ['letras', 'tel: 11 4444-5555'],
    ['vacío', ''],
  ])('%s: "%s"', async (_name, written) => {
    expect(await whatsappPhone(written)).toBeUndefined();
  });
});
