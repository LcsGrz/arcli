import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { createProgram } from '../program';

/**
 * Tests primero de LIBRO-1 PR 3a, el contrato (docs/backlog/diseno-libro-1.md, 4): `--arca` en `consultar` y `ultimos`,
 * en la ayuda y en `public-contract.txt` (`bun run contrato:actualizar`), y `origen` y `guardadoEl` documentados donde se
 * documentan esos comandos y su JSON. docs-sync.test.ts ya pide que `--arca` esté en algún doc y en llms.txt; esto pide
 * que esté donde se explican estos dos comandos.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

/** La sección de un markdown, desde su título hasta el siguiente del mismo nivel o uno mayor. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);

  expect(start, `falta la sección "${heading}"`).toBeGreaterThanOrEqual(0);

  const level = heading.indexOf(' ');
  const end = lines.findIndex((line, index) => index > start && /^#+ /.test(line) && line.indexOf(' ') <= level);

  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** Lo que muestra `arcli <comando> --ayuda`, sin colores. */
function helpOf(name: string): string {
  const command = createProgram().commands.find((candidate) => candidate.name() === name);
  let output = '';

  expect(command, `falta el comando ${name}`).toBeDefined();
  command?.configureOutput({
    getOutHasColors: () => false,
    writeOut: (text) => {
      output += text;
    },
  });
  command?.outputHelp();

  return output;
}

describe.each(['consultar', 'ultimos'])('%s: el contrato de LIBRO-1 PR 3a', (name) => {
  it('la ayuda muestra --arca', () => {
    expect(helpOf(name)).toMatch(/--arca\b/);
  });

  it('--arca está en public-contract.txt', () => {
    expect(read('src/cli/__tests__/public-contract.txt').split(/\r?\n/)).toContain(`flag arcli ${name} --arca`);
  });
});

describe('docs de consultar y ultimos', () => {
  it('consultas.md: primero lo guardado, --arca y de dónde salió', () => {
    const doc = section(read('docs/consultas.md'), '## Comprobantes emitidos');

    expect(doc).toContain('`--arca`');
    expect(doc).toContain('Guardado en esta computadora');
    expect(doc).toContain('`origen`');
  });

  it('input-output.md: origen y guardadoEl en el JSON de consultar y ultimos', () => {
    const doc = section(read('docs/input-output.md'), '## Comprobantes emitidos (`ultimos` y `consultar`)');

    expect(doc).toContain('`origen`');
    expect(doc).toContain('`guardadoEl`');
    expect(doc).toContain('"origen": "local"');
  });

  // Todo el CHANGELOG: al publicar, la entrada pasa de "Sin publicar" a la sección de la versión.
  it('CHANGELOG: cuenta que consultar contesta con lo guardado y suma --arca', () => {
    const changelog = read('CHANGELOG.md');

    expect(changelog).toContain('`--arca`');
    expect(changelog).toContain('`origen`');
  });
});
