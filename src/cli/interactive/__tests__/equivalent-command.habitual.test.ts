import type { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import type { VoucherShortcut } from '../../../modules/billing/billing.types';
import { companyClient, foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { findClient } from '../../../modules/clients/client-actions';
import type { ClientData, StoredClient } from '../../../modules/clients/client-store';
import { savedClientLink } from '../../../modules/clients/saved-client';
import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../../modules/export/export.kinds';
import type { ExportVoucherInput } from '../../../modules/export/export.types';
import { buildEquivalentCommand } from '../../../modules/interactive/equivalent-command';
import { buildExportEquivalentCommand } from '../../../modules/interactive/export-equivalent-command';
import { savedExportClientChoice } from '../../../modules/interactive/export-input';
import { savedClientChoice } from '../../../modules/interactive/saved-client-choice';
import { memoryClientStore } from '../../../testing/client-stores';
import { loadBillingCommandPlan } from '../../commands/billing.command.parser';
import { loadExportCommandPlan } from '../../commands/export.command.parser';

import { captured, parseWithProgram } from './equivalent-command.parse';

/**
 * El comando equivalente con `--cliente` de un cliente con valores habituales: pegado, con el cliente guardado en la
 * base, tiene que armar la misma entrada que el asistente, también cuando en el asistente se cambió un valor habitual
 * (el comando lleva el flag que lo pisa) o se dejó el de siempre (el comando no lo repite).
 */

vi.mock('../../commands/export.command', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/export.command')>()),
  executeExportCommand: async (command: Command, options: { voucherKind?: ExportVoucherKind } = {}) => {
    captured.push({ command, exportKind: options.voucherKind ?? EXPORT_VOUCHER_KIND });
  },
}));

vi.mock('../../commands/billing.command.shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/billing.command.shared')>()),
  executeBillingCommand: async (command: Command, shortcut: VoucherShortcut) => {
    captured.push({ command, shortcut });
  },
}));

const NOW = '2026-12-07T15:00:00.000Z';

function stored(data: ClientData): StoredClient {
  return { ...data, createdAt: NOW, id: 'b5e1c0de-0000-4000-8000-000000000001', updatedAt: NOW };
}

const LORO = stored(
  companyClient({ valoresPorDefecto: { abc: { alicuotaIva: '10.5', codigoMoneda: 'DOL', concepto: 'servicios' } } }),
);

/** Lo que el asistente arma para la Factura A a Loro, con lo que cambió quien emite. */
function invoiceInput(changes: Partial<BillingCommandInput>): BillingCommandInput {
  return {
    cancellation: false,
    concept: 'servicios',
    currencyCode: 'DOL',
    documentNumber: Number(LORO.numeroDocumento),
    documentType: 'cuit',
    dryRun: true,
    emit: false,
    ivaCondition: 'responsable-inscripto',
    ivaRate: '10.5',
    receiverAddress: LORO.domicilio,
    receiverName: LORO.nombre,
    sameCurrency: false,
    savedClient: savedClientLink(LORO),
    shortcut: 'fa',
    totalAmount: 1000,
    ...changes,
  };
}

async function billingFromCommand(line: string, client: StoredClient) {
  const { command, shortcut } = await parseWithProgram(line, 'linux');
  const store = memoryClientStore([client]);
  // El id lo pone la base; el del asistente es el de `client`.
  const find = async (ref: string) => ({ ...(await findClient(store, ref)), id: client.id });
  const plan = await loadBillingCommandPlan(command, shortcut!, {}, { find, padron: false });

  return plan.inputs[0]!;
}

const ARCA_FIELDS = [
  'concept',
  'currencyCode',
  'documentNumber',
  'documentType',
  'ivaCondition',
  'ivaRate',
  'totalAmount',
] as const;

const pick = (input: BillingCommandInput) => Object.fromEntries(ARCA_FIELDS.map((field) => [field, input[field]]));

describe('comando equivalente con valores habituales (A, B y C)', () => {
  const options = {
    environment: 'testing' as const,
    platform: 'linux' as const,
    savedClient: savedClientChoice(LORO, 'lista'),
  };

  it('con los habituales sin tocar, `--cliente` alcanza y arma lo mismo', async () => {
    const input = invoiceInput({});
    const line = buildEquivalentCommand(input, options);
    const pasted = await billingFromCommand(line, LORO);

    expect(line).toContain('--cliente loro');
    expect(pick(pasted)).toEqual(pick(input));
    expect(pasted.savedClient?.id).toBe(LORO.id);
  });

  it('en pesos con la moneda habitual en dólares, el comando dice --moneda ARS', async () => {
    const input = invoiceInput({ currencyCode: 'ARS', ivaRate: '21' });
    const line = buildEquivalentCommand(input, options);

    expect(line).toContain('--moneda ARS');
    expect(pick(await billingFromCommand(line, LORO))).toEqual(pick(input));
  });

  it('otro concepto y otra alícuota van como flags y le ganan a los habituales', async () => {
    const input = invoiceInput({ concept: 'productos', ivaRate: '21' });
    const line = buildEquivalentCommand(input, options);

    expect(pick(await billingFromCommand(line, LORO))).toEqual(pick(input));
  });

  // Un alias puede tener espacios: el comando lo lleva entre comillas y, pegado, encuentra al mismo cliente.
  it.each(['linux', 'win32'] as const)(
    'un alias con espacios va entre comillas y se pega tal cual (%s)',
    async (platform) => {
      const client = { ...LORO, alias: 'panaderia centro' };
      const input = invoiceInput({ savedClient: savedClientLink(client) });
      const line = buildEquivalentCommand(input, {
        ...options,
        platform,
        savedClient: savedClientChoice(client, 'lista'),
      });
      const { command, shortcut } = await parseWithProgram(line, platform);
      const store = memoryClientStore([client]);
      const find = async (ref: string) => ({ ...(await findClient(store, ref)), id: client.id });
      const pasted = (await loadBillingCommandPlan(command, shortcut!, {}, { find, padron: false })).inputs[0]!;

      expect(line).toContain("--cliente 'panaderia centro'");
      expect(pick(pasted)).toEqual(pick(input));
      expect(pasted.savedClient?.id).toBe(client.id);
    },
  );
});

const ACME = stored(
  foreignClient({
    valoresPorDefecto: {
      e: { codigoMoneda: 'EUR', formaPago: 'Carta de crédito', idioma: 2, incoterm: 'FOB', tipoExpo: 1 },
    },
  }),
);

function exportInput(changes: Partial<ExportVoucherInput>): ExportVoucherInput {
  return {
    amount: 500,
    clientAddress: ACME.domicilio,
    clientCountryCuit: Number(ACME.cuitPais),
    clientName: ACME.nombre,
    clientTaxId: ACME.idImpositivo,
    currencyCode: 'EUR',
    destinationCountry: String(ACME.pais),
    emit: false,
    exportType: 1,
    incoterm: 'FOB',
    items: [{ description: 'Hora', quantity: 1, unitPrice: 500 }],
    language: 2,
    paymentTerms: 'Carta de crédito',
    savedClient: savedClientLink(ACME),
    ...changes,
  };
}

async function exportFromCommand(line: string, client: StoredClient) {
  const { command, exportKind } = await parseWithProgram(line, 'linux');
  const store = memoryClientStore([client]);
  const find = async (ref: string) => ({ ...(await findClient(store, ref)), id: client.id });

  return (await loadExportCommandPlan(command, { voucherKind: exportKind }, find)).input;
}

const EXPORT_FIELDS = ['currencyCode', 'exportType', 'incoterm', 'language', 'paymentTerms'] as const;
const DEFAULTS = { exportType: 2, language: 1, paymentTerms: 'Transferencia Internacional' } as const;
/** Lo que el CLI completa cuando el comando no lo dice: el tipo, el idioma y la forma de pago de siempre. */
const effective = (input: ExportVoucherInput) =>
  Object.fromEntries(
    EXPORT_FIELDS.map((field) => [field, input[field] ?? (DEFAULTS as Record<string, unknown>)[field]]),
  );

describe('comando equivalente con valores habituales (E)', () => {
  const options = {
    environment: 'testing' as const,
    platform: 'linux' as const,
    savedClient: savedExportClientChoice(ACME),
  };

  it('con los habituales sin tocar arma lo mismo', async () => {
    const input = exportInput({});
    const line = buildExportEquivalentCommand(input, options);

    expect(line).toContain('--cliente acme-us');
    expect(effective(await exportFromCommand(line, ACME))).toEqual(effective(input));
  });

  it('volver a lo de siempre (servicios, español, dólares, transferencia) va explícito', async () => {
    const input = exportInput({ currencyCode: undefined, exportType: 2, language: undefined, paymentTerms: undefined });
    const line = buildExportEquivalentCommand(input, options);

    expect(line).toContain('--tipo-expo 2');
    expect(line).toContain('--idioma 1');
    expect(line).toContain('--moneda DOL');
    expect(line).toContain("--forma-pago 'Transferencia Internacional'");
    expect(effective(await exportFromCommand(line, ACME))).toEqual({ ...effective(input), currencyCode: 'DOL' });
  });

  it.each(['linux', 'win32'] as const)(
    'un alias con espacios va entre comillas y se pega tal cual (%s)',
    async (platform) => {
      const client = { ...ACME, alias: 'acme estados unidos' };
      const input = exportInput({ savedClient: savedClientLink(client) });
      const line = buildExportEquivalentCommand(input, {
        ...options,
        platform,
        savedClient: savedExportClientChoice(client),
      });
      const { command, exportKind } = await parseWithProgram(line, platform);
      const store = memoryClientStore([client]);
      const find = async (ref: string) => ({ ...(await findClient(store, ref)), id: client.id });
      const pasted = (await loadExportCommandPlan(command, { voucherKind: exportKind }, find)).input;

      expect(line).toContain("--cliente 'acme estados unidos'");
      expect(effective(pasted)).toEqual(effective(input));
      expect(pasted.savedClient?.id).toBe(client.id);
    },
  );
});
