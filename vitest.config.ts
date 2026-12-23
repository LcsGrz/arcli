import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Desde el fuente, como el typecheck: los tests corren sin compilar packages/pdf.
  resolve: {
    alias: [
      { find: /^@arcli\/pdf$/, replacement: fileURLToPath(new URL('packages/pdf/src/index.ts', import.meta.url)) },
    ],
  },
  test: {
    // Los worktrees de revisión y los sandbox de Stryker viven adentro del repo y traen su propia copia de los tests.
    exclude: [...configDefaults.exclude, '.claude/worktrees/**', '.stryker-tmp/**'],
    // Procesos, no worker threads: en un thread, el HOME que fija el setup no cambia `os.homedir()` y Conf (via
    // env-paths) apuntaria a la config real. Lo dejamos explicito por si el default de vitest o de quien lo corre
    // (el runner de Stryker usa threads) cambia; el setup igual fija ARCLI_CONFIG_DIR y lo controla (TEST-14).
    pool: 'forks',
    setupFiles: ['src/__tests__/setup.ts'],
    // 30 s por test y por hook en todos lados: el CI, el pre-commit y el hook Stop. Los tests miran qué hace el código y
    // no cuánto tarda. Con el runner frenado (hasta unos 20 s en Windows, ARQ-23) o varios agentes corriendo la suite,
    // uno de 1 s pasaba los 5 s de vitest y cortaba un cambio que no lo tocaba.
    hookTimeout: 30_000,
    testTimeout: 30_000,
    coverage: {
      exclude: ['src/**/__tests__/**', 'src/testing/**', 'src/modules/storybook/**'],
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Un punto debajo de lo que mide el CI de dev, redondeado hacia abajo, para que una baja se note sin que la
      // diferencia entre sistemas operativos rompa el CI. Medido el 22/12/2026 en Windows, que da lo más bajo: 94,2
      // ramas, 98,4 funciones, 98,0 líneas y 98,0 sentencias; billing 96,8, 99,4, 99,0 y 98,9. catalog, el 23/12 en
      // macOS (son datos y funciones puras): 95,1, 100, 98,3 y 98,3. Si la cobertura sube, subilos.
      thresholds: {
        branches: 93,
        functions: 97,
        lines: 97,
        statements: 97,
        'src/modules/billing/**': {
          branches: 95,
          functions: 98,
          lines: 98,
          statements: 97,
        },
        'src/modules/catalog/**': {
          branches: 94,
          functions: 99,
          lines: 97,
          statements: 97,
        },
      },
    },
  },
});
