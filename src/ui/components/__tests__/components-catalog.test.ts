import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as components from '../index';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DESIGN_SYSTEM = join(ROOT, 'docs', 'design-system.md');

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

// Que cada uno se use en la escena que nombra lo controla src/modules/storybook/__tests__/components-catalog-scenes.test.ts.
describe('catálogo de componentes (docs/design-system.md#componentes)', () => {
  it('tiene cada export de valor de src/ui/components, y ninguno que no exista', () => {
    const exported = Object.keys(components).sort();
    const cataloged = catalogEntries()
      .map((entry) => entry.name)
      .sort();

    expect(cataloged).toEqual(exported);
  });

  it('cada entrada nombra el archivo que la exporta', () => {
    for (const { file, name } of catalogEntries()) {
      const source = readFileSync(join(__dirname, '..', file), 'utf8');

      expect(source, `${name} no está en ${file}`).toMatch(
        new RegExp(`export (?:async )?(?:function|const) ${name}\\b`),
      );
    }
  });
});
