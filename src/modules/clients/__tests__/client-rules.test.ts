import { describe, expect, it } from 'vitest';

import { clientMatchesSearch, normalizeClientAlias, parseClientRef } from '../client-rules';

import { CLIENT_CUIT, CLIENT_CUIT_DASHED, CLIENT_DNI, companyClient } from './client-store.fixtures';

/*
 * CLIENTES-1 PR 1 (diseño, P1): `<cliente>` es un id, un alias o un documento, y el alias no se puede confundir con
 * los otros dos. Reglas puras de src/modules/clients/client-rules.ts.
 */

const UUID = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b';
const NOW = '2026-11-26T15:00:00.000Z';

describe('normalizeClientAlias (CLIENTES-1)', () => {
  // El índice único de la base distingue mayúsculas: "ACME" y "acme" serían dos clientes si no se normaliza.
  it('pasa a minúsculas, saca las tildes y los espacios de los costados', () => {
    expect(normalizeClientAlias('  Ñandú-Café ')).toEqual({ ok: true, value: 'nandu-cafe' });
  });

  it('deja igual uno que ya está normalizado y admite dígitos junto a letras', () => {
    expect(normalizeClientAlias('acme-2')).toEqual({ ok: true, value: 'acme-2' });
  });

  // Los espacios repetidos o un Tab adentro cuentan como uno: "mi  cliente" y "mi cliente" son el mismo alias.
  it('deja un solo espacio entre las palabras', () => {
    expect(normalizeClientAlias('Mi   Cliente\tGrande')).toEqual({ ok: true, value: 'mi cliente grande' });
  });

  // `reason` es el complemento que cada superficie completa con su verbo: lo ve quien carga el alias.
  const DOCUMENT_REASON = 'no puede ser solo números: se confundiría con un documento';

  // Solo dígitos se leería como un documento en `<cliente>`.
  it.each([CLIENT_DNI, '7'])('rechaza %j: solo dígitos', (alias) => {
    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: DOCUMENT_REASON });
  });

  // Con guiones es la forma en que se escribe un CUIT: también se leería como documento.
  it('rechaza un documento con guiones', () => {
    expect(normalizeClientAlias(CLIENT_CUIT_DASHED)).toEqual({ ok: false, reason: DOCUMENT_REASON });
  });

  // Con forma de UUID se leería como un id, también en mayúsculas.
  it.each([UUID, UUID.toUpperCase()])('rechaza %j: forma de UUID', (alias) => {
    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: 'no puede tener la forma de un id' });
  });

  it.each(['', '   '])('rechaza %j: vacío', (alias) => {
    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: 'no puede estar vacío' });
  });
});

describe('parseClientRef (CLIENTES-1)', () => {
  it('un UUID es un id, en minúsculas', () => {
    expect(parseClientRef(UUID.toUpperCase())).toEqual({ kind: 'id', value: UUID });
  });

  // Pegado con espacios (de una tabla o de un mensaje) sigue siendo el id, no un alias.
  it('un UUID con espacios a los costados es un id', () => {
    expect(parseClientRef(` ${UUID}\t`)).toEqual({ kind: 'id', value: UUID });
  });

  it.each([
    [CLIENT_CUIT, CLIENT_CUIT],
    [CLIENT_CUIT_DASHED, CLIENT_CUIT],
    [` ${CLIENT_CUIT_DASHED} `, CLIENT_CUIT],
    [CLIENT_DNI, CLIENT_DNI],
  ])('%j es un documento: %j', (ref, digits) => {
    expect(parseClientRef(ref)).toEqual({ kind: 'document', value: digits });
  });

  it('lo demás es un alias, normalizado como al guardarlo', () => {
    expect(parseClientRef(' Ñandú ')).toEqual({ kind: 'alias', value: 'nandu' });
  });

  // Nada escrito no es un id ni un documento: un alias vacío, que no encuentra a ninguno.
  it('solo espacios es un alias vacío', () => {
    expect(parseClientRef('   ')).toEqual({ kind: 'alias', value: '' });
  });
});

describe('clientMatchesSearch (CLIENTES-1)', () => {
  const stored = { ...companyClient(), createdAt: NOW, id: UUID, updatedAt: NOW };

  // Cada dato se busca por separado: el final de la razón social ("SRL") pegado al nombre de fantasía ("Pájaro")
  // no es una palabra del cliente.
  it('una palabra no se arma con el final de un dato y el principio del siguiente', () => {
    expect(clientMatchesSearch(stored, 'srl pajaro')).toBe(true);
    expect(clientMatchesSearch(stored, 'srlpajaro')).toBe(false);
  });
});
