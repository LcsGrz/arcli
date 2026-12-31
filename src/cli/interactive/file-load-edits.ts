import { BILLING_JSON_KEY_BY_INTERNAL_KEY } from '../../modules/billing/billing.json-input';
import { needsPassportName } from '../../modules/billing/billing.passport-name';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { isReceipt } from '../../modules/catalog/voucher-kind-map';
import { itemsFit } from '../../modules/interactive/billing-items';
import { conceptChoices, ivaConditionChoices } from '../../modules/interactive/choices';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back, stepMemo, type WizardEditable } from '../../modules/interactive/wizard';
import { itemsToJson } from '../../modules/vouchers/voucher-item.json-input';

import { amountEdit, conceptEdit, ivaConditionEdit, receiverNameEdit, type StepEdit } from './editable-data';
import { chooseStep } from './prompts';
import type { AssistantItems } from './saved-items';
import { amountStep } from './steps/amount';
import { askPassportName } from './steps/passport-name';

/*
 * Lo que se edita de un comprobante de "Cargar un archivo" (`file-load.flow.ts`): las filas de "¿Qué datos cambiamos?"
 * y sus preguntas, las mismas de "Emitir factura". Lo respondido se escribe con las claves del JSON de `--cargar`.
 */

/** Un dato que se edita de un comprobante del archivo: su fila de "¿Qué datos cambiamos?" y su pregunta. */
export interface FileEdit {
  readonly edit: StepEdit<BillingCommandInput>;
  readonly ask: (input: BillingCommandInput) => Promise<Back | Partial<BillingCommandInput>>;
  /** Si se ofrece para ese comprobante; por defecto, siempre. */
  readonly offered?: (input: BillingCommandInput) => boolean;
}

/**
 * Lo que se edita de un comprobante del archivo, con las mismas filas y preguntas que "No, editar datos" de "Emitir
 * factura": el nombre de un pasaporte en la B, la condición frente al IVA, el concepto y el monto. Cada respuesta se escribe en su clave del JSON y el
 * comprobante se vuelve a validar como `--cargar`; lo demás se cambia en el archivo.
 */
export function fileEdits(kind: VoucherKindDefinition, saved: AssistantItems | undefined): readonly FileEdit[] {
  const amount = amountStep<BillingCommandInput>({
    amount: fieldLens('totalAmount'),
    currency: (input) => input.currencyCode,
    items: { list: fieldLens('items'), offered: itemsFit, saved, voucherKind: () => kind },
    label: 'Monto total',
  });
  const memo = stepMemo(new Map(), amount.name);

  return [
    {
      ask: async (input) => {
        const name = await askPassportName(input.receiverName);

        return name === BACK ? BACK : { receiverName: name || undefined };
      },
      edit: receiverNameEdit((input) => input.receiverName),
      offered: (input) => needsPassportName(kind, input.documentType),
    },
    {
      ask: async (input) => {
        const answer = await chooseStep(
          input.receiverName
            ? `Condición frente al IVA de ${input.receiverName}:`
            : 'Condición frente al IVA del receptor:',
          ivaConditionChoices(kind.letter),
          input.ivaCondition,
          undefined,
          { filter: true },
        );

        return answer === BACK ? BACK : { ivaCondition: answer };
      },
      edit: ivaConditionEdit(),
      // Un consumidor final sin identificar solo admite esa condición, como en "Emitir factura".
      offered: (input) => input.documentType !== 'consumidor-final',
    },
    {
      ask: async (input) => {
        const answer = await chooseStep(
          isReceipt(kind) ? '¿Qué estás cobrando?' : '¿Qué estás facturando?',
          conceptChoices(),
          input.concept,
        );

        return answer === BACK ? BACK : { concept: answer };
      },
      edit: conceptEdit(),
    },
    {
      ask: (input) => amount.run(input, { memo, previous: input }),
      edit: amountEdit('Monto total', (input) => input.currencyCode),
    },
  ];
}

export function editableRows(edits: readonly FileEdit[], input: BillingCommandInput): WizardEditable[] {
  const memo = stepMemo(new Map(), 'archivo');

  return edits
    .filter(({ offered }) => offered?.(input) ?? true)
    .map(({ edit }) => ({ id: edit.id, label: edit.label, value: edit.describe(input, memo) }));
}

/** Las preguntas de lo marcado, en orden; Esc en una vuelve a la lista. */
export async function askEdits(
  edits: readonly FileEdit[],
  input: BillingCommandInput,
  ids: readonly string[],
): Promise<Back | Partial<BillingCommandInput>> {
  let patch: Partial<BillingCommandInput> = {};

  for (const edit of edits.filter(({ edit: { id } }) => ids.includes(id))) {
    const answer = await edit.ask({ ...input, ...patch });

    if (answer === BACK) {
      return BACK;
    }

    patch = { ...patch, ...answer };
  }

  return patch;
}

/** Las respuestas con las claves del JSON de `--cargar` (`totalAmount` es `montoTotal`). */
export function toJsonKeys(patch: Partial<BillingCommandInput>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(patch).flatMap(([key, value]) => {
      const jsonKey = BILLING_JSON_KEY_BY_INTERNAL_KEY[key];
      // Los ítems van con la forma de `items` del JSON; con ellos no va `montoTotal`, que es su suma.
      const written = key === 'items' && patch.items ? itemsToJson(patch.items) : value;

      return jsonKey ? [[jsonKey, key === 'totalAmount' && patch.items ? undefined : written]] : [];
    }),
  );
}
