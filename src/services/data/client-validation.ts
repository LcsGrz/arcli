import { z } from 'zod';

import { parseCuit } from '../../lib/identity/cuit';
import { parseDni } from '../../lib/identity/dni';
import { documentTypeCode } from '../../modules/billing/arca-codes';
import { normalizeClientAlias } from '../../modules/clients/client-rules';
import type { ClientChanges, ClientData } from '../../modules/clients/client-store';

import { parseAtBoundary } from './boundary-validation';

/**
 * Lo que entra a clientes.db, validado en el borde del adaptador (CLIENTES-1) antes de abrir la base, y normalizado
 * como se guarda: textos en NFC, el alias como lo deja `normalizeClientAlias` y los emails sin repetir. Lo vacío no se
 * guarda como `''`: no va.
 */

const SUBJECT = 'El cliente a guardar';

/** CUIT, CUIL y DNI: los documentos de un cliente de A/B/C, con su código de ARCA (80, 86 y 96). */
const DOCUMENT_TYPES = {
  cuil: documentTypeCode('cuil'),
  cuit: documentTypeCode('cuit'),
  dni: documentTypeCode('dni'),
} as const;

const text = z
  .string()
  .refine((value) => value.trim() !== '', 'no puede estar vacío')
  .transform((value) => value.normalize('NFC'));
const digits = z.string().regex(/^\d+$/, 'tiene que tener solo dígitos');
const code = z.number().int().min(1);
const record = z.record(z.string(), z.unknown());

const alias = z.string().transform((raw, context) => {
  const normalized = normalizeClientAlias(raw);

  if (!normalized.ok) {
    context.addIssue({ code: 'custom', message: normalized.reason });

    return z.NEVER;
  }

  return normalized.value;
});

/** El mismo email con otras mayúsculas es el mismo: va una vez, como se escribió primero. */
const emails = z.array(text).transform((values) => {
  const seen = new Set<string>();

  return values.filter((value) => {
    const key = normalizeEmail(value);

    return seen.has(key) ? false : (seen.add(key), true);
  });
});

/** Cada dato por separado, sin las reglas entre datos: lo que se valida de los cambios de `update`. */
const clientFields = z.object({
  alias: alias.optional(),
  condicionIva: code.optional(),
  contacto: text.optional(),
  cuitPais: digits.optional(),
  domicilio: text.optional(),
  emails: emails.optional(),
  extras: record.optional(),
  idImpositivo: text.optional(),
  nombre: text.optional(),
  nombreFantasia: text.optional(),
  notas: text.optional(),
  numeroDocumento: digits.optional(),
  padronConsultadoEl: z.iso.datetime().optional(),
  pais: code.optional(),
  telefono: text.refine((value) => /\d/.test(value), 'tiene que tener algún número').optional(),
  tipoDocumento: z
    .number()
    .refine((value) => Object.values(DOCUMENT_TYPES).includes(value), 'tiene que ser 80 (CUIT), 86 (CUIL) o 96 (DNI)')
    .optional(),
  valoresPorDefecto: z.strictObject({ abc: record.optional(), e: record.optional() }).optional(),
});

/** Que el número sea un documento de ese tipo: con las reglas de siempre de `--cuit`, `--cuil` y `--dni`. */
function validDocument(tipo: number, numero: string): boolean {
  if (tipo === DOCUMENT_TYPES.dni) {
    const parsed = parseDni(numero);

    return parsed.ok && parsed.value === numero;
  }

  const parsed = parseCuit(numero);

  return parsed.ok && parsed.value === numero;
}

/** Las reglas entre datos (diseño, sección 2): las mismas al crear y en lo que queda después de `update`. */
const clientSchema = clientFields.superRefine((client, context) => {
  const { cuitPais, idImpositivo, nombre, numeroDocumento, pais, tipoDocumento } = client;

  if ((tipoDocumento === undefined) !== (numeroDocumento === undefined)) {
    context.addIssue({
      code: 'custom',
      message: 'el tipo y el número de documento van juntos',
      path: [tipoDocumento === undefined ? 'tipoDocumento' : 'numeroDocumento'],
    });
  } else if (
    tipoDocumento !== undefined &&
    numeroDocumento !== undefined &&
    !validDocument(tipoDocumento, numeroDocumento)
  ) {
    context.addIssue({ code: 'custom', message: 'no es un documento válido de ese tipo', path: ['numeroDocumento'] });
  }

  if (nombre === undefined && numeroDocumento === undefined) {
    context.addIssue({ code: 'custom', message: 'falta la razón social o el documento', path: ['nombre'] });
  }

  if ((cuitPais !== undefined || idImpositivo !== undefined) && pais === undefined) {
    context.addIssue({ code: 'custom', message: 'falta el país del cliente del exterior', path: ['pais'] });
  }
});

/** El email como se compara: sin espacios a los costados y en minúsculas (`contactos.valor_normalizado`). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** El teléfono como se compara: solo los dígitos. */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

/** Un cliente entero, normalizado como se guarda; uno inválido, `InputValidationError` con los campos. */
export function validateClient(data: ClientData): ClientData {
  const parsed = parseAtBoundary(clientSchema, data, SUBJECT);

  return withoutEmptyLists(parsed);
}

/** Los cambios de `update`, cada dato por separado (lo que se vacía con `null` no se mira): antes de abrir la base. */
export function validateClientChanges(changes: ClientChanges): void {
  const present = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== null));

  parseAtBoundary(clientFields, present, SUBJECT);
}

/** Lo que el store agrega al guardar: no son datos del cliente. */
const STORED_ONLY = new Set(['createdAt', 'id', 'lastUsedAt', 'updatedAt']);

/**
 * Los datos de `stored` (sin lo que agrega el store) con `changes`: lo que no está no cambia y `null` lo vacía. Sin
 * validar.
 */
export function applyClientChanges(stored: ClientData, changes: ClientChanges): ClientData {
  const merged: Record<string, unknown> = Object.fromEntries(
    Object.entries(stored).filter(([key]) => !STORED_ONLY.has(key)),
  );

  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete merged[key];
    } else if (value !== undefined) {
      merged[key] = value;
    }
  }

  return merged as ClientData;
}

/** Una lista vacía de emails es "no tiene": no va. */
function withoutEmptyLists(client: z.output<typeof clientSchema>): ClientData {
  const { emails: list, ...rest } = client;

  return list === undefined || list.length === 0 ? rest : { ...rest, emails: list };
}
