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

describe('íconos de los botones del asistente', () => {
  it('ningún confirm saca el ícono de un botón (icons en null)', () => {
    expect(matches(/icons:\s*\{[^}]*\bnull\b[^}]*\}/g)).toEqual([]);
  });

  it('ningún "Sí", "No", "Todavía no" o "Volver a consultar" de una lista va sin ícono: se arma con actionChoice', () => {
    expect(
      matches(
        /\bname:\s*['"`](?:Sí|No|Todavía no|Ahora no|Después|Reintentar|Volver a intentar|Volver a consultar|Probar de nuevo)(?!\p{L})[^'"`]*['"`]/gu,
      ),
    ).toEqual([]);
  });

  it('un botón que solo muestra otra cosa ("Ver …") lleva la →', () => {
    expect(matches(/actionChoice\('(?!arrow')\w+',[^,]*'Ver [^']*'/g)).toEqual([]);
  });

  // Un botón con el texto en una constante ("Volver a consultar" de las tablas de WSFEX) también va con actionChoice.
  // "Borrar (queda sin cargar)" no es un botón: es una fila más de la lista de valores de un dato habitual.
  it('ninguna opción toma el texto de una constante de botón (`*_LABEL`) sin ícono', () => {
    expect(matches(/\bname:\s*(?!CLEAR_LABEL\b)[A-Z][A-Z_]*_LABEL\b/g)).toEqual([]);
  });

  // La ✓ es de lo que confirma, termina o sigue: lo que lleva a otro lado va con →, lo que deja un archivo con ↓ y lo
  // que suma, con +.
  it('un "Mandar…", "Abrir…", "Exportar", "Generar…", "Importar…" o "Traer…" no lleva la ✓', () => {
    expect(
      matches(/actionChoice\(\s*'check',\s*['`](?:Mandar|Abrir|Exportar|Generar|Importar|Traer)(?!\p{L})[^'`]*['`]/gu),
    ).toEqual([]);
  });

  it('ningún "+ …" de una lista se escribe a mano: el símbolo sale de withIcon', () => {
    expect(matches(/\b(?:name|addLabel):\s*['"`]\+ [^'"`]*['"`]/g)).toEqual([]);
  });
});
