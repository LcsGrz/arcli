import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Todo botón del asistente lleva ícono (docs/design-system.md, "Botones de acción"): `confirm` ya no acepta `null` en
 * `icons` (el tipo lo frena), y una opción de lista que es un botón (un "Sí", un "No", un "Todavía no") se arma con
 * `actionChoice`. Este test recorre el código del asistente buscando los que se escaparían igual.
 */
const ROOT = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path);
    }

    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

function matches(pattern: RegExp): string[] {
  return sourceFiles(ROOT).flatMap((path) => {
    const source = readFileSync(path, 'utf8');

    return [...source.matchAll(pattern)].map((match) => `${relative(ROOT, path)}: ${match[0]}`);
  });
}

/*
 * Botones que quedan sin ícono, con su motivo. Si uno se arregla, sacalo de acá.
 *
 * - "Seguir igual" y "Volver a consultar" (las tablas de WSFEX que no contestaron, emission-closing.ts): reintentar no
 *   tiene ícono en el tema, y ✓ en las dos no las distingue. Queda para decidir si se suma uno (↻).
 */
const WITHOUT_ICON = [
  { file: 'emission-closing.ts', label: 'CONTINUE_LABEL' },
  { file: 'emission-closing.ts', label: 'RETRY_LABEL' },
];

describe('íconos de los botones del asistente', () => {
  it('ningún confirm saca el ícono de un botón (icons en null)', () => {
    expect(matches(/icons:\s*\{[^}]*\bnull\b[^}]*\}/g)).toEqual([]);
  });

  it('ningún "Sí", "No" o "Todavía no" de una lista va sin ícono: se arma con actionChoice', () => {
    expect(matches(/\bname:\s*['"`](?:Sí|No|Todavía no|Ahora no|Después)(?!\p{L})[^'"`]*['"`]/gu)).toEqual([]);
  });

  it('los botones que quedan sin ícono siguen siendo los de la lista, cada uno con su motivo', () => {
    for (const { file, label } of WITHOUT_ICON) {
      const source = readFileSync(join(ROOT, file), 'utf8');

      expect(source, `${file}: ${label}`).toMatch(new RegExp(`\\bname:\\s*${label}\\b`));
    }
  });
});
