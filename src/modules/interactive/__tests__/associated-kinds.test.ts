import { describe, expect, it } from 'vitest';

import { associatedKindGroups, groupNewOptions } from '../associated-kinds';

const shortcuts = (kind: 'credito' | 'debito') =>
  Object.fromEntries(
    associatedKindGroups(kind).map((group) => [group.family, group.options.map((option) => option.value.shortcut)]),
  );

describe('associatedKindGroups', () => {
  it('agrupa lo que ajusta una NC por tipo de documento: A, B, C, despues FCE y al final E', () => {
    expect(shortcuts('credito')).toEqual({
      factura: ['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec', 'fe'],
      'nota-credito': ['nca', 'ncb', 'ncc', 'nce'],
      'nota-debito': ['nda', 'ndb', 'ndc', 'ndea', 'ndeb', 'ndec', 'nde'],
      recibo: ['ra', 'rb', 'rc'],
    });
  });

  it('en una ND, la FCE suma la NC FCE y no la ND FCE', () => {
    const groups = shortcuts('debito');

    expect(groups['nota-credito']).toEqual(['nca', 'ncb', 'ncc', 'ncea', 'nceb', 'ncec', 'nce']);
    expect(groups['nota-debito']).toEqual(['nda', 'ndb', 'ndc', 'nde']);
  });

  it('cada familia junta las opciones nuevas que tiene adentro, sin repetir', () => {
    const groups = Object.fromEntries(associatedKindGroups('credito').map((group) => [group.family, group]));

    expect(groupNewOptions(groups.factura!)).toEqual(['notas-e']);
    expect(groupNewOptions(groups['nota-debito']!)).toEqual(['notas-sobre-notas']);
    expect(groupNewOptions(groups.recibo!)).toEqual(['recibos-a-b', 'recibo']);
  });
});
