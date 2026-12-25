// El binario de ast-grep, sin el `postinstall` de @ast-grep/cli: ese script solo copia el ejecutable del paquete de la
// plataforma sobre el comando `ast-grep`, y Bun no lo corre porque el paquete no está en `trustedDependencies` (el CI
// instala con --ignore-scripts). El ejecutable ya viene en ese paquete, que es una dependencia opcional: se usa de ahí.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

/** Los paquetes que pueden traer el binario. En Linux el gestor instala solo el de la libc de la máquina. */
function platformPackages(platform, arch) {
  const suffixes = { darwin: [''], linux: ['-gnu', '-musl'], win32: ['-msvc'] }[platform] ?? [];

  return suffixes.map((suffix) => `@ast-grep/cli-${platform}-${arch}${suffix}`);
}

/** La ruta del ejecutable de esta plataforma. Falla si el paquete no está instalado. */
export function astGrepBinary({ platform = process.platform, arch = process.arch } = {}) {
  // Desde @ast-grep/cli, que es quien declara los paquetes de plataforma.
  const { resolve } = createRequire(require.resolve('@ast-grep/cli/package.json'));

  for (const name of platformPackages(platform, arch)) {
    try {
      return join(dirname(resolve(`${name}/package.json`)), platform === 'win32' ? 'ast-grep.exe' : 'ast-grep');
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }

  throw new Error(`No está instalado el binario de ast-grep para ${platform} ${arch}: corré \`bun install\`.`);
}

/** Corre ast-grep y devuelve `{ status, stdout }`. Con `inherit`, la salida va directo a la terminal. */
export function runAstGrep(args, { inherit = false } = {}) {
  const result = spawnSync(astGrepBinary(), args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;

  return { status: result.status ?? 1, stdout: result.stdout };
}
