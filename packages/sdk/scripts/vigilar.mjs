#!/usr/bin/env node
// Compara los WSDL que publica ARCA, en los dos entornos, con los guardados. Son públicos: no usa certificado.
// Sale con 1 si algo cambió (salvo con --guardar), o si no contestó ningún servicio. Que falte uno se dice, pero no es un cambio.
//
// Uso: bun run --filter @arcli/sdk vigilar [--guardar] [servicio…]
// Con --guardar deja en el repo los que cambiaron y los que faltan; después van `generar` y los tests.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { readWsdl } from '../dist/arca/services/wsdl.js';
import { parseXml } from '../dist/arca/transport/xml-reader.js';

import { check } from './compare.mjs';
import { withImports } from './imports.mjs';
import { SERVICES } from './services.mjs';

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { guardar: { default: false, type: 'boolean' } },
});
const unknown = positionals.filter((name) => !Object.hasOwn(SERVICES, name));

if (unknown.length > 0) throw new Error(`${unknown.join(', ')} no está en scripts/services.mjs.`);

const services = positionals.length > 0 ? positionals : Object.keys(SERVICES);
const RETRY_MS = [2000, 10_000];

const download = (url) =>
  new Promise((resolve, reject) => {
    // Sin DHE en el servidor que negocia una clave débil, como hace el SDK.
    const ciphers = new URL(url).hostname === 'servicios1.afip.gov.ar' ? { ciphers: 'DEFAULT:!DHE' } : {};
    const request = get(url, { ...ciphers, agent: false, signal: AbortSignal.timeout(30_000) }, (response) => {
      const chunks = [];

      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () =>
        response.statusCode === 200 ? resolve(Buffer.concat(chunks)) : reject(new Error(`HTTP ${response.statusCode}`)),
      );
    });

    request.on('error', reject);
  });

async function look(service, environment) {
  const { brokenTypes, publishedIn, url } = SERVICES[service];
  const path = fileURLToPath(new URL(`../src/arca/services/${service}/wsdl/${environment}.wsdl`, import.meta.url));
  let result;

  for (const pause of [0, ...RETRY_MS]) {
    await wait(pause);

    try {
      const address = `${url[environment]}?wsdl`;
      const text = async (target) => (await download(target)).toString('utf8');
      const published = await withImports(await text(address), address, text);

      if (existsSync(path)) {
        result = check({
          broken: brokenTypes === environment,
          parseXml,
          published,
          readWsdl,
          saved: readFileSync(path, 'utf8'),
        });
      } else {
        // Uno nuevo: antes de guardarlo, que se pueda leer.
        const { operations } = readWsdl(parseXml(published));

        result = {
          cambios: [
            publishedIn && publishedIn !== environment
              ? 'ARCA ahora lo publica también acá: guardalo y sacale `publishedIn` en scripts/services.mjs.'
              : `Es nuevo, con ${Object.keys(operations).length} operaciones.`,
          ],
        };
      }

      if (flags.guardar && result.cambios?.length > 0) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, published);
      }
    } catch (error) {
      if (publishedIn && publishedIn !== environment) return { environment, esperado: true, service };

      result = { sinRespuesta: error.code ?? error.message };
    }

    if (!result.sinRespuesta) break;
  }

  return { environment, service, ...result };
}

const results = (
  await Promise.all(services.flatMap((service) => ['testing', 'produccion'].map((entry) => look(service, entry))))
).filter(({ esperado }) => !esperado);
const changed = results.filter(({ cambios }) => cambios?.length > 0);
const silent = results.filter(({ sinRespuesta }) => sinRespuesta);
const lines = [
  ...changed.flatMap(({ cambios, environment, service }) => [
    `### ${service}, ${environment}`,
    '',
    ...cambios.map((change) => `- ${change}`),
    '',
  ]),
  ...(silent.length > 0 ? ['### Sin controlar', ''] : []),
  ...silent.map(({ environment, service, sinRespuesta }) => `- ${service}, ${environment}: ${sinRespuesta}`),
  ...(silent.length > 0 ? [''] : []),
  `${results.length - silent.length} de ${results.length} WSDL controlados, ${changed.length} con cambios.`,
];

console.log(lines.join('\n'));

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);

// Con --guardar, los cambios ya quedaron en el repo: falla solo si algo no se pudo bajar.
process.exitCode = (flags.guardar ? silent.length > 0 : changed.length > 0) || silent.length === results.length ? 1 : 0;
