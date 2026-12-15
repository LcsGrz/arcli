import { findBankAccount, listBankAccounts } from '../../modules/config/bank-accounts';
import type { BankAccountOffer, ConfigOffer } from '../../modules/interactive/steps/config-offer';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';

import { confirm, isPromptCancellation } from './prompts';

/** "Sí, guardar" o "No". El comprobante ya se emitio: Ctrl+C aca es "No", no "No se emitio nada". */
async function confirmSaving(message: string): Promise<boolean> {
  try {
    return await confirm(message, 'Sí, guardar', 'No');
  } catch (error) {
    if (isPromptCancellation(error)) {
      return false;
    }

    throw error;
  }
}

/**
 * Despues de emitir, ofrece guardar en la config un dato que se escribio a mano (la actividad de la E, el punto de
 * venta), para no volver a preguntarlo.
 *
 * @internal Exportado para los tests.
 */
export async function offerSavingToConfig(message: string, values: ConfigOffer['values']): Promise<void> {
  if (!(await confirmSaving(message))) {
    return;
  }

  withConfigService((service) => {
    service.changeValues({ remove: [], set: values });
  });
}

/** Ofrece guardar lo que decidio `modules` (`activityToSave`, `pointOfSaleToSave`), si hay algo para ofrecer. */
export async function offerConfig(offer: ConfigOffer | undefined): Promise<void> {
  if (offer) {
    await offerSavingToConfig(offer.message, offer.values);
  }
}

/**
 * La cuenta de la FCE escrita a mano (`bankAccountToSave`): "Sí" la suma a las guardadas como `arcli config agregar
 * cuenta <CBU> [ALIAS]`, con nombre automatico, sin tocar las otras. Lo que el cambio hizo de verdad (la config se relee:
 * otra terminal pudo cambiarla despues de la pregunta) se dice en terminos del asistente, no con los comandos del aviso
 * de `config`. Si otra terminal guardo el mismo CBU, ya esta guardado: no hay error despues de emitir.
 */
export async function offerSavingBankAccount(offer: BankAccountOffer | undefined): Promise<void> {
  if (!offer || !(await confirmSaving(offer.message))) {
    return;
  }

  const removedAlias = withConfigService((service) => {
    const config = service.getConfig();

    if (findBankAccount(listBankAccounts(config).accounts, offer.cbu)) {
      return undefined;
    }

    // `addAccount` solo avisa algo cuando borra el alias suelto (o ilegible) que habia sin cuentas.
    return service.addAccount(offer.cbu, offer.alias).warnings?.length ? { alias: config.aliasCbu } : undefined;
  });

  if (removedAlias) {
    const alias = removedAlias.alias === undefined ? 'el alias' : `el alias ${removedAlias.alias}`;

    writeTerminalOutput(noticePanel(`CBU guardado. Se borró ${alias} de la config.`, 'success'));
  }
}
