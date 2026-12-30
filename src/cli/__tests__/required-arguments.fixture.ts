import type { Command } from 'commander';
import { fileURLToPath } from 'node:url';

import { at } from '../../testing/indices';

const ANY_FILE = fileURLToPath(import.meta.url);

/** Lo obligatorio de cada comando, para que el único problema sea el que mira el test. */
const REQUIRED_ARGUMENTS: Readonly<Record<string, readonly string[]>> = {
  '__mirar-programado': ['fc', '--programar', '1/12/2099'],
  'programadas __mirar-edicion': ['0f8fad5b'],
  'certificado importar': [ANY_FILE],
  'clientes editar': ['acme'],
  'clientes eliminar': ['acme', '--confirmar'],
  'clientes ver': ['acme'],
  'comprobantes importar': [ANY_FILE],
  'emisores agregar': ['30709965812'],
  'emisores alias': ['30709965812', '--sin-alias'],
  'emisores eliminar': ['30709965812', '--conservar-datos'],
  'emisores usar': ['30709965812'],
  'config agregar cuenta': ['0110599520000012345678'],
  'config eliminar': ['puntoVenta'],
  'config establecer': ['puntoVenta', '3'],
  // Los argumentos son opcionales (va `--qr` o los datos), pero sin ellos corta antes la validación.
  constatar: ['fb', '3-1', '--emisor', '30709965812', '-f', '1/11/2026', '-m', '1', '--cae', '76463926585341'],
  consultar: ['fc', '1'],
  'datos restaurar': ['ultima'],
  'email enviar': ['fc', '1', '--email', 'ana@ficticia.test'],
  'fce obligado': ['20123456786'],
  'fce-obligado': ['20123456786'],
  'items agregar': ['remera', '--precio', '100'],
  'items aumentar': ['10'],
  'items editar': ['remera', '--precio', '100'],
  'items eliminar': ['remera', '--confirmar'],
  'items reducir': ['10'],
  'items ver': ['remera'],
  padron: ['20123456786'],
  // Sin tabla, lista las que hay: no usa el entorno.
  parametros: ['comprobantes'],
  'pendientes descartar': ['1a2b3c4d', '--confirmar'],
  'pendientes reintentar': ['1a2b3c4d'],
  'programadas activar': ['--confirmar'],
  'programadas cancelar': ['1a2b3c4d', '--confirmar'],
  'programadas editar': ['1a2b3c4d', '--monto', '1800', '--emitir'],
  'programadas ver': ['1a2b3c4d'],
  'pdf generar': ['fc', '1'],
  'temas probar': ['dracula'],
  'temas usar': ['dracula'],
  ultimos: ['fc'],
  whatsapp: ['fc', '1'],
};

/** Las formas de correr un comando con lo obligatorio: una por letra en las familias (`factura a`, `factura b`…). */
export function commandVariants(command: Command, path: string): ReadonlyArray<readonly string[]> {
  const required = command.registeredArguments.filter((argument) => argument.required);

  if (required.length === 1 && at(required, 0).name() === 'letra') {
    return ['a', 'b', 'c', 'e']
      .filter((name) => name !== 'e' || /^(factura|nota-credito|nota-debito)$/.test(path))
      .map((name) => [name]);
  }

  const args = REQUIRED_ARGUMENTS[path] ?? [];

  if (args.length < required.length) {
    throw new Error(`Faltan los argumentos de \`${path}\` en REQUIRED_ARGUMENTS.`);
  }

  return [args];
}
