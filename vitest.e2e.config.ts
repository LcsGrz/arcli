import { configDefaults, defineConfig } from 'vitest/config';

/**
 * Con ARCLI_PROGRAMA (`bun run programa:probar`) corren sobre el programa armado, salvo estos: reemplazan módulos de
 * `dist/`, y en el programa todo está en un solo archivo.
 */
const NOT_FOR_PROGRAM = ['closed-output', 'interrupted-emission', 'status'].map((name) => `src/**/${name}.e2e.ts`);

// `bun run test:e2e`: corre el `dist/` compilado, asi que va despues de `bun run build`. No usa el setup de los tests
// unitarios: cada test arma su propia carpeta de config, y e2e-setup.ts controla que ninguno use la real.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ...(process.env.ARCLI_PROGRAMA ? NOT_FOR_PROGRAM : [])],
    include: ['src/**/*.e2e.ts'],
    // Procesos, como `bun run test`: cada test pasa ARCLI_CONFIG_DIR al `arcli` que lanza, pero sin threads nada del
    // runner depende de que `os.homedir()` vea el entorno del worker (TEST-14).
    pool: 'forks',
    setupFiles: ['src/__tests__/e2e-setup.ts'],
    testTimeout: 120_000,
    // Los beforeEach también lanzan el CLI compilado (config, sembrar bases): en Windows pasan los 10 s por defecto.
    hookTimeout: 120_000,
  },
});
