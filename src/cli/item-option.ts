import { InputValidationError } from '../lib/errors/app-error';
import { describeInvalidInput } from '../lib/errors/input-issue';
import { EXCHANGE_RATE_DECIMALS, parseArgentineAmount } from '../lib/numbers/argentine-amount';
import { DEFAULT_EXPORT_UNIT_CODE } from '../modules/catalog/export-values';
import type { VoucherItemInput } from '../modules/vouchers/voucher-item';
import type { SavedItemJson } from '../modules/vouchers/voucher-item.json-input';

const ITEM_FORMAT_HINT =
  'Usá `--item "codigo|descripcion|cantidad|precio|unidad"` (el código y la unidad son opcionales).';

const SAVED_ITEM_FORMAT_HINT =
  'Un ítem guardado va como `--item "@item|cantidad"`, o `--item "@item|cantidad|precio"` con otro precio solo en este comprobante.';

function parseItemAmount(part: string, field: string, raw: string, options: { allowNegative?: boolean } = {}): number {
  const parsed = parseArgentineAmount(part, {
    allowNegative: options.allowNegative,
    maxDecimals: EXCHANGE_RATE_DECIMALS,
  });

  if (!parsed.ok) {
    throw new InputValidationError(describeInvalidInput(`${field} del ítem "${raw}"`, parsed.reason));
  }

  return parsed.value;
}

/** `@remera|2` o `@remera|2|18000`: un ítem de `arcli items`, que se busca después (`lookupSavedItems`). */
function parseSavedItemArgument(raw: string): SavedItemJson {
  const [ref = '', quantity, price, ...rest] = raw.split('|').map((part) => part.trim());
  const item = ref.replace(/^@/, '').trim();

  if (!item || !quantity || price === '' || rest.length > 0) {
    throw new InputValidationError(`El ítem "${raw}" no es válido. ${SAVED_ITEM_FORMAT_HINT}`);
  }

  return {
    cantidad: parseItemAmount(quantity, 'La cantidad', raw),
    item,
    ...(price === undefined
      ? {}
      : { precioUnitario: parseItemAmount(price, 'El precio', raw, { allowNegative: true }) }),
  };
}

/**
 * Un item por flag. Se separa con `|` para no pelear con las comas de los importes:
 * `001|Servicio de consultoria|1|1000|unidad`. Con cuatro partes se omite el codigo y con tres la unidad. Con
 * `@` adelante es uno guardado.
 */
export function parseItemArgument(raw: string): SavedItemJson | VoucherItemInput {
  if (raw.trim().startsWith('@')) {
    return parseSavedItemArgument(raw);
  }

  const parts = raw.split('|').map((part) => part.trim());

  if (parts.length < 3 || parts.length > 5) {
    throw new InputValidationError(`El ítem "${raw}" no es válido. ${ITEM_FORMAT_HINT}`);
  }

  const [codeOrDescription, ...rest] = parts;
  const description = parts.length === 5 ? rest.shift() : codeOrDescription;
  const [quantityPart, pricePart, unitPart] = rest;

  if (!description || !quantityPart || !pricePart) {
    throw new InputValidationError(`El ítem "${raw}" no es válido: falta la descripción, la cantidad o el precio.`);
  }

  return {
    code: parts.length === 5 ? codeOrDescription : undefined,
    description,
    quantity: parseItemAmount(quantityPart, 'La cantidad', raw),
    unit: unitPart ? resolveExportItemUnit(unitPart) : DEFAULT_EXPORT_UNIT_CODE,
    // Con signo: el 0 y los negativos (bonificacion, anticipo) se validan con la unidad (`exportItemPriceProblem`).
    unitPrice: parseItemAmount(pricePart, 'El precio', raw, { allowNegative: true }),
  };
}

/**
 * La unidad del item puede ser el codigo de ARCA (`7`) o el nombre de la tabla (`unidad`). Llega ya recortada
 * y no vacia: `parseItemArgument` usa la unidad por defecto cuando la parte falta o esta en blanco.
 */
function resolveExportItemUnit(unit: string): string | number {
  return /^\d+$/.test(unit) ? Number(unit) : unit;
}
