#!/usr/bin/env node
// Reporte para explorar, no bloquea: lo que conviene mirar en `src` y las funciones espejo entre familias (la misma
// función escrita en billing, export o pending), candidatas a juntarse. Una coincidencia no es un error: hay que leerla.
//
// Uso: node scripts/ast-grep/report.mjs [--completo]
import { fileURLToPath } from 'node:url';

import { runAstGrep } from './binary.mjs';

const CONFIG = fileURLToPath(new URL('report.yml', import.meta.url));
const FAMILY_RULE = 'funcion-de-familia';
const FAMILIES = ['billing', 'export', 'pending'];
/** Los archivos que se muestran por regla sin `--completo`. */
const MAX_FILES = 10;

const lineOf = ({ start }) => start.line + 1;

/** El nombre sin la familia: `getExportVoucherKind` y `getVoucherKind` quedan iguales. */
const withoutFamily = (name) => name.replace(new RegExp(FAMILIES.join('|'), 'gi'), '').toLowerCase();

/**
 * Las funciones que están en más de una familia con el mismo nombre, sin contar el de la familia. Cruza nombres, no
 * código: dos funciones con el mismo nombre pueden hacer cosas distintas.
 */
export function findMirrors(matches) {
  const groups = new Map();
  for (const { file, metaVariables, range } of matches) {
    const name = metaVariables.single.NAME.text;
    const key = withoutFamily(name);
    if (key === '' || name === 'constructor') continue;

    const family = FAMILIES.find((candidate) => file.includes(`src/modules/${candidate}/`));
    const lines = range.end.line - range.start.line + 1;
    groups.set(key, [...(groups.get(key) ?? []), { family, file, line: lineOf(range), lines, name }]);
  }

  return [...groups.values()]
    .filter((group) => new Set(group.map(({ family }) => family)).size > 1)
    .map((group) => group.sort((a, b) => a.file.localeCompare(b.file, 'en') || a.line - b.line))
    .sort((a, b) => a[0].name.localeCompare(b[0].name, 'en'));
}

/** Una línea por archivo (`archivo:línea, línea`), del que más tiene al que menos. */
export function linesByFile(matches) {
  const files = new Map();
  for (const { file, range } of matches) files.set(file, [...(files.get(file) ?? []), lineOf(range)]);

  return [...files]
    .sort(([a, linesA], [b, linesB]) => linesB.length - linesA.length || a.localeCompare(b, 'en'))
    .map(([file, lines]) => `${file}:${[...new Set(lines)].sort((a, b) => a - b).join(', ')}`);
}

function main() {
  const complete = process.argv.includes('--completo');
  const { status, stdout } = runAstGrep(['scan', '--config', CONFIG, '--json=compact', 'src']);
  if (status !== 0) process.exit(status);

  const matches = JSON.parse(stdout).map((match) => ({ ...match, file: match.file.replaceAll('\\', '/') }));
  const rules = Map.groupBy(matches, ({ ruleId }) => ruleId);
  const mirrors = findMirrors(rules.get(FAMILY_RULE) ?? []);
  rules.delete(FAMILY_RULE);

  for (const [, found] of [...rules].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const files = linesByFile(found);
    const shown = complete ? files : files.slice(0, MAX_FILES);
    console.log(`\n${found[0].message}: ${found.length}`);
    for (const file of shown) console.log(`  ${file}`);
    if (files.length > shown.length) console.log(`  … y ${files.length - shown.length} archivos más (--completo)`);
  }

  console.log(
    `\nFunciones espejo entre ${FAMILIES.join(', ')}, por nombre (con las líneas que ocupa cada una): ${mirrors.length}`,
  );
  for (const group of mirrors) {
    console.log(`  ${group[0].name}: ${group.map(({ file, line, lines }) => `${file}:${line} (${lines})`).join(', ')}`);
  }
}

if (import.meta.main) main();
