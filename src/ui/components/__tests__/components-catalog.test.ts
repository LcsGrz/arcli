import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as components from '../index';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DESIGN_SYSTEM = join(ROOT, 'docs', 'design-system.md');

/** Las escenas de `arcli storybook`, de la lista del comando. */
function storybookScenes(): string[] {
  const source = readFileSync(join(ROOT, 'src', 'cli', 'commands', 'storybook.command.ts'), 'utf8');
  const list = /STORYBOOK_SCENES[^=]*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? '';

  return [...list.matchAll(/'(\w+)'/g)].map(([, scene]) => scene ?? '');
}

/** La sección `## Componentes` de docs/design-system.md, hasta la siguiente `## `. */
function catalogSection(): string {
  const doc = readFileSync(DESIGN_SYSTEM, 'utf8');
  const start = doc.indexOf('\n## Componentes\n');
  const end = doc.indexOf('\n## ', start + 1);

  return start === -1 ? '' : doc.slice(start, end === -1 ? undefined : end);
}

/** Cada entrada: `- **`nombre`** (`archivo.ts`): texto`. */
function catalogEntries(): Array<{ readonly file: string; readonly name: string; readonly text: string }> {
  return [...catalogSection().matchAll(/^- \*\*`(\w+)`\*\* \(`([\w.]+)`\): (.+)$/gm)].map(([, name, file, text]) => ({
    file: file ?? '',
    name: name ?? '',
    text: text ?? '',
  }));
}

describe('catálogo de componentes (docs/design-system.md#componentes)', () => {
  it('tiene cada componente que exporta src/ui/components, y ninguno que no exista', () => {
    const exported = Object.keys(components).sort();
    const cataloged = catalogEntries()
      .map((entry) => entry.name)
      .sort();

    expect(cataloged).toEqual(exported);
  });

  it('cada entrada nombra el archivo donde vive y la escena del storybook donde se ve', () => {
    const scenes = storybookScenes();

    expect(scenes).toContain('componentes');

    for (const { file, name, text } of catalogEntries()) {
      const source = readFileSync(join(__dirname, '..', file), 'utf8');

      expect(source, `${name} no está en ${file}`).toMatch(new RegExp(`export function ${name}\\b`));

      if (text.includes('No se ve solo')) {
        continue;
      }

      const named = /Escenas?: (.+?)(?: \(|\.$)/.exec(text)?.[1] ?? '';
      const namedScenes = [...named.matchAll(/`(\w+)`/g)].map(([, scene]) => scene ?? '');

      expect(namedScenes, `${name}: falta la escena del storybook`).not.toEqual([]);
      expect(scenes, `${name}: la escena no existe`).toEqual(expect.arrayContaining(namedScenes));
    }
  });
});
