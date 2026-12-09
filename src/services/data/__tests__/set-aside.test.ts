import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dropPlaceholders, listSetAsideFiles, reserve } from '../set-aside';

/*
 * Los nombres de las apartadas (decidido el 9/12/2026): las dañadas nuevas se apartan como `<base>.rota-…` y las
 * `<base>.danada-…` que ya había se siguen reconociendo, como `rota`, sin renombrarlas.
 */

let folder = '';
let file = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-apartadas-'));
  file = join(folder, 'comprobantes.db');
});

afterEach(() => {
  rmSync(folder, { force: true, recursive: true });
});

const touch = (name: string, content = 'base') => writeFileSync(join(folder, name), content);

describe('las apartadas de una base', () => {
  it('reserva la dañada como rota, con la hora argentina y -2 si el nombre ya está', () => {
    const now = new Date('2026-11-28T13:02:00.000Z');

    touch('comprobantes.rota-2026-11-28-100200.db');

    const reservation = reserve(file, 'rota', now);

    expect(reservation.aside).toBe(join(folder, 'comprobantes.rota-2026-11-28-100200-2.db'));
    dropPlaceholders(reservation);
    expect(readdirSync(folder)).toEqual(['comprobantes.rota-2026-11-28-100200.db']);
  });

  it('lista las rotas, las danada viejas (como rota) y las reemplazadas, por fecha y contador', () => {
    touch('comprobantes.reemplazada-2026-11-29-090000.db');
    touch('comprobantes.rota-2026-11-28-100200-2.db');
    touch('comprobantes.danada-2026-11-20-100000.db');
    touch('comprobantes.rota-2026-11-28-100200.db');

    expect(listSetAsideFiles(file).map(({ path, reason }) => [path.slice(folder.length + 1), reason])).toEqual([
      ['comprobantes.danada-2026-11-20-100000.db', 'rota'],
      ['comprobantes.rota-2026-11-28-100200.db', 'rota'],
      ['comprobantes.rota-2026-11-28-100200-2.db', 'rota'],
      ['comprobantes.reemplazada-2026-11-29-090000.db', 'reemplazada'],
    ]);
  });

  it('no cuenta las de otra base, las copias, los -journal ni las reservas de 0 bytes', () => {
    touch('clientes.rota-2026-11-28-100200.db');
    touch('comprobantes-2026-11-28-100200.db');
    touch('comprobantes.rota-2026-11-28-100200.db-journal');
    touch('comprobantes.rota-2026-11-29-100200.db', '');
    touch('comprobantes.vieja-2026-11-28-100200.db');

    expect(listSetAsideFiles(file)).toEqual([]);
  });
});
