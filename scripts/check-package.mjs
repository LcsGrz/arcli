// Instala `arcli` y `@arcli/pdf` como lo haria alguien desde npm, dibuja un PDF y corre `arcli --version` y `--ayuda`.
// Atrapa lo que los tests no ven: archivos que faltan en `files`, imports rotos por fix-esm-extensions.mjs, una version
// desalineada o un paquete que solo anda dentro del workspace.
//
// Uso: node scripts/check-package.mjs [arcli-x.y.z.tgz arcli-pdf-x.y.z.tgz]. Sin argumentos empaqueta los `dist` (hay
// que correr el build antes).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { npm } from './npm.mjs';

const isWindows = process.platform === 'win32';
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const { version } = readJson(resolve('package.json'));
const workDirectory = mkdtempSync(join(tmpdir(), 'arcli-package-check-'));
const configDirectory = join(workDirectory, 'config');

function run([command, args], options = {}) {
  // En Windows npm y el bin instalado son .cmd y necesitan shell; con shell, una ruta con espacios va entre comillas.
  const shell = isWindows && /\.cmd$/i.test(command);
  const result = spawnSync(shell ? `"${command}"` : command, args, {
    encoding: 'utf8',
    env: { ...process.env, ARCLI_CONFIG_DIR: configDirectory, NO_UPDATE_NOTIFIER: '1' },
    shell,
    cwd: workDirectory,
    ...options,
  });

  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} salio con ${result.status ?? result.error?.message}\n${result.stdout}${result.stderr}`,
    );
  }

  return result.stdout;
}

function pack(directory) {
  // --ignore-scripts: el prepack haria otro build; aca se prueba el que ya esta.
  const output = JSON.parse(
    run(npm(['pack', resolve(directory), '--ignore-scripts', '--json', '--pack-destination', workDirectory])),
  );
  // npm 11 devuelve una lista; npm 12, un objeto por nombre de paquete.
  const [packed] = Array.isArray(output) ? output : Object.values(output);

  return join(workDirectory, packed.filename);
}

/** Una Factura C ficticia, dibujada por el adaptador de ARCLI instalado con el `@arcli/pdf` instalado. */
const DRAW_PDF = `
import { writeFileSync } from 'node:fs';
import { pdfRenderer } from './node_modules/arcli/dist/services/pdf/pdf-renderer.js';

const { bytes, missingCharacters } = await pdfRenderer.render(
  {
    cae: '86451064378488', caeFechaVencimiento: '20261118', cbteDesde: 118, cbteFecha: '20261108', cbteHasta: 118,
    cbteLetra: 'C', cbteTipo: 11, concepto: 1, importeIva: 0, importeNetoGravado: 15000, importeTotal: 15000,
    puntoVenta: 3,
    emisor: {
      condicionIva: 'Responsable Monotributo', cuit: '20111111112', domicilioComercial: 'Calle Falsa 123, CABA',
      fechaInicioActividades: '20200301', iibb: 'Exento', razonSocial: 'Ana Gómez',
    },
    items: [
      { cantidad: 1, descripcion: 'Diseño & programación', precioUnitario: 15000, subtotal: 15000, unidadMedida: 'u' },
    ],
    receptor: { condicionIva: 'Consumidor Final', documentoNro: '0', documentoTipo: 'DNI', razonSocial: 'Consumidor Final' },
  },
  {},
);
if (missingCharacters.length > 0) throw new Error('Faltan caracteres en la fuente.');
writeFileSync('factura.pdf', bytes);
`;

try {
  const [arcliTarball, pdfTarball] =
    process.argv.length > 2 ? process.argv.slice(2).map((path) => resolve(path)) : [pack('.'), pack('packages/pdf')];

  if (!pdfTarball) {
    throw new Error('Van los dos paquetes: arcli-x.y.z.tgz y arcli-pdf-x.y.z.tgz.');
  }

  const prefix = join(workDirectory, 'instalacion');
  const installed = join(prefix, 'node_modules');

  mkdirSync(prefix);
  run(
    npm(['install', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', '--', arcliTarball, pdfTarball]),
  );

  // La version del .tgz tiene que ser la que pide arcli: si no, npm instalaria otra copia, bajada del registro. Y en
  // npm no existe `workspace:`: con ese rango, instalar arcli falla.
  const wanted = readJson(join(installed, 'arcli', 'package.json')).dependencies['@arcli/pdf'];
  const packed = readJson(join(installed, '@arcli', 'pdf', 'package.json')).version;

  if (wanted !== packed) {
    throw new Error(`arcli pide @arcli/pdf "${wanted}" y packages/pdf es ${packed}: poné esa versión en package.json.`);
  }

  writeFileSync(join(prefix, 'dibujar.mjs'), DRAW_PDF);
  run([process.execPath, ['dibujar.mjs']], { cwd: prefix });

  if (!readFileSync(join(prefix, 'factura.pdf')).subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new Error('El PDF de ejemplo no es un PDF.');
  }

  // Lo que sigue corre sin el paquete del PDF: ARCLI lo carga recien al dibujar, asi no frena el arranque.
  rmSync(join(installed, '@arcli', 'pdf'), { recursive: true });

  const bin = join(installed, '.bin', isWindows ? 'arcli.cmd' : 'arcli');
  const reported = run([bin, ['--version']]).trim();

  if (!reported.includes(version)) {
    throw new Error(`arcli --version dice "${reported}" y package.json, ${version}: falta subir src/cli/version.ts.`);
  }

  run([bin, ['--ayuda']]);
  run([bin, ['config', '--json']]);

  for (const icon of ['arcli.icns', 'arcli.ico', 'arcli.png']) {
    if (!existsSync(join(installed, 'arcli', 'assets', 'acceso-directo', icon))) {
      throw new Error(`Falta el ícono ${icon} en el paquete: revisá \`files\` en package.json.`);
    }
  }

  console.log(`Paquetes ok: arcli ${version} y @arcli/pdf ${packed} se instalan, arrancan y dibujan un PDF.`);
} finally {
  rmSync(workDirectory, { force: true, maxRetries: 10, recursive: true, retryDelay: 100 });
}
