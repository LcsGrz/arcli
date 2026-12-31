// Abre el asistente del programa armado en una terminal de verdad (ConPTY en Windows) y lo cierra con Esc. Corre con
// Bun, que trae la terminal: es parte de `bun run programa:probar`.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { clearTimeout, setTimeout } from 'node:timers';
import { stripVTControlCharacters } from 'node:util';

import { PROGRAM } from './rutas.mjs';

const ESC = '\u001B';
const TIMEOUT_MS = 60_000;
/** Lo que se espera ver, en orden, y la tecla que sigue. Sin config, primero ofrece configurar. */
const STEPS = [
  ['¿La hacemos ahora, paso a paso?', ESC],
  ['¿Qué querés hacer?', ESC],
  ['¡Hasta la próxima!', undefined],
];

const directory = mkdtempSync(join(tmpdir(), 'arcli-terminal-'));
const steps = [...STEPS];
const decoder = new StringDecoder('utf8');
let output = '';

const child = Bun.spawn([PROGRAM], {
  env: {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    HOME: directory,
    // Sin nadie escuchando ahí: el asistente abre igual, y no consulta nada afuera.
    HTTPS_PROXY: 'http://127.0.0.1:9',
    USERPROFILE: directory,
  },
  terminal: {
    cols: 120,
    data(terminal, chunk) {
      output += stripVTControlCharacters(decoder.write(Buffer.from(chunk)));

      const [[text, key] = []] = steps;

      if (text && output.includes(text)) {
        steps.shift();
        output = '';

        // Un Esc suelto recién cuenta cuando la pregunta ya escucha el teclado.
        if (key) {
          setTimeout(() => terminal.write(key), 300);
        }
      }
    },
    rows: 50,
  },
});
const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
const code = await child.exited;

clearTimeout(timer);
rmSync(directory, { force: true, recursive: true });

if (code !== 0 || steps.length > 0) {
  console.error(
    `El asistente no se abrió y cerró bien (código ${code}). Faltó ver: ${JSON.stringify(steps)}\n${output}`,
  );
  process.exit(1);
}

console.log('El asistente se abre y se cierra en una terminal.');
