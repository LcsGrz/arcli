import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { CUIT_LENGTH_REASON, parseCuit } from '../../lib/identity/cuit';
import { DNI_LENGTH_REASON, parseDni, parseDniNumber } from '../../lib/identity/dni';
import { parseDocumentNumber, withoutDocumentSeparators } from '../../lib/numbers/strict-integer';
import { defined } from '../../lib/objects/defined';
import { documentTypeCode, ivaConditionCode } from '../billing/arca-codes';
import { billingIvaConditionSchema } from '../billing/billing.schemas';
import { ARGENTINA_COUNTRY_CODE, resolveExportDestinationCountry } from '../export/export.catalogs';
import type { ExportCountry } from '../export/export.types';

import { type HabitualChanges, type HabitualKey, parseHabitualInput } from './client-habitual';
import { normalizeClientAlias, normalizeClientEmail } from './client-rules';
import type { ClientChanges, ClientData } from './client-store';

/**
 * Lo que escribió quien usa el CLI para agregar o editar un cliente (CLIENTES-1 PR 2), sin saber de dónde vino: los
 * flags de `arcli clientes agregar` y `editar`, y mañana el asistente. Cada dato como texto, tal cual; lo que no se
 * pasó no está. Reglas propias de ARCLI salvo las que nombran su fuente.
 */
export interface ClientInput {
  readonly alias?: string;
  /** El valor de `--iva-receptor` (`responsable-inscripto`): quien llama ya juntó `--iva-receptor`, `--ir` y `--ir-*`. */
  readonly condicionIva?: string;
  readonly contacto?: string;
  readonly cuil?: string;
  readonly cuit?: string;
  /** E: el CUIT del país, con o sin guiones. */
  readonly cuitPais?: string;
  readonly dni?: string;
  readonly domicilio?: string;
  /** En el orden en que se pasaron. En `editar`, reemplazan la lista entera. */
  readonly emails?: readonly string[];
  /**
   * Los valores habituales, como texto y con las claves de `--cargar` (`--alicuota` es `alicuotaIva`): van a la familia
   * del cliente (`habitualFamilyOf`).
   */
  readonly habitual?: Partial<Readonly<Record<HabitualKey, string>>>;
  readonly idImpositivo?: string;
  /** La razón social. */
  readonly nombre?: string;
  readonly nombreFantasia?: string;
  readonly notas?: string;
  /** E: el código de ARCA (`212`) o el nombre del país, si quien llama tiene la tabla de países. */
  readonly paisDestino?: string;
  readonly telefono?: string;
}

/** Lo que `editar` puede vaciar (`--sin-alias`, `--sin-email`…): el nombre de su dato en `ClientData`. */
export const CLEARABLE_CLIENT_FIELDS = [
  'alias',
  'contacto',
  'domicilio',
  'emails',
  'nombreFantasia',
  'notas',
  'telefono',
] as const satisfies ReadonlyArray<keyof ClientData>;

export type ClearableClientField = (typeof CLEARABLE_CLIENT_FIELDS)[number];

/** Lo de `editar`: los datos que cambian y los que se vacían. */
export interface ClientEditInput extends ClientInput {
  readonly clear?: readonly ClearableClientField[];
  /** Los valores habituales que se vacían (`--sin-moneda`…). */
  readonly clearHabitual?: readonly HabitualKey[];
}

/** De dónde sacar la tabla de países de ARCA, para un `paisDestino` escrito por nombre. Sin ella, solo el código. */
export type ClientCountries = () => Promise<readonly ExportCountry[]>;

/** El dato de `ClientInput` con que se escribe cada campo, para nombrarlo en el error (`detalles.campo`). */
type InputField = keyof ClientInput | 'documento';

function invalid(field: InputField, message: string, suggestion?: string): InputValidationError {
  return new InputValidationError(message, { campo: field }, suggestion);
}

/** Cómo se dice que un texto no puede quedar vacío, con su género y número. */
type TextField = 'contacto' | 'domicilio' | 'idImpositivo' | 'nombre' | 'nombreFantasia' | 'notas' | 'telefono';

const EMPTY_TEXT: Readonly<Record<TextField, string>> = {
  contacto: 'El contacto no puede estar vacío.',
  domicilio: 'El domicilio no puede estar vacío.',
  idImpositivo: 'El ID impositivo no puede estar vacío.',
  nombre: 'La razón social no puede estar vacía.',
  nombreFantasia: 'El nombre de fantasía no puede estar vacío.',
  notas: 'Las notas no pueden estar vacías.',
  telefono: 'El teléfono no puede estar vacío.',
};

/** Un texto con algo escrito, sin espacios a los costados. */
function requiredText(field: TextField, value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed === '') {
    throw invalid(field, EMPTY_TEXT[field]);
  }

  return trimmed;
}

const DOCUMENT_FIELDS = ['cuit', 'cuil', 'dni'] as const;

/**
 * El documento: uno solo de CUIT, CUIL o DNI, con las reglas de siempre de `--cuit`, `--cuil` y `--dni` (`parseCuit`
 * con el dígito verificador y `parseDni`, de 6 a 8 dígitos, propias de ARCLI).
 */
function parseDocument(input: ClientInput): Pick<ClientData, 'numeroDocumento' | 'tipoDocumento'> {
  const given = DOCUMENT_FIELDS.filter((field) => input[field] !== undefined);

  if (given.length > 1) {
    throw invalid(
      'documento',
      `${given.map((field) => `\`--${field}\``).join(' y ')} juntos no: un cliente tiene un solo documento.`,
      'Dejá uno: `--cuit`, `--cuil` o `--dni`.',
    );
  }

  const [field] = given;

  if (field === undefined) {
    return {};
  }

  const raw = (input[field] ?? '').trim();

  if (raw === '') {
    throw invalid(field, `\`--${field}\` vacío no es un documento válido.`);
  }

  // Como `--dni`, `--cuit` y `--cuil` al facturar (`parseDniNumber`, `parseDocumentNumber`): con guiones, puntos o espacios, y sin los
  // ceros de adelante, que ARCA no guarda (`DocNro` es un número). Así `findByReceiver` encuentra lo emitido.
  const parsed = field === 'dni' ? parseDniNumber(raw) : parseDocumentNumber(raw);

  if (parsed === undefined) {
    throw invalid(
      field,
      describeInvalidInput(`\`--${field}\``, field === 'dni' ? DNI_LENGTH_REASON : CUIT_LENGTH_REASON, raw),
    );
  }

  const digits = String(parsed);

  if (field === 'dni') {
    const dni = parseDni(digits);

    if (!dni.ok) {
      throw invalid('dni', describeInvalidInput('`--dni`', dni.reason, raw));
    }

    return { numeroDocumento: dni.value, tipoDocumento: documentTypeCode('dni') };
  }

  const cuit = parseCuit(digits);

  if (!cuit.ok) {
    throw invalid(field, describeInvalidInput(`\`--${field}\``, cuit.reason, raw));
  }

  return { numeroDocumento: cuit.value, tipoDocumento: documentTypeCode(field) };
}

function parseAlias(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const alias = normalizeClientAlias(raw);

  if (!alias.ok) {
    throw invalid('alias', `El alias ${alias.reason}.`, 'Usá un nombre corto para reconocerlo, como `acme`.');
  }

  return alias.value;
}

function parseEmails(raw: readonly string[] | undefined): string[] | undefined {
  return raw?.map((value) => {
    const email = normalizeClientEmail(value);

    if (email === undefined) {
      throw invalid('emails', `El email "${value.trim()}" no es válido.`, 'Escribilo como `nombre@dominio.com`.');
    }

    return email;
  });
}

/** El valor de `--iva-receptor` como el código de ARCA que se guarda; los valores son los de facturar. */
function parseIvaCondition(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const parsed = billingIvaConditionSchema.safeParse(raw.trim().toLowerCase());

  if (!parsed.success) {
    throw invalid(
      'condicionIva',
      `La condición de IVA "${raw.trim()}" no existe.`,
      `Usá uno de: ${billingIvaConditionSchema.options.join(', ')}.`,
    );
  }

  return ivaConditionCode(parsed.data);
}

/** El CUIT del país: 11 dígitos, con o sin guiones (ARCA los informa en DST_CUIT; ARCLI no tiene la tabla sin red). */
function parseCountryCuit(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const digits = withoutDocumentSeparators(raw);

  if (!/^\d{11}$/.test(digits)) {
    throw invalid('cuitPais', `\`--cuit-pais\` ${raw.trim()} no es válido: tiene que tener 11 dígitos.`);
  }

  return digits;
}

const ARGENTINA_IS_NOT_FOREIGN = 'Argentina no es un país del exterior: un cliente de acá va con su CUIT, CUIL o DNI.';

/**
 * El país del exterior escrito como código de ARCA (`212`): se toma sin la tabla, que necesita red y certificado. Uno
 * escrito por nombre no se resuelve acá (`resolveClientCountry`, después de lo que se valida sin red): `undefined`.
 * Argentina no.
 */
function parseCountryCode(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim();

  if (trimmed === undefined || !/^\d+$/.test(trimmed)) {
    return undefined;
  }

  const code = Number(trimmed);

  if (code === 0) {
    throw invalid('paisDestino', '`--pais-destino` 0 no es un país.');
  }

  if (code === ARGENTINA_COUNTRY_CODE) {
    throw invalid('paisDestino', ARGENTINA_IS_NOT_FOREIGN);
  }

  return code;
}

/** El nombre del país, si `paisDestino` no es un código: lo que queda para resolver con la tabla de ARCA. */
function countryNameOf(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();

  return trimmed === undefined || /^\d+$/.test(trimmed) ? undefined : trimmed;
}

/**
 * El código de un país escrito por nombre, con la tabla de ARCA y la regla de la E (`resolveExportDestinationCountry`),
 * como `fe`. Sin la tabla, un error que pide el código. Argentina, el mismo error que con el código 200.
 */
export async function resolveClientCountry(name: string, countries?: ClientCountries): Promise<number> {
  if (!countries) {
    throw invalid(
      'paisDestino',
      `\`--pais-destino\` "${name}" tiene que ser el código de ARCA del país.`,
      'Por ejemplo, 212 para Estados Unidos. Están todos en el asistente: `arcli` > "Emitir factura" > "Factura de exportación E".',
    );
  }

  const table = await countries();
  const argentina = table.find(
    (country) => country.code === ARGENTINA_COUNTRY_CODE && country.name.trim().toLowerCase() === name.toLowerCase(),
  );

  if (argentina) {
    throw invalid('paisDestino', ARGENTINA_IS_NOT_FOREIGN);
  }

  try {
    return resolveExportDestinationCountry(name, table).code;
  } catch (error) {
    if (error instanceof InputValidationError) {
      throw new InputValidationError(error.message, { campo: 'paisDestino' }, error.suggestion);
    }

    throw error;
  }
}

/** Los datos que se pasaron, validados sin red y como se guardan; lo que no se pasó no está. */
function parseClientFields(input: ClientInput): ClientData {
  const data: ClientData = {
    ...parseDocument(input),
    alias: parseAlias(input.alias),
    condicionIva: parseIvaCondition(input.condicionIva),
    contacto: requiredText('contacto', input.contacto),
    cuitPais: parseCountryCuit(input.cuitPais),
    domicilio: requiredText('domicilio', input.domicilio),
    emails: parseEmails(input.emails),
    idImpositivo: requiredText('idImpositivo', input.idImpositivo),
    nombre: requiredText('nombre', input.nombre),
    nombreFantasia: requiredText('nombreFantasia', input.nombreFantasia),
    notas: requiredText('notas', input.notas),
    pais: parseCountryCode(input.paisDestino),
    telefono: requiredText('telefono', input.telefono),
  };

  return defined(data) as ClientData;
}

/**
 * Lo que se valida sin red, y lo que queda para después: `countryName`, un país escrito por nombre, que se resuelve con
 * `resolveClientCountry` cuando ya pasó todo lo local (duplicados, que el cliente exista).
 */
export interface ParsedClient<T> {
  readonly countryName?: string;
  readonly data: T;
  /** Los valores habituales validados: se aplican con la familia del cliente (`applyHabitualChanges`). */
  readonly habitual: HabitualChanges;
}

/**
 * Un cliente nuevo desde lo que se escribió, sin red. Uno del exterior con CUIT del país o ID impositivo necesita el
 * país. Lo mínimo para guardar (`assertClientCanBeSaved`) se mira después del padrón, que puede traer la razón social.
 */
export function parseClientInput(input: ClientInput): ParsedClient<ClientData> {
  const data = parseClientFields(input);
  const countryName = countryNameOf(input.paisDestino);
  const habitual = parseHabitualInput({ values: input.habitual });

  if ((data.cuitPais !== undefined || data.idImpositivo !== undefined) && input.paisDestino === undefined) {
    throw invalid(
      'paisDestino',
      'Un cliente del exterior con CUIT del país o ID impositivo necesita el país.',
      'Sumá `--pais-destino` con el código de ARCA del país.',
    );
  }

  return countryName === undefined ? { data, habitual } : { countryName, data, habitual };
}

/**
 * `parseClientInput` con el país por nombre ya resuelto. En una llamada, para los tests: los casos de uso
 * resuelven el país después de lo local (`withCountry`).
 *
 * @internal
 */
export async function clientDataFromInput(input: ClientInput, countries?: ClientCountries): Promise<ClientData> {
  const { countryName, data } = parseClientInput(input);

  return countryName === undefined ? data : { ...data, pais: await resolveClientCountry(countryName, countries) };
}

/**
 * Lo mínimo para guardar un cliente: la razón social o el documento (decidido el 3/12, la regla del store de PR 1,
 * `client-validation.ts`). Se mira acá para decirlo con los flags y antes de abrir la base.
 */
export function assertClientCanBeSaved(data: ClientData): void {
  if (data.nombre === undefined && data.numeroDocumento === undefined) {
    throw invalid(
      'nombre',
      'Falta la razón social o el documento del cliente.',
      'Usá `--nombre`, o su documento con `--cuit`, `--cuil` o `--dni`.',
    );
  }
}

/**
 * Los cambios de `editar`, sin red: solo lo que se pasó, y lo de `clear` en `null` (se vacía). `emails` reemplaza la
 * lista. Un dato que se pasa y se vacía a la vez es un error. Sin nada que cambiar, `{}` (y sin `countryName`).
 */
export function parseClientEditInput(input: ClientEditInput): ParsedClient<ClientChanges> {
  const { clear = [], clearHabitual, ...given } = input;
  const data = parseClientFields(given);
  const habitual = parseHabitualInput({ clear: clearHabitual, values: given.habitual });
  const countryName = countryNameOf(given.paisDestino);
  const both = clear.find((field) => data[field] !== undefined);

  if (both !== undefined) {
    throw invalid(both, `\`${clearFlagOf(both)}\` y \`${setFlagOf(both)}\` juntos no: o se cambia o se vacía.`);
  }

  const changes = { ...data, ...Object.fromEntries(clear.map((field) => [field, null])) };

  return countryName === undefined ? { data: changes, habitual } : { countryName, data: changes, habitual };
}

/**
 * `parseClientEditInput` con el país por nombre ya resuelto. En una llamada, para los tests: los casos de uso
 * resuelven el país después de lo local (`withCountry`).
 *
 * @internal
 */
export async function clientChangesFromInput(
  input: ClientEditInput,
  countries?: ClientCountries,
): Promise<ClientChanges> {
  const { countryName, data } = parseClientEditInput(input);

  return countryName === undefined ? data : { ...data, pais: await resolveClientCountry(countryName, countries) };
}

/** El flag que vacía ese dato, para los mensajes: `emails` es `--sin-email`. */
function clearFlagOf(field: ClearableClientField): string {
  return `--sin-${flagWord(field)}`;
}

function setFlagOf(field: ClearableClientField): string {
  return `--${flagWord(field)}`;
}

function flagWord(field: ClearableClientField): string {
  return field === 'emails' ? 'email' : field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
