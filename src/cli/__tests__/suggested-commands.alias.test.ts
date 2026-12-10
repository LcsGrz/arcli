import { describe, expect, it } from 'vitest';

import { serializeError } from '../../lib/errors/serialize-error';
import { resolveBillingInputPlan } from '../../modules/billing/billing.input-plan';
import { lookupBillingSavedClients, savedConditionDoesNotFit } from '../../modules/billing/billing.saved-client';
import type { VoucherShortcut } from '../../modules/billing/billing.types';
import { companyClient, foreignClient, personClient } from '../../modules/clients/__tests__/client-store.fixtures';
import { findClient } from '../../modules/clients/client-actions';
import { completeClientFromPadron } from '../../modules/clients/client-padron';
import { commandSafeAlias } from '../../modules/clients/client-rules';
import type { ClientData, StoredClient } from '../../modules/clients/client-store';
import { describeEmittedClientSave } from '../../modules/clients/client-warnings.presenter';
import { addBankAccount, type BankAccount, saveBankAccount } from '../../modules/config/bank-accounts';
import { resolveExportInput } from '../../modules/export/export.input';
import { lookupExportSavedClient } from '../../modules/export/export.saved-client';
import { savedClientWithoutInvoice } from '../../modules/interactive/saved-client-choice';
import { memoryClientStore } from '../../testing/client-stores';
import { splitCommand } from '../interactive/__tests__/equivalent-command.parse';

/**
 * Los comandos que ARCLI sugiere con un alias adentro (de un cliente o de una cuenta bancaria): con espacios, el alias
 * va entre comillas y el comando se pega tal cual, en bash, zsh, fish y PowerShell; sin espacios, no cambian. El
 * comando equivalente del asistente se prueba en `equivalent-command.habitual.test.ts` y el menú Clientes en
 * `saved-clients.sheet.test.ts`.
 */

const NOW = new Date('2026-11-11T15:00:00Z');
const SPACED = 'panaderia centro';
const PLAIN = 'acme';

function stored(data: ClientData): StoredClient {
  return { ...data, createdAt: '2026-12-01', id: 'b5e1c0de-0000-4000-8000-000000000001', updatedAt: '2026-12-01' };
}

async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return String(serializeError(error).sugerencia);
  }

  throw new Error('no falló');
}

async function billingFailure(client: ClientData, shortcut: VoucherShortcut): Promise<string> {
  const store = memoryClientStore([client]);
  const allFlags = { cliente: client.alias, concepto: 'servicios', montoTotal: 1000 };
  const savedClients = await lookupBillingSavedClients({
    find: (ref) => findClient(store, ref),
    flags: allFlags,
    padron: false,
    source: undefined,
  });

  return failureOf(async () =>
    resolveBillingInputPlan({ defaults: {}, flags: allFlags, now: NOW, savedClients, shortcut }),
  );
}

async function exportFailure(client: ClientData): Promise<string> {
  const store = memoryClientStore([client]);
  const flags = { cliente: client.alias };
  const savedClient = await lookupExportSavedClient({ find: (ref) => findClient(store, ref), flags });

  return failureOf(async () => resolveExportInput({ flags, now: NOW, savedClient }));
}

const bank = (nombre: string): BankAccount => ({ cbu: '0110599520000012345678', nombre });
const OTHER_CBU = '0170099220000067797370';
/** Una cuenta guardada, predeterminada. */
const savedAccount = (nombre: string) => ({ cbu: bank(nombre).cbu, cuentas: [bank(nombre)] });

/** Cada lugar: el texto con el alias dado, y el comando que se espera sin espacios (lo de antes). */
const PLACES: ReadonlyArray<readonly [string, (alias: string) => Promise<string> | string, string]> = [
  [
    'ya es tu cliente (al guardar el receptor)',
    (alias) =>
      describeEmittedClientSave({ result: { client: stored(companyClient({ alias })), kind: 'already-saved' } })
        .warnings[0]!,
    '`arcli clientes editar acme`',
  ],
  [
    'el padrón falló al agregar',
    async (alias) =>
      (
        await completeClientFromPadron(companyClient({ alias }), {
          clock: { now: () => NOW },
          enabled: true,
          environment: 'produccion',
          gateway: () => {
            throw new Error('connect ETIMEDOUT');
          },
        })
      ).warnings[0]!,
    '`arcli clientes editar acme --padron`',
  ],
  [
    'sin documento, en el asistente',
    (alias) =>
      savedClientWithoutInvoice(
        stored(personClient({ alias, condicionIva: 4, numeroDocumento: undefined, tipoDocumento: undefined })),
      )!.suggestion,
    '`arcli clientes editar acme`',
  ],
  ['del exterior en fc', (alias) => billingFailure(foreignClient({ alias }), 'fc'), '`arcli fe --cliente acme`'],
  [
    'sin CUIT en una A',
    (alias) => billingFailure(personClient({ alias, condicionIva: 1 }), 'fa'),
    '`arcli clientes editar acme --cuit <numero>`',
  ],
  [
    'la condición no va en la letra',
    (alias) => savedConditionDoesNotFit(stored(personClient({ alias, condicionIva: 5 })), 'fa').suggestion,
    '`arcli fb --cliente acme`',
  ],
  ['con documento en la E', (alias) => exportFailure(companyClient({ alias })), '`arcli fc --cliente acme`'],
  [
    'la cuenta predeterminada cambió',
    (alias) => addBankAccount(savedAccount(alias), { cbu: OTHER_CBU, predeterminada: true }).warnings[0]!,
    '`arcli config establecer cuenta acme`',
  ],
  [
    'un CBU que ya está guardado',
    (alias) => failureOf(async () => addBankAccount(savedAccount(alias), { cbu: bank(alias).cbu })),
    '`arcli config establecer cuenta acme`',
  ],
];

/** Los comandos del texto (entre backticks) que llevan el alias. */
function commandsWith(text: string, alias: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1]!)
    .filter((code) => code.includes(alias.split(' ')[0]!));
}

describe('un alias con espacios en un comando sugerido', () => {
  it.each(PLACES)('%s: va entre comillas y se pega tal cual', async (_place, textFor) => {
    const commands = commandsWith(await textFor(SPACED), SPACED);

    expect(commands.length).toBeGreaterThan(0);

    for (const command of commands) {
      expect(command).toContain(`'${SPACED}'`);

      for (const platform of ['linux', 'win32'] as const) {
        expect(splitCommand(command, platform)).toContain(SPACED);
      }
    }
  });

  it.each(PLACES)('%s: sin espacios, el comando no cambia', async (_place, textFor, expected) => {
    expect(await textFor(PLAIN)).toContain(expected);
  });

  it('un alias con comilla simple (cada shell la escapa distinto) no va en el comando: va el documento', () => {
    expect(commandSafeAlias("lo de o'brien")).toBeUndefined();
    expect(
      describeEmittedClientSave({
        result: { client: stored(companyClient({ alias: "lo de o'brien" })), kind: 'already-saved' },
      }).warnings[0],
    ).toContain('`arcli clientes editar 30711111111`');
  });

  it('una cuenta con comilla simple en el nombre: el comando dice <nombre>, no el CBU (le borraría el alias)', () => {
    const [warning] = addBankAccount(savedAccount("la d'ana"), { cbu: OTHER_CBU, predeterminada: true }).warnings;

    expect(warning).toContain("la d'ana sigue guardada");
    expect(warning).toContain('`arcli config establecer cuenta <nombre>`');
  });
});

// `saveBankAccount` cambia de predeterminada con el mismo aviso que `addBankAccount`.
it('establecer otra cuenta avisa con el nombre de la anterior entre comillas', () => {
  const [warning] = saveBankAccount(savedAccount(SPACED), OTHER_CBU, undefined).warnings;

  expect(warning).toContain(`\`arcli config establecer cuenta '${SPACED}'\``);
});
