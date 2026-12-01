import { describe, expect, it } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  CLIENT_DNI,
  type ClientRules,
  loadClientRules,
} from './client-store.fixtures';

/*
 * CLIENTES-1 PR 1 (diseño, P1): `<cliente>` es un id, un alias o un documento, y el alias no se puede confundir con
 * los otros dos. Reglas puras de src/modules/clients/client-rules.ts (firmas supuestas en client-store.fixtures.ts).
 */

const UUID = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b';

async function rules(): Promise<ClientRules> {
  const loaded = await loadClientRules();

  expect(loaded, 'src/modules/clients/client-rules.ts todavía no existe (CLIENTES-1 PR 1)').toBeDefined();

  return loaded as ClientRules;
}

describe('normalizeClientAlias (CLIENTES-1)', () => {
  // El índice único de la base distingue mayúsculas: "ACME" y "acme" serían dos clientes si no se normaliza.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('pasa a minúsculas, saca las tildes y los espacios de los costados', async () => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias('  Ñandú-Café ')).toEqual({ ok: true, value: 'nandu-cafe' });
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('deja igual uno que ya está normalizado y admite dígitos junto a letras', async () => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias('acme-2')).toEqual({ ok: true, value: 'acme-2' });
  });

  // Solo dígitos se leería como un documento en `<cliente>`.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([CLIENT_DNI, '7'])('rechaza %j: solo dígitos', async (alias) => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: expect.any(String) });
  });

  // Con guiones es la forma en que se escribe un CUIT: también se leería como documento.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('rechaza un documento con guiones', async () => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias(CLIENT_CUIT_DASHED)).toEqual({ ok: false, reason: expect.any(String) });
  });

  // Con forma de UUID se leería como un id, también en mayúsculas.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([UUID, UUID.toUpperCase()])('rechaza %j: forma de UUID', async (alias) => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: expect.any(String) });
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each(['', '   '])('rechaza %j: vacío', async (alias) => {
    const { normalizeClientAlias } = await rules();

    expect(normalizeClientAlias(alias)).toEqual({ ok: false, reason: expect.any(String) });
  });
});

describe('parseClientRef (CLIENTES-1)', () => {
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('un UUID es un id, en minúsculas', async () => {
    const { parseClientRef } = await rules();

    expect(parseClientRef(UUID.toUpperCase())).toEqual({ kind: 'id', value: UUID });
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([
    [CLIENT_CUIT, CLIENT_CUIT],
    [CLIENT_CUIT_DASHED, CLIENT_CUIT],
    [` ${CLIENT_CUIT_DASHED} `, CLIENT_CUIT],
    [CLIENT_DNI, CLIENT_DNI],
  ])('%j es un documento: %j', async (ref, digits) => {
    const { parseClientRef } = await rules();

    expect(parseClientRef(ref)).toEqual({ kind: 'document', value: digits });
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('lo demás es un alias, normalizado como al guardarlo', async () => {
    const { parseClientRef } = await rules();

    expect(parseClientRef(' Ñandú ')).toEqual({ kind: 'alias', value: 'nandu' });
  });
});
