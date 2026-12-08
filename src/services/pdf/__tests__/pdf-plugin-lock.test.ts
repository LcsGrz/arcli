import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PDF_PLUGIN_LOCK_FOLDER, PDF_PLUGIN_VERSION } from '../pdf-plugin';

interface LockEntry {
  readonly link?: boolean;
  readonly resolved?: string;
  readonly version?: string;
}

const REGENERATE = 'Regeneralo con `yarn pdf:lockfile` (scripts/pdf/regenerar-lockfile.mjs).';

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(PDF_PLUGIN_LOCK_FOLDER, name), 'utf8')) as T;
}

const manifest = readJson<{ dependencies?: Record<string, string> }>('package.json');
const lock = readJson<{ lockfileVersion: number; packages: Record<string, LockEntry & { dependencies?: object }> }>(
  'package-lock.json',
);

describe('lockfile del plugin de PDF (assets/plugin-pdf)', () => {
  it('fija @arcasdk/pdf en PDF_PLUGIN_VERSION, en el package.json y en el lockfile', () => {
    expect(manifest.dependencies, REGENERATE).toEqual({ '@arcasdk/pdf': PDF_PLUGIN_VERSION });
    expect(lock.packages['']?.dependencies, REGENERATE).toEqual({ '@arcasdk/pdf': PDF_PLUGIN_VERSION });
    expect(lock.packages['node_modules/@arcasdk/pdf']?.version, REGENERATE).toBe(PDF_PLUGIN_VERSION);
  });

  // El host, HTTPS, la integridad y el nombre los controla lockfile-lint en `lint:guardrails`. Esto suma lo que no mira:
  // que el tarball sea el de la version que dice el lockfile.
  it('la URL de cada dependencia es la de su versión', () => {
    const entries = Object.entries(lock.packages).filter(([path, entry]) => path !== '' && !entry.link);

    expect(lock.lockfileVersion).toBeGreaterThanOrEqual(2);
    expect(entries.length).toBeGreaterThan(1);

    for (const [path, entry] of entries) {
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      const file = name.slice(name.lastIndexOf('/') + 1);

      expect(entry.resolved, path).toBe(`https://registry.npmjs.org/${name}/-/${file}-${entry.version}.tgz`);
    }
  });
});
