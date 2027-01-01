import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Los dos puntos de una pregunta donde se escribe los pone `textQuestion` (prompts.ts): quien pregunta pasa solo el
 * texto. Este test recorre el asistente y los comandos buscando un texto que termine en ":" a mano.
 */
const ROOT = join(__dirname, '../..');
const FOLDERS = ['interactive', 'commands'];

// Lo que termina en ":" y no es una pregunta donde se escribe: listas para elegir (que no pasan por `textQuestion`) y
// textos de la pantalla. Una pregunta de texto nueva no se suma acá.
const ALLOWED = [
  'Alícuota de IVA',
  'Alícuota ${index + 1}:',
  'Condición frente al IVA',
  "'Documento del consumidor final:'",
  "'Esto equivale a:'",
  "'Este quedó sin guardar:'",
  "'Filtrar:'",
  "'habitual:'",
  "'Idioma del comprobante:'",
  "'Incoterm:'",
  'Ítem ${position}:',
  "'Lote:'",
  "'Modalidad de transferencia:'",
  "'Moneda del comprobante:'",
  "'Moneda del precio:'",
  "'Período del servicio:'",
  "'Sugerencia:'",
  "'Unidad:'",
  '`${field.label}:`',
  '`${message}:`',
  'volvé a abrir ARCLI:',
  "includes(':')",
  "indexOf(':')",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path);
    }

    return entry.name.endsWith('.ts') && entry.name !== 'text-question.ts' ? [path] : [];
  });
}

describe('dos puntos de las preguntas del asistente', () => {
  it('ninguna pregunta donde se escribe los trae a mano: los pone textQuestion', () => {
    const written = FOLDERS.flatMap((folder) => sourceFiles(join(ROOT, folder))).flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
        // El final de un texto entre comillas: ":" y la comilla que cierra.
        .filter((line) => /:['`](?=\s*(?:[,;)\]}?]|:\s|$))/.test(line))
        .filter((line) => !ALLOWED.some((text) => line.includes(text)))
        .map((line) => `${relative(ROOT, path)}: ${line.trim()}`),
    );

    expect(written).toEqual([]);
  });
});
