// Ciclos entre módulos de src/. Las capas las controla ESLint (no-restricted-imports); acá solo lo que ESLint no ve.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Un ciclo de imports: partí el módulo o mové lo compartido a uno que no dependa de ninguno de los dos.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'emission-sin-familias',
      severity: 'error',
      comment:
        'src/modules/emission es lo común a todas las familias: no llega a billing ni a export, tampoco a través de otro módulo. Las dos excepciones usan los datos de los clientes y de la config, que leen los catálogos de billing y export: no sumes otra.',
      from: {
        path: '^src/modules/emission/',
        pathNot: ['/__tests__/', '^src/modules/emission/(after-emission|emission-json)[.]ts$'],
      },
      to: { path: '^src/modules/(billing|export)/', reachable: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    // Solo imports que existen en ejecución: un ciclo de `import type` no rompe la carga de los módulos en ESM.
    tsPreCompilationDeps: false,
  },
};
