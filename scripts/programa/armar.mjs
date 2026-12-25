// Arma ARCLI como un solo programa, con Bun adentro: anda sin instalar Node. Corre con Bun: `bun run programa:armar`.
// Deja `build/programa/arcli` (`arcli.exe` en Windows) para el sistema donde corre. Es una prueba: no se publica ni se
// firma.
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { PROGRAM, ROOT } from './rutas.mjs';

const { author, description, version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const icons = join(ROOT, 'assets', 'acceso-directo');

const importAs = (name, path, type = 'file') =>
  `import ${name} from ${JSON.stringify(path)} with { type: '${type}' };\n`;

/**
 * Lo que se cambia en el código ya compilado para que ande como un solo programa; lo que se publica en npm no se toca.
 * Los archivos que el código busca en el disco, al lado suyo o en `node_modules`, no entran solos: `embed` da cuál meter
 * adentro, y `find` se reemplaza por la ruta que tiene ahí.
 */
const CHANGES = [
  {
    // Las fuentes del PDF.
    file: /[\\/]packages[\\/]pdf[\\/]dist[\\/]theme\.js$/,
    find: /require\.resolve\('([^']+\.ttf)'\)/g,
    embed: (source, font) => createRequire(source).resolve(font),
  },
  {
    // Las tablas de Unicode de fontkit, con lo que PDFKit lee las fuentes.
    file: /[\\/]unicode-properties[\\/]binaryTrie\.node\.js$/,
    find: /new URL\('(\.\/data\.trie)', import\.meta\.url\)/g,
    embed: (source, name) => join(dirname(source), name),
  },
  {
    // Helvetica, que PDFKit carga al abrir cualquier documento. Un `require` a secas lo sigue Bun y la mete adentro; con
    // el de `createRequire`, la busca en el disco. Las demás fuentes estándar no se usan.
    file: /[\\/]pdfkit[\\/]js[\\/]pdfkit\.node\.mjs$/,
    find: /require\$1\('\.\/standard-fonts\/Helvetica\.cjs'\)/g,
    code: "require('./standard-fonts/Helvetica.cjs')",
  },
  {
    file: /[\\/]dist[\\/]services[\\/]pdf[\\/]pdf-renderer\.js$/,
    find: /createRequire\(import\.meta\.url\)\('(@arcli\/pdf\/package\.json)'\)/g,
    embed: (source, name) => createRequire(source).resolve(name),
    type: 'json',
  },
  {
    // Los íconos del acceso directo: la carpeta entera entra con `assets`.
    file: /[\\/]desktop-shortcut[\\/]installer\.js$/,
    find: /fileURLToPath\(new URL\('[./]+assets\/acceso-directo\/', import\.meta\.url\)\)/g,
    code: "join(import.meta.dir, 'acceso-directo')",
  },
  {
    // En Bun, `process.rawListeners` no dice cuáles se registraron con `once`: al apartarlos y reponerlos mientras se
    // emite (`takeOverSignals`, en src/cli/interruption.ts), este quedaba para siempre, y Ctrl+C no cortaba.
    file: /[\\/]when-exit[\\/]dist[\\/]node[\\/]interceptor\.js$/,
    find: /process\.once\(signal, \(\) => this\.exit\(signal\)\);/g,
    code: `const onSignal = () => { process.off(signal, onSignal); this.exit(signal); };
process.on(signal, onSignal);`,
  },
];

const applied = new Set();
const applyChanges = {
  name: 'cambios-del-programa',
  setup(build) {
    for (const change of CHANGES) {
      build.onLoad({ filter: change.file }, ({ path }) => {
        let imports = '';
        let count = 0;
        const code = readFileSync(path, 'utf8').replace(change.find, (_match, found) => {
          applied.add(change);

          if (change.code) {
            return change.code;
          }

          const name = `archivoAdentro${count++}`;

          imports += importAs(name, change.embed(path, found), change.type);

          return name;
        });

        return { contents: imports + code, loader: 'js' };
      });
    }
  },
};

const result = await Bun.build({
  // El código ya compilado: arranca en la tercera parte del tiempo, por unos 14 MB más.
  bytecode: true,
  compile: {
    assets: [icons],
    // Como con Node: ARCLI no lee el `.env` ni la config de Bun de la carpeta donde se lo corre.
    autoloadBunfig: false,
    autoloadDotenv: false,
    outfile: PROGRAM,
    // Saca de Bun lo que ARCLI no usa: unos 65 MB menos. Bun lo da por experimental.
    trim: true,
    windows: {
      description,
      icon: join(icons, 'arcli.ico'),
      publisher: author,
      title: 'ARCLI',
      version: `${version}.0`,
    },
  },
  // En Bun, `import.meta.env` son las variables de entorno: un `MODE=test` de quien lo usa cortaría ARCLI (data-directory).
  define: { 'import.meta.env': 'undefined' },
  entrypoints: [join(ROOT, 'dist', 'cli', 'index.js')],
  format: 'esm',
  plugins: [applyChanges],
});

result.logs.forEach((log) => console.warn(String(log)));

// Si el código cambia y ya no está lo que había que cambiar, se corta acá y no al dibujar un PDF.
const missed = CHANGES.filter((change) => !applied.has(change));

if (missed.length > 0) {
  throw new Error(`No se encontró qué cambiar en ${missed.map(({ file }) => file).join(', ')}: revisá CHANGES.`);
}

console.log(`${PROGRAM} (${(statSync(PROGRAM).size / 1024 ** 2).toFixed(0)} MB)`);
