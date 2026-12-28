import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';

import { castInfo, castName, readCasts } from '../lib/casts.mjs';
import { repoDir } from '../lib/paths.mjs';

const demo = join(repoDir, 'docs/assets/demo');
const tapes = join(repoDir, 'docs/assets/tapes');
/** Los ficticios que pueden verse: el que pone `mask-cuit.mjs` y el de los tests. */
const FAKE_CUITS = new Set(['20111111112', '20123456786']);

describe('las medidas de una grabacion', () => {
  it('salen de la cabecera y del ultimo evento', () => {
    const cast = '{"version":2,"width":106,"height":39}\n[0.1,"o","a"]\n[4.2,"o",""]\n';

    expect(castInfo(cast)).toEqual({ cols: 106, duration: 4.2, rows: 39 });
    expect(castName('/assets/demo/consultar.gif')).toBe('consultar');
  });
});

describe('las grabaciones del repo', () => {
  const gifTapes = readdirSync(tapes).filter((name) =>
    /^Output .*\.gif$/m.test(readFileSync(join(tapes, name), 'utf8')),
  );

  it('hay una por cada guion que saca un GIF, y ninguna de mas', () => {
    expect(Object.keys(readCasts()).sort()).toEqual(gifTapes.map(castName).sort());
    expect(gifTapes.every((name) => existsSync(join(demo, `${castName(name)}.gif`)))).toBe(true);
  });

  it.each(gifTapes.map(castName))('%s no tiene carpetas de una maquina ni un CUIT que no sea ficticio', (name) => {
    const text = readFileSync(join(demo, `${name}.cast`), 'utf8')
      .split('\n')
      .slice(1)
      .filter(Boolean)
      .map((line) => JSON.parse(line)[2])
      .join('');
    // Sin los colores ni los movimientos del cursor, que pueden partir un dato al medio.
    const plain = stripVTControlCharacters(text);
    const cuits = plain.match(/(?<!\d)(?:2[0347]|3[034])-?\d{8}-?\d(?!\d)/g) ?? [];

    expect(plain).not.toMatch(/\/Users\/|\/home\/|\/var\/folders\/|[A-Z]:\\/);
    expect(cuits.filter((cuit) => !FAKE_CUITS.has(cuit.replaceAll('-', '')))).toEqual([]);
  });
});
