import { findBankAccount, listBankAccounts, type SavedBankAccounts } from '../../config/bank-accounts';
import type { ExportRepeatState } from '../export-repeat-input';
import { type InvoiceState, isFceInvoiceState } from '../invoice-input';

/** Lo que se ofrece guardar en la config despues de emitir: la pregunta y las claves con su valor. */
export interface ConfigOffer {
  readonly message: string;
  readonly values: ReadonlyArray<readonly [key: string, value: string]>;
}

/** La cuenta de la FCE escrita a mano, para ofrecer sumarla a las guardadas (`config agregar cuenta`). */
export interface BankAccountOffer {
  readonly alias?: string;
  readonly cbu: string;
  readonly message: string;
  /**
   * Lo que se avisa despues de guardar, en terminos del asistente: sin cuentas y sin alias escrito, el `aliasCbu`
   * suelto de la config (de otro CBU) se borra, y la pregunta ya lo dice.
   */
  readonly notice?: string;
}

/**
 * El CBU de la FCE escrito a mano (sin cuentas guardadas o con "Otra cuenta"), con el alias si se escribio, para ofrecer
 * guardarlo. Solo si ARCA autorizo el comprobante (`isAuthorized`, REV-74, #16): como la actividad de la E, un dato que
 * no llego a ARCA no se guarda, porque el asistente no hace nada que el CLI no haga. Se suma a la lista con nombre
 * automatico, como `config agregar cuenta <CBU> [ALIAS]`: sin cuentas queda predeterminada; con otras, la predeterminada
 * sigue siendo la misma y no se toca ningun alias. Un CBU que ya esta guardado es esa cuenta: no hay nada que ofrecer.
 * Sin cuentas, un `aliasCbu` suelto se borra al guardar: la pregunta lo dice, como antes.
 */
export function bankAccountToSave(
  state: Pick<InvoiceState, 'bankAccount' | 'cbu' | 'cbuAlias' | 'voucherKind'>,
  saved: SavedBankAccounts,
  authorized: boolean,
): BankAccountOffer | undefined {
  const { cbu, cbuAlias } = state;

  if (!authorized || !cbu || state.bankAccount?.kind === 'guardada' || !isFceInvoiceState(state)) {
    return undefined;
  }

  const { accounts, predeterminada } = listBankAccounts(saved);

  if (findBankAccount(accounts, cbu)) {
    return undefined;
  }

  // Sin cuentas, guardar solo el CBU lo dejaria con un alias suelto que es de otra cuenta: se borra, y se dice antes.
  if (accounts.length === 0 && !cbuAlias && saved.aliasCbu) {
    return {
      cbu,
      message: `¿Guardamos el CBU en la config para la próxima y borramos el alias ${saved.aliasCbu}, que es de otro CBU?`,
      notice: `CBU guardado. Se borró el alias ${saved.aliasCbu} de la config.`,
    };
  }

  if (accounts.length === 0) {
    return {
      alias: cbuAlias,
      cbu,
      message: cbuAlias
        ? `¿Guardamos el CBU y el alias ${cbuAlias} en la config para la próxima?`
        : '¿Guardamos el CBU en la config para la próxima?',
    };
  }

  const keeps = predeterminada ? ` (la predeterminada sigue siendo ${predeterminada.nombre})` : '';

  return { alias: cbuAlias, cbu, message: `¿Guardamos la cuenta ${cbu} para la próxima?${keeps}` };
}

/** La actividad de la E escrita a mano (no habia en la config), para ofrecer guardarla: solo si ARCA la autorizo. */
export function activityToSave(
  activity: number | undefined,
  configured: number | undefined,
  authorized: boolean,
): ConfigOffer | undefined {
  return authorized && activity !== undefined && configured === undefined
    ? {
        message: `¿Guardamos la actividad ${activity} en la config para la próxima?`,
        values: [['exportacion.actividad', String(activity)]],
      }
    : undefined;
}

/**
 * El punto de venta elegido en el flujo porque la config no tenia (TUI-38), para ofrecer guardarlo en `puntoVenta`.
 * Como la actividad: solo si ARCA autorizo el comprobante. Con uno en la config, el flujo no lo pregunta y no hay oferta.
 */
export function pointOfSaleToSave(
  pointOfSale: number | undefined,
  configured: number | undefined,
  authorized: boolean,
): ConfigOffer | undefined {
  return authorized && pointOfSale !== undefined && configured === undefined
    ? {
        message: `¿Guardamos el punto de venta ${pointOfSale} en la configuración?`,
        values: [['puntoVenta', String(pointOfSale)]],
      }
    : undefined;
}

/**
 * Si ARCA autorizo el comprobante: aprobado u observado, con CAE. Un rechazo no es una emision, asi que no se ofrece
 * guardar lo que se escribio a mano (REV-74, #11 y #16).
 */
export function isAuthorized(response: {
  readonly cae: string | null;
  readonly status: 'aprobado' | 'observado' | 'previsualizacion' | 'rechazado';
}): boolean {
  return (response.status === 'aprobado' || response.status === 'observado') && Boolean(response.cae);
}

/**
 * En "Repetir" E, la actividad escrita a mano: solo si la factura no traia una (si no, es la copiada) y como en
 * "Emitir factura" E (`activityToSave`).
 */
export function repeatActivityToSave(
  state: Pick<ExportRepeatState, 'copy' | 'original'>,
  configured: number | undefined,
  authorized: boolean,
): ConfigOffer | undefined {
  return state.original?.activities[0] === undefined
    ? activityToSave(state.copy?.activity, configured, authorized)
    : undefined;
}
