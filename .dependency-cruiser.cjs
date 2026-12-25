// Ciclos entre módulos de src/ y de cada paquete. Las capas las controla ESLint (no-restricted-imports); acá solo lo que ESLint no ve.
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
      name: 'catalog-sin-modulos',
      severity: 'error',
      comment: 'src/modules/catalog son los datos de ARCA que usan todos: solo depende de src/lib.',
      from: { path: '^src/modules/catalog/', pathNot: '/__tests__/' },
      to: { path: '^src/', pathNot: '^src/(lib|modules/catalog)/', reachable: true },
    },
    {
      name: 'comun-sin-familias',
      severity: 'error',
      comment:
        'clients, config y emission los usan todas las familias: no llegan a billing ni a export, tampoco a través de otro módulo. Un valor o un código de ARCA va en catalog; lo propio de una familia se recibe como parámetro.',
      from: { path: '^src/modules/(clients|config|emission)/', pathNot: '/__tests__/' },
      to: { path: '^src/modules/(billing|export)/', reachable: true },
    },
    {
      name: 'paquetes-sin-arcli',
      severity: 'error',
      comment: 'Un paquete de packages/ va aparte en npm: no importa de src/.',
      from: { path: '^packages/' },
      to: { path: '^src/' },
    },
    {
      name: 'sdk-sin-pruebas',
      severity: 'error',
      comment: 'La ARCA simulada (@arcli/sdk/pruebas) no llega al código que usa quien instala el SDK.',
      from: { path: '^packages/sdk/src/', pathNot: '^packages/sdk/src/testing/|/__tests__/' },
      to: { path: '^packages/sdk/src/testing/', reachable: true },
    },
    {
      name: 'arca-sin-ayudas',
      severity: 'error',
      comment: 'En el SDK, arca/ es solo lo de ARCA: no llega a las ayudas de ARCLI ni a través de otro archivo.',
      from: { path: '^packages/sdk/src/arca/', pathNot: '/__tests__/' },
      to: { path: '^packages/sdk/src/(helpers|testing|index)', reachable: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    // Solo imports que existen en ejecución: un ciclo de `import type` no rompe la carga de los módulos en ESM.
    tsPreCompilationDeps: false,
  },
};
