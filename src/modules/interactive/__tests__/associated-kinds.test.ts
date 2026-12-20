import { describe, expect, it } from 'vitest';

import { associatedKindGroups, familyKeywords, fileVoucherKindGroups, groupNewOptions } from '../associated-kinds';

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

describe('fileVoucherKindGroups: el menú de "Cargar un archivo" en dos pasos', () => {
  it('las mismas familias, en el mismo orden y con los mismos textos que las notas, y ninguna vacía', () => {
    const groups = fileVoucherKindGroups();
    const notes = associatedKindGroups('credito');

    expect(groups.map((group) => [group.family, group.name, group.question])).toEqual(
      notes.map((group) => [group.family, group.name, group.question]),
    );
    expect(groups.map((group) => group.options.map((option) => option.value.shortcut))).toEqual([
      ['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec'],
      ['nca', 'ncb', 'ncc', 'ncea', 'nceb', 'ncec'],
      ['nda', 'ndb', 'ndc', 'ndea', 'ndeb', 'ndec'],
      ['ra', 'rb', 'rc'],
    ]);
  });
});

describe('familyKeywords', () => {
  it('junta los atajos y códigos de las opciones, para encontrar la familia escribiendo `ncb` o `8`', () => {
    const credit = fileVoucherKindGroups().find((group) => group.family === 'nota-credito');

    expect(familyKeywords(credit?.options ?? [])).toContain('ncb 8');
    expect(familyKeywords([{ keywords: 'fa 1' }, {}, { keywords: 'fb 6' }])).toBe('fa 1 fb 6');
  });
});
