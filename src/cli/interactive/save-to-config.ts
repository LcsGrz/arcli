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
 * cuenta <CBU> [ALIAS]`, con nombre automatico, sin tocar las otras. Lo que el cambio hizo ademas se dice en terminos
 * del asistente (`offer.notice`), no con los comandos del aviso de `config`. Si mientras tanto otra terminal guardo el
 * mismo CBU, ya esta guardado: no hay error despues de emitir.
 */
export async function offerSavingBankAccount(offer: BankAccountOffer | undefined): Promise<void> {
  if (!offer || !(await confirmSaving(offer.message))) {
    return;
  }

  const change = withConfigService((service) =>
    findBankAccount(listBankAccounts(service.getConfig()).accounts, offer.cbu)
      ? undefined
      : service.addAccount(offer.cbu, offer.alias),
  );

  if (change && offer.notice) {
    writeTerminalOutput(noticePanel(offer.notice, 'success'));
  } else if (change?.warnings?.length) {
    // Un alias que no se podia leer: la pregunta no lo nombro.
    writeTerminalOutput(noticePanel('CBU guardado. Se borró el alias de la config, que no se podía leer.', 'success'));
  }
}
