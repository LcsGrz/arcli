import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';

import type { ExportFlagInput, ExportJsonInput } from './export.json-input';

/**
 * En la 3.0.0 la E deja de tomar el total escrito (`--monto`, `montoTotal` y la vieja `monto` de `--cargar`): sale de
 * los ítems (decidido el 17/12/2026). Hasta entonces se acepta igual, con un aviso que dice qué escribir en su lugar.
 */
const REMOVED_IN = 'se saca en la 3.0.0';

/** Un texto que entra entre comillas dobles en cualquier shell y en una parte de `--item` (que se separa con `|`). */
const SAFE_IN_ITEM_FLAG = /^[^"|`$\\]+$/;

const DESCRIPTION_MOLD = '<descripción>';

/** La parte de `--item` con la descripción que se escribió, o el molde si no hay o no entra tal cual. */
function itemFlagDescription(description: string | undefined): string {
  const trimmed = description?.trim();

  return trimmed && SAFE_IN_ITEM_FLAG.test(trimmed) ? trimmed : DESCRIPTION_MOLD;
}

/** Quién trajo los ítems: lo nombra el aviso. */
type ItemsSource = 'file' | 'flag' | undefined;

function flagWarning(amount: number, flags: ExportFlagInput, items: ItemsSource): string {
  const deprecated = `\`--monto\` está deprecado y ${REMOVED_IN}: el total sale de los ítems.`;

  if (items !== undefined) {
    const named = items === 'flag' ? '`--item`' : '"items"';

    return `${deprecated} Con ${named} sacá \`--monto\`: el total ya es su suma.`;
  }

  const written = flags.descripcion?.trim() ? '`--monto` y `--descripcion`' : '`--monto`';
  const item = `${itemFlagDescription(flags.descripcion)}|1|${formatArgentineAmountInput(amount)}`;

  return `${deprecated} En lugar de ${written}, usá \`--item "${item}"\`.`;
}

function fileWarning(key: 'monto' | 'montoTotal', amount: number, file: ExportJsonInput, items: ItemsSource): string {
  const deprecated = `La clave "${key}" de \`--cargar\` está deprecada y ${REMOVED_IN}: el total sale de los ítems.`;

  if (items !== undefined) {
    const named = items === 'flag' ? '`--item`' : '"items"';

    return `${deprecated} Con ${named} sacala: el total ya es su suma.`;
  }

  const description = file.descripcion?.trim();
  const written = description ? `"${key}" y "descripcion"` : `"${key}"`;
  const item = `{ "descripcion": ${description ? JSON.stringify(description) : `"${DESCRIPTION_MOLD}"`}, "cantidad": 1, "precioUnitario": ${amount} }`;

  return `${deprecated} En lugar de ${written}, usá "items": [${item}].`;
}

/**
 * Los avisos del total escrito de la E: uno por `--monto` y otro por la clave del archivo, cada uno con lo que va en su
 * lugar (con ítems, sacarlo; sin ítems, un `--item` o `items` con ese monto). `items` es de dónde vinieron los ítems
 * que se usan, ya con los flags ganándole al archivo.
 */
export function exportAmountDeprecations(
  layers: { readonly file: ExportJsonInput; readonly flags: ExportFlagInput },
  items: ItemsSource,
): string[] {
  const { file, flags } = layers;
  const warnings: string[] = [];

  if (flags.montoTotal !== undefined) {
    warnings.push(flagWarning(flags.montoTotal, flags, items));
  }

  // `readExportJsonInput` no deja las dos claves juntas.
  const fileKey = file.montoTotal === undefined ? (file.monto === undefined ? undefined : 'monto') : 'montoTotal';
  const fileAmount = file.montoTotal ?? file.monto;

  if (fileKey !== undefined && fileAmount !== undefined) {
    warnings.push(fileWarning(fileKey, fileAmount, file, items));
  }

  return warnings;
}
