import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';

import type { StoredItem } from '../../../modules/items/item-store';
import { filterList } from '../filter-list';
import { savedItemRows } from '../item-rows';

/* Las filas de los ítems en la lista de verdad: qué fila elige Enter con lo escrito. */

const originalColumns = process.stdout.columns;

afterEach(() => {
  process.stdout.columns = originalColumns;
});

const item = (id: string, descripcion: string, extra: Partial<StoredItem> = {}): StoredItem => ({
  createdAt: '2026-12-01T00:00:00.000Z',
  descripcion,
  id,
  moneda: 'PES',
  precio: 100,
  unidad: 'unidad',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** El id del ítem que elige Enter después de escribir `term`; los ítems van en el orden de la lista. */
async function choose(items: readonly StoredItem[], term: string, columns = 80): Promise<string | undefined> {
  process.stdout.columns = columns;

  const input = new PassThrough();
  const output = new PassThrough();

  output.resume();

  const answer = filterList(
    {
      message: '¿Qué ítem?',
      mode: 'elegir',
      pageSize: 10,
      rows: savedItemRows(items),
      theme: { style: { description: (text: string) => text, keysHelpTip: () => '' } },
    },
    { input, output },
  );

  for (const key of [...term, '\r']) {
    await tick();
    input.write(key);
  }

  return (await answer)?.id;
}

const LONG = 'con estampa a todo color en el frente y en la espalda, talle a elección del cliente';

describe.each([
  ['sin recortar', '', 120],
  ['recortadas', ` ${LONG}`, 80],
])('filas de ítems %s', (_name, tail, columns) => {
  const items = [
    item('estampada', `Remera estampada${tail}`),
    item('lisa', `Remera lisa${tail}`, { alias: 'remera' }),
    item('taza', `Taza blanca${tail} de cerámica`),
  ];

  it('el alias entero gana aunque otra, más usada, tenga esa palabra', async () => {
    expect(await choose(items, 'remera', columns)).toBe('lisa');
  });

  it('se busca por la descripción entera, también lo que no se ve', async () => {
    expect(await choose(items, 'blanca cerámica', columns)).toBe('taza');
  });
});

it('el alias entero gana a una descripción y a un código iguales', async () => {
  const items = [
    item('otra', 'Gorra'),
    item('codigo', 'Buzo', { codigo: 'gorra' }),
    item('alias', 'Gorra trucker', { alias: 'gorra' }),
  ];

  expect(await choose(items, 'gorra')).toBe('alias');
});
