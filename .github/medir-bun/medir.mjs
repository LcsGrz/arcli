// Prueba de Bun 1.5: mide en la CI lo mismo que se midió en la Mac. Solo vive en la rama experimento/bun.
// Uso: node .github/medir-bun/medir.mjs instalar|herramientas
// Cada paso corre N veces (mediana) y el resultado va al resumen del job y a una línea RESULTADOS del log.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const mode = process.argv[2];
const results = [];
const remove = (...paths) => paths.forEach((path) => rmSync(path, { force: true, recursive: true }));

function measure(name, runs, command, { env = {}, prep } = {}) {
  const times = [];
  let ok = true;
  let output = '';
  for (let i = 0; i < runs; i++) {
    prep?.();
    const start = performance.now();
    const run = spawnSync(command, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 28, shell: true });
    times.push((performance.now() - start) / 1000);
    if (run.status !== 0) {
      ok = false;
      output = `${run.stdout}${run.stderr}`.slice(-2000);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const result = { name, ok, runs, median: +sorted[Math.floor(runs / 2)].toFixed(2), min: +sorted[0].toFixed(2) };
  results.push(result);
  console.log(JSON.stringify(result));
  if (!ok) console.log(`--- salida ---\n${output}`);
}

const yarnCache = mkdtempSync(join(tmpdir(), 'yarn-cache-'));
const bunCache = mkdtempSync(join(tmpdir(), 'bun-cache-'));
const yarnInstall = 'yarn install --frozen-lockfile --ignore-scripts --silent';
const bunInstall = 'bun install --frozen-lockfile --ignore-scripts';

if (mode === 'instalar') {
  const yarnEnv = { env: { YARN_CACHE_FOLDER: yarnCache } };
  const bunEnv = { env: { BUN_INSTALL_CACHE_DIR: bunCache } };
  measure('yarn install (sin caché)', 2, yarnInstall, { ...yarnEnv, prep: () => remove('node_modules', yarnCache) });
  measure('yarn install (con caché)', 3, yarnInstall, { ...yarnEnv, prep: () => remove('node_modules') });
  measure('bun install (sin caché)', 2, bunInstall, { ...bunEnv, prep: () => remove('node_modules', bunCache) });
  measure('bun install (con caché)', 3, bunInstall, { ...bunEnv, prep: () => remove('node_modules') });
} else if (mode === 'herramientas') {
  const eslintGlobs = `'src/**/*.{js,jsx,ts,tsx,json}' 'site/scripts/**/*.mjs' 'site/src/**/*.ts' 'scripts/**/*.{ts,mts,mjs}'`;
  const fmtGlobs = `'src/**/*.{js,jsx,ts,tsx,json,md}' 'docs/**/*.md' 'scripts/**/*.{ts,mts,mjs}' site/astro.config.mjs AGENTS.md README.md package.json`;
  const config = { env: { ARCLI_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'arcli-')) } };
  measure('eslint', 3, 'yarn -s lint:eslint');
  measure('prettier --check', 3, 'yarn -s lint:prettier');
  measure('tsc', 3, 'yarn -s typecheck');
  measure('vitest run', 2, 'yarn -s test');
  measure('bun test --parallel', 2, 'bun test --parallel', config);
  measure('build', 1, 'yarn -s build');
  measure('arcli ayuda con node', 10, 'node dist/cli/index.js ayuda', config);
  measure('TS directo con tsx', 5, 'node --import tsx src/cli/index.ts --version', config);
  measure('bun lint --type-aware', 5, `bun lint --no-script --type-aware --tsconfig tsconfig.typecheck.json --quiet ${eslintGlobs}`);
  measure('bun fmt --check', 5, `bun fmt --no-script --check ${fmtGlobs}`);
  measure('bun check', 5, 'bun check --no-script -p tsconfig.typecheck.json');
  measure('arcli ayuda con bun', 10, 'bun dist/cli/index.js ayuda', config);
  measure('TS directo con bun', 5, 'bun src/cli/index.ts --version', config);
} else if (mode === 'tests') {
  const config = { env: { ARCLI_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'arcli-')) } };
  measure('vitest run', 1, 'yarn -s test --testTimeout=30000 --hookTimeout=30000');
  measure('bun test --parallel', 1, 'bun test --parallel --timeout=30000', config);
} else {
  throw new Error(`Modo desconocido: ${mode}`);
}

remove(yarnCache, bunCache);
const table = ['| Paso | Mediana (s) | Mínimo (s) | OK |', '|---|---|---|---|'];
for (const r of results) table.push(`| ${r.name} | ${r.median} | ${r.min} | ${r.ok ? 'sí' : 'no'} |`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table.join('\n')}\n`);
console.log(`RESULTADOS ${JSON.stringify(results)}`);
