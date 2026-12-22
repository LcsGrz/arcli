import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import { SENDING_EXPIRES_MS } from '../../../modules/pending/pending-times';
import { type ArcaLedger, LAST_NUMBER } from '../../../testing/arca-ledger';
import { pendingDatabaseFile, readPendingRows } from '../../../testing/pending-database';

import { arca, arcli, errorOf, FC, FE, location, startArcli, useArcliProcesses } from './arcli-process.fixture';

/**
 * Repetir una venta que se cortó después de que ARCA la recibió, con el `arcli` compilado y un proceso por comando: se
 * cuenta lo que autorizó ARCA (falso, que numera como el de verdad). Los casos, en repeated-sale.command.test.ts.
 */
useArcliProcesses();

const NEXT = LAST_NUMBER + 1;
const FAMILIES = [
  { args: FC, emission: 'FECAESolicitar', name: 'fc', query: 'FECompConsultar' },
  { args: FE, emission: 'FEXAuthorize', name: 'fe', query: 'FEXGetCMP' },
] as const;

type Family = (typeof FAMILIES)[number];

let ledger: ArcaLedger;

beforeEach(() => {
  ledger = arca().useLedger();
});

const authorizedNumbers = () => ledger.authorizations.map(({ number }) => number);
const rows = () => readPendingRows(location());
const emit = ({ args }: Family) => arcli(...args, '--emitir', '--json');

/** ARCA la autoriza y se corta la conexión, y tampoco contesta por su número: el proceso termina sin saber. */
async function cutByConnection(family: Family): Promise<void> {
  arca().respond((operation) =>
    operation === family.emission
      ? { corta: (voucher) => voucher }
      : operation === family.query
        ? { corta: () => undefined }
        : undefined,
  );

  const { stderr } = await emit(family);

  expect(errorOf(stderr).codigo).toBe('EMISSION_UNCERTAIN');
  arca().respond(() => undefined);
}

/** El proceso muere esperando la respuesta, y ARCA la autoriza igual. Pasan los minutos en que podía seguir vivo. */
async function cutByDeath(family: Family): Promise<void> {
  let received: () => void = () => undefined;
  let answer: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => (received = resolve));
  const demora = new Promise<void>((resolve) => (answer = resolve));

  arca().respond((operation) => {
    if (operation !== family.emission) {
      return undefined;
    }

    received();

    return { demora };
  });

  const { child, closed } = startArcli(...family.args, '--emitir', '--json');

  await Promise.race([
    arrived,
    closed.then(({ stderr }) => {
      throw new Error(`Terminó sin mandarla: ${stderr}`);
    }),
  ]);
  child.kill('SIGKILL');
  await closed;
  answer();
  await expect.poll(() => authorizedNumbers()).toEqual([NEXT]);
  arca().respond(() => undefined);
  expect(rows()).toMatchObject([{ estado: 'enviando', numero: NEXT }]);

  const database = new DatabaseSync(pendingDatabaseFile(location()));

  database
    .prepare('UPDATE pendientes SET enviado_el = ?')
    .run(new Date(Date.now() - SENDING_EXPIRES_MS - 1000).toISOString());
  database.close();
}

describe.each(FAMILIES)('$name', (family) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['se cortó la conexión', cutByConnection],
    ['murió el proceso', cutByDeath],
  ])('%s: repetirla no manda nada, y repetirla otra vez la emite', async (_name, cut) => {
    await cut(family);
    expect(authorizedNumbers()).toEqual([NEXT]);

    const [{ id } = { id: '' }] = rows();
    const repeated = await emit(family);
    const [{ cae } = { cae: '' }] = ledger.authorizations;

    expect(authorizedNumbers(), 'al repetirla').toEqual([NEXT]);
    expect([repeated.code, repeated.stdout], repeated.stderr).toEqual([1, '']);
    expect(errorOf(repeated.stderr)).toMatchObject({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: { cae, numero: NEXT, pendiente: id },
    });
    expect(rows()).toMatchObject([{ cae, estado: 'emitido', numero: NEXT }]);

    const again = await emit(family);

    expect(again.code, again.stderr).toBe(0);
    expect(authorizedNumbers(), 'al repetirla otra vez').toEqual([NEXT, NEXT + 1]);
    expect(JSON.parse(again.stdout)).toMatchObject({ numero: NEXT + 1 });
  });

  it('ARCA no la había recibido: repetirla ocupa el mismo número y sale una sola', async () => {
    arca().respond((operation) => (operation === family.emission ? { corta: () => undefined } : undefined));
    expect(errorOf((await emit(family)).stderr).codigo).toBe('EMISSION_UNCERTAIN');
    arca().respond(() => undefined);

    const repeated = await emit(family);

    expect(repeated.code, repeated.stderr).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(rows().filter(({ estado }) => estado === 'emitido')).toHaveLength(1);
  });
});
