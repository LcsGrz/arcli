import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import type { BillingItem } from '../billing/billing.items';
import { BILLING_RULES, type BillingRuleContext } from '../billing/billing.rules';
import { type BillingCommandInput, billingCommandSchema } from '../billing/billing.schemas';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva, isFceInvoice } from '../catalog/voucher-kind-map';
import { resolveBankAccountChoice } from '../config/bank-account-choice';
import { listBankAccounts } from '../config/bank-accounts';
import type { ArcliConfig } from '../config/config.schemas';

import { advancedInputFields, type AdvancedOptions, type BillingRuleScope } from './billing-optionals';
import { resolveReceiverIdentity } from './consumer-identification';
import { habitualBankAccountOf, habitualInputFields, hasHabitualIvaRate } from './habitual-prefill';
import { defaultIvaRate, explicitIvaRate } from './iva-rate';
import { type PassportName, type ReceiverFromPadron, receiverInputFields } from './receiver-document';
import { rulesFinalize } from './rule-validator';
import { activeSavedClient, type SavedClientChoice } from './saved-client-choice';
import { amountCurrencyFinalize } from './steps/amount';
import { requireStepValue, type WizardFinalize } from './wizard';

/** Lo que responde quien usa "Emitir factura", "Emitir recibo" y "Repetir" (A, B, C y FCE). */
export interface InvoiceState {
  readonly advanced: AdvancedOptions;
  /**
   * La moneda en que se escribio el monto (la que nombro la pregunta, `amountCurrencyCode`): si los opcionales la
   * cambian, `finalize` vuelve al monto (REV-74, #12). Sin preguntar el monto, no hay.
   */
  readonly amountCurrency?: string;
  /**
   * La respuesta de "¿En qué cuenta te pagan?" en una FCE con cuentas guardadas: una de ellas, por nombre, u "Otra
   * cuenta", que sigue con el CBU y el alias escritos. Sin respuesta, la predeterminada.
   */
  readonly bankAccount?: BankAccountAnswer;
  /** El CBU escrito a mano: sin cuentas guardadas, o con "Otra cuenta". */
  readonly cbu?: string;
  /** Alias del CBU escrito a mano junto con el CBU; sin él, si el CBU es de una cuenta guardada, va el suyo. */
  readonly cbuAlias?: string;
  readonly concept?: BillingCommandInput['concept'];
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  /** Se eligio la factura E: su asistente ya corrio y el resto de los pasos no aplica. */
  readonly exported?: boolean;
  readonly ivaCondition?: BillingCommandInput['ivaCondition'];
  /** Los ítems cargados en lugar del monto: `totalAmount` es su suma. */
  readonly items?: BillingItem[];
  /** El punto de venta, elegido en el flujo porque la config no tiene uno (TUI-38). */
  readonly pointOfSale?: number;
  /** "Emitir recibo": el selector muestra los recibos A, B y C en lugar de las facturas. */
  readonly receipt?: boolean;
  /** El nombre de un receptor con pasaporte, en la B (`passportNameStep`). */
  readonly passportName?: PassportName;
  readonly receiver?: ReceiverFromPadron;
  /**
   * El receptor llego cargado desde "Datos de un CUIT": no se pregunta a quien se factura, y la condicion IVA del
   * padron solo se pregunta si no sirve para la letra elegida.
   */
  readonly receiverFromQuery?: boolean;
  /** El cliente guardado elegido (CLIENTES-1 PR 4): vale mientras sea el receptor (`activeSavedClient`). */
  readonly savedClient?: SavedClientChoice;
  readonly totalAmount?: number;
  readonly voucherKind?: VoucherKindDefinition;
}

/** Una cuenta guardada, por nombre, u "Otra cuenta" (el CBU escrito). */
type BankAccountAnswer = { readonly kind: 'guardada'; readonly nombre: string } | { readonly kind: 'otra' };

/**
 * Lo que la entrada toma de la config, como el CLI sin el flag: el CBU y su alias en una FCE (también el alias de otra
 * cuenta guardada con el CBU escrito) y la alicuota.
 */
export interface InvoiceInputEnv {
  readonly config: Pick<ArcliConfig, 'aliasCbu' | 'alicuotaPorDefecto' | 'cbu' | 'cuentas'>;
}

export const isFceInvoiceState = (state: Pick<InvoiceState, 'voucherKind'>): boolean => isFceInvoice(state.voucherKind);

/**
 * La entrada del CLI con lo que respondio el usuario: de ella salen el comando equivalente y, con `prepareBillingInput`,
 * la solicitud a ARCA.
 */
export function buildInvoiceInput(state: InvoiceState, env: InvoiceInputEnv): BillingCommandInput {
  return billingCommandSchema.parse(invoiceInputFields(state, env));
}

/**
 * Los campos de la entrada, sin validar: lo que leen las reglas (`billing.rules.ts`) mientras se pregunta, con lo que
 * falta como en el CLI sin el flag.
 */
function invoiceInputFields(state: InvoiceState, env: InvoiceInputEnv): Partial<BillingCommandInput> {
  const { config } = env;
  const voucherKind = requireStepValue(state.voucherKind, 'voucherKind');
  const withIva = discriminatesIva(voucherKind.letter);
  // Varias alícuotas, cada una con su monto (`--alicuota TASA:MONTO` repetido): sin una tasa sola.
  const ivaRateAmounts = withIva && state.advanced.ivaRateAmounts?.length ? state.advanced.ivaRateAmounts : undefined;
  const ivaRate = withIva && !ivaRateAmounts ? defaultIvaRate(config, state.advanced.ivaRate) : undefined;
  const { consumerDocumentNumber, consumerDocumentType } = state.advanced;
  const advanced = advancedInputFields(state.advanced);
  const receiver = resolveReceiverIdentity(state, { consumerDocumentNumber, consumerDocumentType });
  const fce = isFceInvoiceState(state);
  const receiverFields = receiverInputFields(state, receiver);
  // Los valores habituales, solo si la entrada sigue siendo del cliente (`--cliente` en el comando equivalente).
  const savedClient = receiverFields.savedClient ? activeSavedClient(state) : undefined;
  const habitualAccount = savedClient ? habitualBankAccountOf(state, voucherKind)?.cuenta : undefined;
  const bankAccount = fce ? chosenBankAccount(state, config, habitualAccount) : undefined;

  const fields = {
    ...advanced,
    bankAccount: bankAccount?.nombre,
    cbu: bankAccount?.cbu,
    // Como en el CLI: sin alias escrito, el de la cuenta guardada con ese CBU (no el de otra).
    cbuAlias: bankAccount?.alias,
    concept: state.concept,
    documentNumber: receiver.documentNumber,
    documentType: receiver.documentType,
    ivaCondition: receiver.ivaCondition,
    ...receiverFields,
    // Con una alícuota habitual, el 21% va escrito: sin `--alicuota`, `--cliente` pondría la del cliente.
    ivaRate: hasHabitualIvaRate(savedClient, voucherKind) ? ivaRate : explicitIvaRate(ivaRate, config),
    ivaRateAmounts,
    items: state.items,
    // Con ítems, el detalle es el de ellos: la descripción no se usa.
    ...(state.items ? { pdfDescription: undefined } : {}),
    shortcut: voucherKind.shortcut,
    totalAmount: state.totalAmount,
    transferMode: fce ? state.advanced.transferMode : undefined,
  };

  return { ...fields, ...habitualInputFields(savedClient, voucherKind, fields) };
}

/**
 * La cuenta de la FCE, como `--cuenta` o `--cbu` (`resolveBankAccountChoice`): `nombre` solo si se eligió una guardada
 * (de la lista o con su CBU escrito), para que la vista previa la nombre; sin elegir, la habitual del cliente si está
 * guardada (como `--cliente`, también con nombre) o la predeterminada sin nombre. Una habitual que ya no está no corta:
 * el asistente la avisa y arranca en la predeterminada.
 */
function chosenBankAccount(
  state: Pick<InvoiceState, 'bankAccount' | 'cbu' | 'cbuAlias'>,
  config: InvoiceInputEnv['config'],
  habitualAccount: string | undefined,
): { readonly alias?: string; readonly cbu?: string; readonly nombre?: string } {
  const saved = state.bankAccount?.kind === 'guardada' ? state.bankAccount.nombre : undefined;
  const chosen = resolveBankAccountChoice(listBankAccounts(config), {
    alias: state.cbuAlias,
    cbu: saved === undefined ? state.cbu : undefined,
    habitual: habitualAccount,
    nombre: saved,
  });
  const explicit = saved !== undefined || state.cbu !== undefined || chosen.isHabitual === true;

  return { alias: chosen.alias, cbu: chosen.cbu, nombre: explicit ? chosen.account?.nombre : undefined };
}

/** Lo que las reglas necesitan del emisor ademas de la entrada: su CUIT y hoy (yyyymmdd). */
export interface RuleEnv {
  readonly emitterCuit: number;
  readonly today: string;
}

/**
 * Las reglas desde una pregunta de "Emitir factura", "Emitir recibo" o "Repetir" (`ruleValidator`). `env` se lee en cada
 * validacion (hoy).
 */
export function invoiceRuleScope(state: InvoiceState, env: () => InvoiceInputEnv & RuleEnv): BillingRuleScope {
  return {
    context: () => {
      const { emitterCuit, today } = env();

      return { emitterCuit, today, voucherKind: requireStepValue(state.voucherKind, 'voucherKind') };
    },
    draft: (patch) => ({ ...invoiceInputFields(state, env()), ...patch }),
  };
}

/** Lo que las reglas toman de la sesion: la config, el CUIT emisor y hoy (cuando se pregunta). */
export function billingRuleEnv(
  runtime: { readonly config: InvoiceInputEnv['config']; readonly cuit: number },
  now: Date,
): InvoiceInputEnv & RuleEnv {
  return { config: runtime.config, emitterCuit: runtime.cuit, today: formatDateAsArcaDate(now) };
}

/**
 * `finalize` de "Emitir factura", "Emitir recibo" y "Repetir": las reglas sobre la entrada final; si una falla, vuelve
 * a la pregunta que escribe el campo. Con la E elegida no hay entrada de A, B y C. `env` se lee al final (hoy).
 */
export function invoiceFinalize<S extends InvoiceState>(env: () => InvoiceInputEnv & RuleEnv): WizardFinalize<S> {
  const rules = rulesFinalize<S, BillingCommandInput, BillingRuleContext>({
    context: (state) => invoiceRuleScope(state, env).context(),
    draft: (state) => (state.exported || !state.voucherKind ? undefined : invoiceInputFields(state, env())),
    rules: BILLING_RULES,
  });

  return (state) =>
    amountCurrencyFinalize(state.amountCurrency, state.advanced.currencyCode, state.items !== undefined) ??
    rules(state);
}
