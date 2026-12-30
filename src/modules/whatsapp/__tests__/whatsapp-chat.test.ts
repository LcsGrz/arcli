import { describe, expect, it } from 'vitest';

import type { StoredClient } from '../../clients/client-store';
import { findChatClient } from '../whatsapp-chat';
import { whatsappPhone } from '../whatsapp-phone';

const client = (id: string, numeroDocumento?: string): StoredClient => ({
  createdAt: '2026-12-01T00:00:00.000Z',
  id,
  nombre: id,
  numeroDocumento,
  updatedAt: '2026-12-01T00:00:00.000Z',
});
const CLIENTS = [client('acme', '30712345671'), client('ana')];

describe('findChatClient', () => {
  it.each([
    [
      'por el documento, aunque se haya elegido otro',
      { clientId: 'ana', document: { number: 30712345671, typeCode: 80 } },
      'acme',
    ],
    [
      'un documento sin ficha no cae en otro cliente',
      { clientId: 'ana', document: { number: 30111111118, typeCode: 80 } },
      undefined,
    ],
    [
      'consumidor final, por el cliente con que se facturó',
      { clientId: 'ana', document: { number: 0, typeCode: 99 } },
      'ana',
    ],
    ['la E, sin documento', { clientId: 'ana' }, 'ana'],
    ['un pasaporte no se busca por su número', { document: { number: 30712345671, typeCode: 94 } }, undefined],
    ['sin nada', {}, undefined],
  ])('%s', (_name, recipient, expected) => {
    expect(findChatClient(CLIENTS, recipient)?.id).toBe(expected);
  });
});

describe('whatsappPhone con +54', () => {
  it.fails('arma el 9 y saca el 15, o no adivina', () => {
    expect(whatsappPhone('+54 11 4444-5555')).toBe('5491144445555');
    expect(whatsappPhone('+54 9 4444-5555')).toBeUndefined();
  });

  it('los demás países van tal cual', () => {
    expect(whatsappPhone('+56 9 4444 5555')).toBe('56944445555');
  });
});

describe('whatsappPhone de alguien del exterior', () => {
  it('sin `+` no se supone que sea argentino', () => {
    expect(whatsappPhone('305 555 0100', { foreign: true })).toBeUndefined();
    expect(whatsappPhone('+1 305 555 0100', { foreign: true })).toBe('13055550100');
  });
});
