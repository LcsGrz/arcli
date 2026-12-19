/**
 * Las docs reales pasan por lo que valida el build del sitio (DOCS-12): una marca rota (una severidad "rara" en
 * Problemas frecuentes, una página sin título o sin descripción, un comprobante sin su comentario) rompía recién el
 * deploy del sitio. Acá corren en `bun run test` con las mismas funciones que `sync-docs.mjs`, sin escribir nada ni usar
 * la red.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { extractBody } from '../lib/body.mjs';
import { imageSize } from '../lib/images.mjs';
import { repoDir } from '../lib/paths.mjs';
import { readmeInstallPrompt } from '../lib/readme.mjs';
import { readVouchers } from '../lib/vouchers.mjs';
import { brandData } from '../outputs/brand.mjs';
import { pageDescription } from '../outputs/description.mjs';
import { ALIASES, PAGES } from '../pages.mjs';
import { transformPage } from '../transforms/index.mjs';
import { problems } from '../transforms/problems.mjs';

const read = (path) => readFileSync(join(repoDir, path), 'utf8');
const bySource = new Map(PAGES.map((page) => [page.src, page]));

describe('las docs reales arman el sitio (DOCS-12)', () => {
  it('cada severidad de docs/troubleshooting.md es una que el sitio conoce', () => {
    const { body } = extractBody({ src: 'docs/troubleshooting.md' }, read('docs/troubleshooting.md'));

    // Si la marca cambiara de forma, el test pasaría sin mirar nada.
    expect(body.match(/^- \*\*Severidad:\*\* /gm)?.length).toBeGreaterThan(0);
    expect(() => problems(body)).not.toThrow();
  });

  // Lo mismo que hace `sync()` por página, en el mismo orden: título, transforms y descripción.
  it.each(PAGES.map((page) => [page.src, page]))('%s', (_src, page) => {
    const { body, title } = extractBody(page, read(page.src));
    const ctx = { aliases: ALIASES, bySource, imageSize, page, readmePrompt: readmeInstallPrompt };
    const { source } = transformPage(body, ctx);

    expect(pageDescription(page, title, source)).not.toBe('');
  });

  it('los comprobantes y la marca de la portada se leen', () => {
    expect(readVouchers().length).toBeGreaterThan(0);
    expect(
      brandData({
        installPrompt: readmeInstallPrompt(),
        logoSource: read('src/ui/primitives/renderLogo.ts'),
        packageJson: read('package.json'),
        stars: null,
      }).banner.length,
    ).toBeGreaterThan(0);
  });
});
