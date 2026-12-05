import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ARCA_HOSTS, type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';

/**
 * Tests primero de CLIENTES-1 PR 3 (docs/backlog/diseno-clientes-1-3.md, "Tests y PR"): el `arcli` compilado contra el
 * ARCA falso, con clientes.db y comprobantes.db de verdad en una carpeta temporal. Se guarda un cliente con
 * `clientes agregar --sin-padron` y se le factura con `--cliente`. Nada sale a la red. Todos los datos son ficticios.
 */
const CLI = resolve('dist/cli/index.js');
const HANG_MS = 60_000;
/** El CUIT emisor y el del cliente, ficticios y con dígito verificador válido. */
const CUIT = '20123456786';
const CLIENT_CUIT = '30712222227';

let directory = '';
let server: ArcaServer;

const file = (...parts: string[]): string => join(directory, ...parts);

/** La red de ARCA al servidor local, y nada más. */
function preload(): string {
  writeFileSync(
    file('arca.mjs'),
    `import { appendFileSync } from 'node:fs';
     import dns from 'node:dns';
     import https from 'node:https';
     import { syncBuiltinESMExports } from 'node:module';
     import net from 'node:net';
     const block = (target) => {
       appendFileSync(${JSON.stringify(file('red.txt'))}, target + '\\n');
       throw new Error('Este test no puede usar la red: ' + target);
     };
     const { connect } = net.Socket.prototype;
     net.Socket.prototype.connect = function (...args) {
       const flat = args.flat();
       const options = flat.find((arg) => typeof arg === 'object' && arg !== null);
       const done = flat.find((arg) => typeof arg === 'function');
       return ${JSON.stringify(ARCA_HOSTS)}.includes(options?.host)
         ? connect.call(this, { host: '127.0.0.1', port: ${server.port} }, done)
         : block(options?.host + ':' + options?.port);
     };
     dns.lookup = (host) => block('dns ' + host);
     https.globalAgent.options.ca = ${JSON.stringify(server.cert)};
     syncBuiltinESMExports();`,
  );

  return pathToFileURL(file('arca.mjs')).href;
}

interface Result {
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

async function run(...args: readonly string[]): Promise<Result> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const child = spawn(process.execPath, ['--import', preload(), CLI, ...args, '--json'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = { stderr: '', stdout: '' };

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const timer = setTimeout(() => child.kill('SIGKILL'), HANG_MS);
  const [code] = (await once(child, 'close')) as [number | null];

  clearTimeout(timer);
  expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

  return { code, ...read };
}

function json<T = Record<string, unknown>>(result: Result): T {
  expect(result.code, result.stderr).toBe(0);

  return JSON.parse(result.stdout) as T;
}

/** `cliente_id` de lo guardado en comprobantes.db de testing, por tipo y número. */
function savedClientIds(): Array<{ readonly cliente_id: string | null; readonly numero: number }> {
  const database = new DatabaseSync(file('datos', CUIT, 'testing', 'comprobantes.db'), { readOnly: true });

  try {
    return database.prepare('SELECT numero, cliente_id FROM comprobantes ORDER BY tipo_arca, numero').all() as never;
  } finally {
    database.close();
  }
}

/** Lo que llegó a ARCA en cada pedido de esa operación. */
const bodies = (operation: string) =>
  server.requests.filter((request) => request.operation === operation).map(({ body }) => body);

/** El ARCA falso no informa cotización: la E va en pesos. */
const FE_AMOUNT = ['-m', '1500', '--item', 'Servicios|1|1500', '--moneda', 'PES'];

const addAcme = async () =>
  json<{ readonly id: string }>(
    await run(
      ...['clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'ACME S.A.', '--alias', 'acme'],
      ...['--ir-ri', '--domicilio', 'Calle Falsa 123', '--sin-padron'],
    ),
  );

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `yarn build` antes de `yarn test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-e2e-facturar-cliente-'));
  server = await startArcaServer({ redirect: false });
  writeFileSync(file('cert.pem'), server.cert);
  writeFileSync(file('key.pem'), server.key);
  writeFileSync(
    file('config.json'),
    JSON.stringify({
      cert: { testing: file('cert.pem') },
      consultarPadron: false,
      cuit: CUIT,
      exportacion: { actividad: 620100 },
      key: { testing: file('key.pem') },
      pdf: 'nunca',
      puntoVentaPorDefecto: 3,
    }),
  );
});

afterEach(async () => {
  await server.stop();
  rmSync(directory, { force: true, recursive: true });
});

describe('facturar a un cliente guardado con el CLI compilado (CLIENTES-1 PR 3)', () => {
  // Vale hoy: guarda del arnés (el cliente se guarda y la factura sale con los flags expandidos).
  it('guarda: clientes agregar y fc con --cuit emiten contra el ARCA falso', async () => {
    await addAcme();

    expect(json(await run('fc', '-m', '1000', '--cs', '--cuit', CLIENT_CUIT, '--ir-ri', '--emitir'))).toMatchObject({
      cae: '75123456789012',
    });
    expect(bodies('FECAESolicitar').join('')).toContain(`<DocNro>${CLIENT_CUIT}</DocNro>`);
  });

  it('fc --cliente acme: ARCA recibe el CUIT, el JSON trae clienteGuardado y lo guardado, cliente_id', async () => {
    const { id } = await addAcme();
    const emitted = json(await run('fc', '--cliente', 'acme', '-m', '1000', '--cs', '--emitir'));

    expect(emitted).toMatchObject({ cae: '75123456789012', clienteGuardado: { alias: 'acme', id } });
    expect(bodies('FECAESolicitar').join('')).toContain(`<DocNro>${CLIENT_CUIT}</DocNro>`);
    expect(savedClientIds()).toEqual([{ cliente_id: id, numero: 42 }]);
    expect(json<{ ultimoUsoEl: string | null }>(await run('clientes', 'ver', 'acme')).ultimoUsoEl).not.toBeNull();
  });

  it('fe --cliente con un guardado del exterior: ARCA recibe sus datos y clientes ver lo muestra', async () => {
    const { id } = json<{ readonly id: string }>(
      await run(
        ...['clientes', 'agregar', '--nombre', 'Acme Inc.', '--alias', 'acme-us', '--domicilio', '1 Main St'],
        ...['--pais-destino', '212', '--id-impositivo', 'US-000-TEST', '--cuit-pais', '55000002126'],
      ),
    );
    const emitted = json(await run('fe', '--cliente', 'acme-us', ...FE_AMOUNT, '--emitir'));
    const sent = bodies('FEXAuthorize').join('');

    expect(emitted).toMatchObject({ clienteGuardado: { alias: 'acme-us', id } });
    expect(sent).toContain('<Cliente>Acme Inc.</Cliente>');
    expect(sent).toContain('<Id_impositivo>US-000-TEST</Id_impositivo>');
    expect(sent).toContain('<Domicilio_cliente>1 Main St</Domicilio_cliente>');
    expect(sent).toContain('<Dst_cmp>212</Dst_cmp>');
    expect(sent).toContain('<Cuit_pais_cliente>55000002126</Cuit_pais_cliente>');
    expect(
      json<{ ultimosComprobantes: unknown[] }>(await run('clientes', 'ver', 'acme-us')).ultimosComprobantes,
    ).toHaveLength(1);
  });

  it('fe --cliente con un nombre: emite como hoy, con el aviso de deprecado que nombra --receptor-nombre', async () => {
    const result = await run(
      ...['fe', '--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212'],
      ...FE_AMOUNT,
      '--emitir',
    );
    const emitted = json<{ readonly avisos: readonly string[] }>(result);

    expect(bodies('FEXAuthorize').join('')).toContain('<Cliente>ACME LLC</Cliente>');
    expect([...emitted.avisos, result.stderr].join('\n')).toContain('--receptor-nombre');
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 1 (PR 5): fc --guardar-cliente acme guarda el receptor, nuevo true, y lo vincula', async () => {
    const emitted = json<{ readonly clienteGuardado: { readonly id: string } }>(
      await run('fc', '--cuit', CLIENT_CUIT, '--ir-ri', '--guardar-cliente', 'acme', '-m', '1000', '--cs', '--emitir'),
    );
    const { id } = emitted.clienteGuardado;

    expect(emitted).toMatchObject({ cae: '75123456789012', clienteGuardado: { alias: 'acme', id, nuevo: true } });
    expect(bodies('FECAESolicitar').join('')).toContain(`<DocNro>${CLIENT_CUIT}</DocNro>`);
    expect(json<{ clientes: Array<Record<string, unknown>> }>(await run('clientes')).clientes).toEqual([
      expect.objectContaining({ alias: 'acme', id }),
    ]);
    expect(savedClientIds()).toEqual([{ cliente_id: id, numero: 42 }]);
  });

  it('un lote con un cliente que no está: BATCH_VALIDATION_ERROR y no emite ninguno', async () => {
    await addAcme();

    const item = { concepto: 'servicios', montoTotal: 1000 };

    writeFileSync(
      file('lote.json'),
      JSON.stringify([
        { ...item, cliente: 'acme' },
        { ...item, cliente: 'no-esta' },
      ]),
    );

    const result = await run('fc', '--cargar', file('lote.json'), '--emitir');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [{ codigo: 'CLIENT_NOT_FOUND', indice: 2 }] },
    });
    expect(server.count('FECAESolicitar')).toBe(0);
  });
});
