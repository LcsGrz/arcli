import { describe, expect, it } from 'vitest';

import { parseSetAsideName, setAsideFileName, setAsideLabel } from '../set-aside-name';

describe('el nombre de una base apartada', () => {
  it('se arma con la base, el motivo, la fecha y, desde el segundo, el contador', () => {
    expect(setAsideFileName('comprobantes', 'rota', '2026-11-28-100200')).toBe(
      'comprobantes.rota-2026-11-28-100200.db',
    );
    expect(setAsideFileName('clientes', 'reemplazada', '2026-11-28-100200', 2)).toBe(
      'clientes.reemplazada-2026-11-28-100200-2.db',
    );
  });

  it('se lee de vuelta; una danada vieja es rota', () => {
    expect(parseSetAsideName('comprobantes.rota-2026-11-28-100200-3.db')).toEqual({
      base: 'comprobantes',
      counter: 3,
      reason: 'rota',
      stamp: '2026-11-28-100200',
    });
    expect(parseSetAsideName('clientes.danada-2026-11-28-100200.db')).toEqual({
      base: 'clientes',
      counter: 1,
      reason: 'rota',
      stamp: '2026-11-28-100200',
    });
    expect(parseSetAsideName('comprobantes-2026-11-28-100200.db')).toBeUndefined();
    expect(parseSetAsideName('comprobantes.rota-2026-11-28-100200.db-journal')).toBeUndefined();
  });

  it('en pantalla va sin la base ni .db, y una danada vieja como rota', () => {
    expect(setAsideLabel('comprobantes.reemplazada-2026-11-28-100200.db')).toBe('reemplazada-2026-11-28-100200');
    expect(setAsideLabel('clientes.danada-2026-11-28-100200.db')).toBe('rota-2026-11-28-100200');
    expect(setAsideLabel('clientes.rota-2026-11-28-100200-2.db')).toBe('rota-2026-11-28-100200-2');
    expect(setAsideLabel('otra-cosa.db')).toBe('otra-cosa');
  });
});
