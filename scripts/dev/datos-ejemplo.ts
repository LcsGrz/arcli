/**
 * `bun run datos:ejemplo` (TEST-26): siembra datos de ejemplo para mirar ARCLI con datos, en la carpeta de datos de la
 * config que se use: la de ARCLI_CONFIG_DIR si está, y si no la real de quien lo corre. Para el CUIT de la config:
 * clientes de prueba (alias y razón social con `t-`) y comprobantes de testing a su documento, con copias diarias y una
 * de antes de migrar. Nunca toca producción. Volver a correrlo no duplica nada. Solo desarrollo: no se publica.
 *
 *   ARCLI_CONFIG_DIR=$(mktemp -d) bun run dev config establecer cuit 20111111112
 *   ARCLI_CONFIG_DIR=<la misma> bun run datos:ejemplo
 *
 * Los datos salen de src/testing/example-data.ts, sobre la misma siembra que usan los tests.
 */
import { dataDirectory } from '../../src/cli/data-directory';
import { parseCuit } from '../../src/lib/identity/cuit';
import { IssuerConfigStore } from '../../src/modules/config/issuer-config-store';
import { openConfigFiles } from '../../src/services/files/config-files';
import { seedExampleData } from '../../src/testing/example-data';
import { localDataPathsFor } from '../../src/testing/local-data-seed';

const directory = dataDirectory();
// Con varios CUIT, el de ARCLI_EMISOR o el que está en uso. Solo se lee: abrir la config con ConfigService completa los defaults y lo escribiría.
const requested = process.env.ARCLI_EMISOR?.trim() || undefined;
const saved = new IssuerConfigStore(openConfigFiles(directory), { requested }).read().cuit;
const cuit = typeof saved === 'string' ? parseCuit(saved) : undefined;

if (!cuit?.ok) {
  console.error(
    `${cuit ? `El CUIT de la config no es válido: ${cuit.reason}.` : 'La config no tiene CUIT.'} Carpeta: ${directory}\n` +
      'Configuralo con `bun run dev config establecer cuit <CUIT>` (con el mismo ARCLI_CONFIG_DIR) y volvé a correr.',
  );
  process.exit(1);
}

const report = await seedExampleData(directory, cuit.value);
const { cuitFolder } = localDataPathsFor(directory, cuit.value);
const list = (aliases: readonly string[]) => aliases.join(', ');
const lines = [
  `Datos de ejemplo para el CUIT ${cuit.value} en ${cuitFolder} (solo testing):`,
  `- Clientes nuevos: ${report.clients.added.length > 0 ? list(report.clients.added) : 'ninguno'}`,
  ...(report.clients.existing.length > 0 ? [`- Clientes que ya estaban: ${list(report.clients.existing)}`] : []),
  `- Comprobantes de testing nuevos: ${String(report.vouchers.added)}; ya estaban: ${String(report.vouchers.existing)}`,
  `- Copia de antes de migrar (${report.migrationCopy.name}): ${
    { copied: 'creada', existing: 'ya estaba', missing: 'no se hizo, falta la copia diaria del 26/11' }[
      report.migrationCopy.result
    ]
  }`,
  `- Copias de comprobantes de testing: ${list(report.copies.vouchers)}`,
  `- Copias de clientes: ${list(report.copies.clients)}`,
  'Miralas con `arcli datos copias --testing` y `arcli datos copias --clientes` (con el mismo ARCLI_CONFIG_DIR).',
];
const nothingNew =
  report.clients.added.length === 0 && report.vouchers.added === 0 && report.migrationCopy.result !== 'copied';

console.log([...lines, ...(nothingNew ? ['Ya estaban todos: no se sembró nada.'] : [])].join('\n'));
