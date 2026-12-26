import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { renderStorybookShowcase, type StorybookScene } from '../showcase';

/**
 * Cada componente, envuelto para anotar quién se llamó mientras se dibuja una escena: así se ve si el que el catálogo
 * pone en una escena se usa de verdad ahí, directo o desde un presenter que la escena muestra.
 */
const used = vi.hoisted(() => {
  const names = new Set<string>();
  const wrap = (module: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(module).map(([name, value]) => [
        name,
        typeof value === 'function'
          ? (...args: unknown[]) => {
              names.add(name);
              return (value as (...inner: unknown[]) => unknown)(...args);
            }
          : value,
      ]),
    );

  return { names, wrap };
});

vi.mock('../../../ui/components/batchOutcome', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/certificateBanner', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/commandPanel', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/errorPanel', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/legendLines', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/moreHint', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/noticePanel', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/pager', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/pointerRow', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/productionBanner', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/rolePanels', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/rowActionsList', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/salesPointRows', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/savedRecordLines', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/scrollWindow', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/sectionHeading', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/statusBar', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/tableRows', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/testingBanner', async (original) => used.wrap(await original()));
vi.mock('../../../ui/components/themeSwatch', async (original) => used.wrap(await original()));

const ROOT = join(__dirname, '..', '..', '..', '..');
const DESIGN_SYSTEM = join(ROOT, 'docs', 'design-system.md');

/** Los únicos que pueden decir "No se ve solo": no dibujan nada (un ancho). */
const NOT_DRAWN = ['statusBarWidth'];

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

/** Las escenas que nombra una entrada: `Escena: `x`.` o `Escenas: `x`, `y`.`, con o sin una aclaración entre paréntesis. */
function namedScenes(text: string): string[] {
  const named = /Escenas?: (.+?)(?: \(|\.$)/.exec(text)?.[1] ?? '';

  return [...named.matchAll(/`(\w+)`/g)].map(([, scene]) => scene ?? '');
}

/** Los componentes que se llaman al dibujar `scene`. */
function usedIn(scene: string): Set<string> {
  used.names.clear();
  renderStorybookShowcase(scene as StorybookScene);

  return new Set(used.names);
}

describe('catálogo de componentes (docs/design-system.md#componentes) y el storybook', () => {
  it('cada componente se usa en las escenas del storybook que nombra; "No se ve solo", solo los de la lista', () => {
    const scenes = storybookScenes();
    const byScene = new Map(scenes.map((scene) => [scene, usedIn(scene)]));

    expect(scenes).toContain('componentes');

    for (const { name, text } of catalogEntries()) {
      const named = namedScenes(text);

      if (NOT_DRAWN.includes(name)) {
        expect(text, `${name} no dibuja nada: tiene que decir "No se ve solo"`).toContain('No se ve solo');
        continue;
      }

      expect(text, `${name}: "No se ve solo" es solo para ${NOT_DRAWN.join(', ')}`).not.toContain('No se ve solo');
      expect(named, `${name}: falta la escena del storybook`).not.toEqual([]);

      for (const scene of named) {
        expect(scenes, `${name}: la escena ${scene} no existe`).toContain(scene);
        expect([...(byScene.get(scene) ?? [])], `${name} no se usa en la escena ${scene}`).toContain(name);
      }
    }
  });
});
