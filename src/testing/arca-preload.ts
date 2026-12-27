import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ARCA_HOSTS, type ArcaServer } from './arca-server';

/** La hora a la que arranca el proceso (un ISO), para lo que depende de la hora. Sin definir, la de verdad. */
export const START_TIME_VARIABLE = 'ARCLI_E2E_HORA';

/**
 * Para los procesos que lanza un test (`node --import <esto>`): lo que le piden a ARCA va al servidor local, y lo demas
 * falla y queda escrito en `red.txt`. Lo que hace `redirectNetwork` (arca-server.ts) en el proceso del test.
 */
export function writeArcaPreload(directory: string, { cert, port }: Pick<ArcaServer, 'cert' | 'port'>): string {
  const path = join(directory, 'arca.mjs');

  writeFileSync(
    path,
    `import { appendFileSync } from 'node:fs';
import dns from 'node:dns';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';

const block = (target) => {
  appendFileSync(${JSON.stringify(join(directory, 'red.txt'))}, target + '\\n');
  throw new Error('Este test no puede usar la red: ' + target);
};
const { connect } = net.Socket.prototype;

net.Socket.prototype.connect = function (...args) {
  const flat = args.flat();
  const options = flat.find((arg) => typeof arg === 'object' && arg !== null);
  const done = flat.find((arg) => typeof arg === 'function');

  return ${JSON.stringify(ARCA_HOSTS)}.includes(options?.host)
    ? connect.call(this, { host: '127.0.0.1', port: ${port} }, done)
    : block(options?.host + ':' + options?.port);
};
dns.lookup = (host) => block('dns ' + host);
const start = process.env[${JSON.stringify(START_TIME_VARIABLE)}];

if (start) {
  const RealDate = Date;
  const shift = RealDate.parse(start) - RealDate.now();

  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length > 0 ? args : [RealDate.now() + shift]));
    }
    static now() {
      return RealDate.now() + shift;
    }
  };
}
https.globalAgent.options.ca = ${JSON.stringify(cert)};
syncBuiltinESMExports();
`,
  );

  return pathToFileURL(path).href;
}
