import { isSameCbu } from '../../lib/identity/cbu';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isForeignCurrency } from '../billing/billing.currency';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { DEFAULT_PDF_DESCRIPTION } from '../billing/pdf-description';
import { DEFAULT_CURRENCY_CODE } from '../catalog/currency-defaults';
import { getVoucherKindByShortcut } from '../catalog/voucher-kind-map';
import { resolveBankAccountChoice } from '../config/bank-account-choice';
import type { BankAccount } from '../config/bank-accounts';
import { voucherEmailFlags } from '../email/email-request';
import { isForeignAssociated } from '../vouchers/associated-voucher.merge';
import { formatItemArgument } from '../vouchers/voucher-item';

import { currencyFromSavedClient } from './habitual-prefill';
import type { SavedClientChoice } from './saved-client-choice';

const CONCEPT_FLAGS: Record<BillingCommandInput['concept'], string> = {
  productos: '--cp',
  'productos-servicios': '--csp',
  servicios: '--cs',
};

/** Una moneda escrita que no es pesos. */
const isForeign = (currency: string | undefined): boolean =>
  Boolean(currency) && isForeignCurrency({ currencyCode: currency });

type ReceiverFlagsInput = Pick<
  BillingCommandInput,
  'documentNumber' | 'documentType' | 'ivaCondition' | 'receiverAddress' | 'receiverName'
>;

function identityFlags(input: ReceiverFlagsInput): string[] {
  if (input.documentType === 'consumidor-final') {
    // `--consumidor-final` ya implica ese IVA receptor (y le gana al de la config): `--ir` solo si es otro.
    return input.ivaCondition === 'consumidor-final'
      ? ['--consumidor-final']
      : ['--consumidor-final', '--ir', input.ivaCondition];
  }

  // Un consumidor final identificado, como lo pide el CLI: `--dni N --ir-cf`.
  const ivaFlags = input.ivaCondition === 'consumidor-final' ? ['--ir-cf'] : ['--ir', input.ivaCondition];

  return [`--${input.documentType}`, String(input.documentNumber), ...ivaFlags];
}

/**
 * Con un cliente guardado (CLIENTES-1 PR 4, P1 a): `--cliente acme` en lugar del documento, y la condición solo si se
 * cambió a mano (los flags ganan al cliente). El nombre y el domicilio, en `buildEquivalentCommand`.
 */
function savedClientFlags(input: ReceiverFlagsInput, client: SavedClientChoice): string[] {
  if (input.ivaCondition === client.ivaCondition) {
    return ['--cliente', client.ref];
  }

  return input.ivaCondition === 'consumidor-final'
    ? ['--cliente', client.ref, '--ir-cf']
    : ['--cliente', client.ref, '--ir', input.ivaCondition];
}

/**
 * Los flags del receptor: el documento (o `--cliente`) y, con `--ir` el CLI no consulta el padrón, así que nombre y
 * domicilio van explícitos para que el PDF salga igual. Con un cliente guardado, solo si no son los suyos.
 */
export function receiverFlags(input: ReceiverFlagsInput, client?: SavedClientChoice): string[] {
  const flags = client ? savedClientFlags(input, client) : identityFlags(input);

  if (input.receiverName && input.receiverName !== client?.name) flags.push('--receptor-nombre', input.receiverName);
  if (input.receiverAddress && input.receiverAddress !== client?.address) {
    flags.push('--receptor-domicilio', input.receiverAddress);
  }

  return flags;
}

/**
 * La descripción y la condición de venta del PDF, que el asistente pregunta antes de emitir solo con un cliente guardado
 * que tiene alguna: solo si no son las suyas, porque `--cliente` las pone. Sin descripción, la del PDF ("Según
 * detalle") va escrita: sin el flag, `--cliente` pondría la habitual.
 */
function habitualPdfFlags(input: BillingCommandInput, client: SavedClientChoice): string[] {
  const { condicionVenta, descripcion } = client.habitual;
  const flags: string[] = [];

  // Con ítems la descripción no se usa.
  if (!input.items && input.pdfDescription !== descripcion)
    flags.push('--descripcion', input.pdfDescription ?? DEFAULT_PDF_DESCRIPTION);

  if (input.saleCondition === null) {
    flags.push('--sin-condicion-venta');
  } else if (input.saleCondition && input.saleCondition !== condicionVenta) {
    flags.push('--condicion-venta', input.saleCondition);
  }

  return flags;
}

/**
 * `--acuit` solo si hace falta: sin el flag el asociado es del CUIT emisor, salvo en las notas FCE, donde ARCA
 * exige el CUIT (10151) y el comando lo muestra siempre.
 */
function needsAssociatedCuit(input: BillingCommandInput, cuit: string, issuerCuit: number | undefined): boolean {
  if (isForeignAssociated(cuit, issuerCuit)) return true;

  return getVoucherKindByShortcut(input.shortcut)?.isElectronicCredit ?? true;
}

function associatedFlags(input: BillingCommandInput, issuerCuit: number | undefined): string[] {
  const flags: string[] = [];
  const associated = input.associatedVoucher;

  if (associated) {
    // El código, si está, es más preciso: `fa` puede ser el 1 o el 51.
    if (associated.tipo) {
      flags.push('--at', String(associated.tipo));
    } else if (associated.shortcut) {
      flags.push('--ac', associated.shortcut);
    }

    if (associated.puntoVenta) flags.push('--apv', String(associated.puntoVenta));
    if (associated.numero) flags.push('--ar', String(associated.numero));
    if (associated.cuit && needsAssociatedCuit(input, associated.cuit, issuerCuit))
      flags.push('--acuit', associated.cuit);
    if (associated.fecha) flags.push('--afecha', associated.fecha);
  }

  if (input.associatedPeriod?.desde) flags.push('--pd', input.associatedPeriod.desde);
  if (input.associatedPeriod?.hasta) flags.push('--ph', input.associatedPeriod.hasta);

  return flags;
}

/**
 * La cuenta que el CLI pone sin flags: con `--cliente`, la habitual del cliente (ninguna si ya no está guardada: pegado
 * sin la cuenta daría su error); si no, la predeterminada.
 */
function impliedBankAccount(
  options: Pick<EquivalentCommandOptions, 'bankAccounts' | 'defaultBankAccount'>,
  habitualAccount: string | undefined,
): BankAccount | undefined {
  const { account, missingHabitual } = resolveBankAccountChoice(
    { accounts: options.bankAccounts ?? [], predeterminada: options.defaultBankAccount },
    { habitual: habitualAccount },
  );

  return missingHabitual === undefined ? account : undefined;
}

/**
 * La cuenta de la FCE como la toma el CLI: nada si es la que pondría sin flags (`impliedBankAccount`), `--cuenta` si es
 * otra guardada y `--cbu` con `--alias` si se escribió a mano.
 */
function bankAccountFlags(
  input: BillingCommandInput,
  implied: BankAccount | undefined,
  saved: readonly BankAccount[],
): string[] {
  if (input.bankAccount !== undefined) {
    return input.bankAccount === implied?.nombre ? [] : ['--cuenta', input.bankAccount];
  }

  if (!input.cbu) {
    return [];
  }

  const { cbu, cbuAlias } = input;
  const same = (account: BankAccount | undefined) =>
    account !== undefined && isSameCbu(cbu, account.cbu) && cbuAlias === account.alias;

  if (same(implied)) {
    return [];
  }

  // La predeterminada cuando el CLI pondría otra (la habitual de `--cliente`, o ninguna si ya no está): por nombre.
  const account = saved.find(same);

  return account ? ['--cuenta', account.nombre] : ['--cbu', cbu, ...(cbuAlias ? ['--alias', cbuAlias] : [])];
}

/** Lo que el comando equivalente necesita además de la entrada. */
export interface EquivalentCommandOptions {
  /** Las cuentas guardadas: para la habitual del cliente guardado, que `--cliente` pone sin `--cuenta`. */
  readonly bankAccounts?: readonly BankAccount[];
  /** La cuenta predeterminada de la config: en una FCE con ella, el comando no lleva ni `--cuenta` ni `--cbu`. */
  readonly defaultBankAccount?: BankAccount;
  /** `moneda` de la config: si es extranjera, el comando en pesos lo tiene que decir o tomaria esa. */
  readonly defaultCurrency?: string;
  readonly environment: 'produccion' | 'testing';
  /** CUIT emisor: un asociado de ese CUIT en una nota común va sin `--acuit`, porque es lo que toma el CLI sin el flag. */
  readonly issuerCuit?: number;
  /** Para qué shell van las comillas (POSIX o PowerShell en `win32`). */
  readonly platform: NodeJS.Platform;
  /**
   * El cliente guardado que eligió quien emite: si la entrada todavía es de él (`input.savedClient`), el comando
   * lleva `--cliente` y solo lo que se cambió a mano.
   */
  readonly savedClient?: SavedClientChoice;
}

/**
 * Comando de CLI que reproduce exactamente la entrada armada por el asistente.
 * Se muestra antes de emitir para que el usuario pueda repetirlo sin el modo interactivo.
 */
export function buildEquivalentCommand(input: BillingCommandInput, options: EquivalentCommandOptions): string {
  const client =
    options.savedClient && input.savedClient?.id === options.savedClient.link.id ? options.savedClient : undefined;
  const parts = [
    'arcli',
    input.shortcut,
    // Con ítems, el total es su suma: van ellos en lugar de `-m`.
    ...(input.items?.flatMap((item) => ['--item', formatItemArgument(item)]) ?? [
      '-m',
      formatArgentineAmountInput(input.totalAmount),
    ]),
    CONCEPT_FLAGS[input.concept],
    ...receiverFlags(input, client),
  ];

  if (input.pointOfSale) parts.push('--pv', String(input.pointOfSale));
  if (input.billingDate) parts.push('-f', input.billingDate);
  const habitual = client?.habitual;
  // La moneda habitual del cliente la pone `--cliente` (también le gana a la de la config): solo si es otra, o va con
  // cómo te pagan.
  const fromClient = currencyFromSavedClient(input, habitual);

  if (isForeignCurrency(input)) {
    if (!fromClient) parts.push('--moneda', input.currencyCode.toUpperCase());

    if (input.sameCurrency) {
      parts.push('--misma-moneda');
    } else if (input.exchangeRate && !input.exchangeRateSource) {
      // Solo la escrita: la de la config (deprecada) y la oficial las toma el CLI sin `--cm`, y fijarlas haria que el
      // comando pegado otro dia emita con una cotizacion vieja (REV-72).
      parts.push('--cm', formatArgentineAmountInput(input.exchangeRate));
    }
  } else if (!fromClient && (isForeign(options.defaultCurrency) || isForeign(habitual?.codigoMoneda))) {
    // En pesos, si la config o la moneda habitual del cliente (que `--cliente` usaría) es otra.
    parts.push('--moneda', DEFAULT_CURRENCY_CODE);
  }
  // La alícuota habitual también: solo si es otra.
  if (input.ivaRate && input.ivaRate !== habitual?.alicuotaIva) parts.push('--alicuota', input.ivaRate);

  for (const { amount, rate } of input.ivaRateAmounts ?? []) {
    parts.push('--alicuota', `${rate}:${formatArgentineAmountInput(amount)}`);
  }
  if (client) parts.push(...habitualPdfFlags(input, client));
  if (input.exemptAmount) parts.push('--exento', formatArgentineAmountInput(input.exemptAmount));
  if (input.untaxedAmount) parts.push('--nogravado', formatArgentineAmountInput(input.untaxedAmount));
  if (input.serviceStartDate) parts.push('--sd', input.serviceStartDate);
  if (input.serviceEndDate) parts.push('--sh', input.serviceEndDate);
  if (input.paymentDueDate) parts.push('--vto', input.paymentDueDate);
  parts.push(
    ...bankAccountFlags(input, impliedBankAccount(options, client?.habitual.cuenta), options.bankAccounts ?? []),
  );
  if (input.transferMode) parts.push('--transferencia', input.transferMode);

  parts.push(...associatedFlags(input, options.issuerCuit));

  if (input.cancellation) parts.push('--anulacion');
  parts.push(...voucherEmailFlags(input));
  // Siempre explicito: si la config cambia de entorno, el comando pegado sigue emitiendo donde se armo.
  parts.push(`--${options.environment}`);

  parts.push('--emitir');

  return formatShellCommand(parts, options.platform);
}

/**
 * El comando de "Cargar un archivo" del asistente: el mismo archivo con `--cargar`, en el entorno en que se armó, y
 * `--emitir`, como el comando de un comprobante suelto. Emite todo el archivo sin preguntar, así que el asistente lo
 * muestra solo si se emiten todos sin sacar ni editar ninguno: con uno sacado o editado, el comando no haría lo mismo.
 */
export function buildFileEquivalentCommand(
  shortcut: string,
  path: string,
  options: { readonly environment: 'produccion' | 'testing'; readonly platform: NodeJS.Platform },
): string {
  return formatShellCommand(
    ['arcli', shortcut, '--cargar', path, `--${options.environment}`, '--emitir'],
    options.platform,
  );
}
