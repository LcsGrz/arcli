import { z } from 'zod';

import type { ArcliDataCorrection, VoucherRecord } from '../../modules/vouchers/voucher-record-store';

import { parseAtBoundary } from './boundary-validation';

/**
 * Lo que entra a comprobantes.db, validado en el borde del adaptador (LIBRO-1) antes de abrir la base.
 */

const isoDate = z.iso.date();
const cents = z.number().int().refine(Number.isSafeInteger, 'tiene que ser un entero exacto');
const digits = z.string().regex(/^\d+$/, 'tiene que tener solo dígitos');
/** Como el CHECK de `cotizacion`: sin signo y con 6 decimales (`1515.500000`). */
const sixDecimals = z.string().regex(/^\d+\.\d{6}$/, 'tiene que ser un decimal con 6 decimales, como 1515.500000');
/** Los ítems: con 6 decimales; con signo, por si un renglón resta. */
const itemDecimal = z.string().regex(/^-?\d+\.\d{6}$/, 'tiene que ser un decimal con 6 decimales, como 2.500000');
const nonEmpty = z.string().min(1, 'no puede estar vacío');
const positive = z.number().int().min(0);

/**
 * Lo que entra a la base, validado en el borde del adaptador con los mismos límites que los CHECK del esquema: uno
 * inválido lanza un error claro con el campo, y no un CHECK crudo de SQLite. Lo vacío no se guarda como `''`: no va.
 *
 * @internal Exportada para sqlite-received-store.ts.
 */
export const recordSchema = z.object({
  actividades: z.array(z.number().int()).optional(),
  alicuotasIva: z
    .array(z.object({ alicuotaId: z.number().int(), baseCentavos: cents, importeCentavos: cents }))
    .optional(),
  asociados: z
    .array(
      z.object({
        cuit: digits.optional(),
        fecha: isoDate.optional(),
        numero: positive,
        puntoVenta: positive,
        tipo: positive,
      }),
    )
    .optional(),
  cae: digits,
  caeVencimiento: isoDate.optional(),
  concepto: z.number().int().optional(),
  condicionVenta: nonEmpty.optional(),
  cotizacion: sixDecimals.optional(),
  cotizacionFecha: isoDate.optional(),
  descripcion: nonEmpty.optional(),
  detalleCompleto: z.boolean().optional(),
  documentos: z
    .array(
      z.object({
        clase: nonEmpty,
        contenido: z.unknown().refine((value) => value !== undefined, 'falta el contenido'),
        operacion: nonEmpty.optional(),
      }),
    )
    .optional(),
  exentoCentavos: cents.optional(),
  exportacion: z
    .object({
      formaPago: nonEmpty.optional(),
      idSolicitud: z.number().int().optional(),
      idioma: z.number().int().optional(),
      incoterm: nonEmpty.optional(),
      incotermDescripcion: nonEmpty.optional(),
      observaciones: nonEmpty.optional(),
      observacionesComerciales: nonEmpty.optional(),
      permisoExistente: nonEmpty.optional(),
      tipoExpo: z.number().int().optional(),
    })
    .optional(),
  extras: z.record(z.string(), z.unknown()).optional(),
  fecha: isoDate,
  fuente: nonEmpty,
  items: z
    .array(
      z.object({
        alicuotaIvaId: z.number().int().optional(),
        bonificacion: itemDecimal.optional(),
        cantidad: itemDecimal.optional(),
        codigo: nonEmpty.optional(),
        descripcion: nonEmpty.optional(),
        enviadoAArca: z.boolean(),
        precioUnitario: itemDecimal.optional(),
        total: itemDecimal.optional(),
        unidad: z.number().int().optional(),
      }),
    )
    .optional(),
  ivaCentavos: cents.optional(),
  loteId: nonEmpty.optional(),
  clienteId: nonEmpty.optional(),
  mismaMoneda: z.boolean().optional(),
  moneda: nonEmpty.optional(),
  netoCentavos: cents.optional(),
  noGravadoCentavos: cents.optional(),
  numero: z.number().int().min(1).max(99_999_999),
  observacionesArca: z.array(z.string()).optional(),
  opcionales: z.array(z.object({ opcionalId: nonEmpty, valor: z.string().optional() })).optional(),
  periodoAsociadoDesde: isoDate.optional(),
  periodoAsociadoHasta: isoDate.optional(),
  permisos: z.array(z.object({ destino: z.number().int().optional(), permiso: nonEmpty })).optional(),
  puntoVenta: z.number().int().min(1).max(99_999),
  receptorCondicionIva: z.number().int().optional(),
  receptorCuitPais: digits.optional(),
  receptorDomicilio: nonEmpty.optional(),
  receptorIdImpositivo: nonEmpty.optional(),
  receptorNombre: nonEmpty.optional(),
  receptorNumeroDocumento: digits.optional(),
  receptorPais: z.number().int().optional(),
  receptorTipoDocumento: z.number().int().optional(),
  resultado: nonEmpty.optional(),
  servicio: nonEmpty,
  servicioDesde: isoDate.optional(),
  servicioHasta: isoDate.optional(),
  tipo: z.number().int().min(1).max(999),
  totalCentavos: cents,
  tributos: z
    .array(
      z.object({
        alicuota: z
          .string()
          .regex(/^\d+(\.\d+)?$/, 'tiene que ser un decimal, como 3.5')
          .optional(),
        baseCentavos: cents.optional(),
        descripcion: nonEmpty.optional(),
        importeCentavos: cents,
        tributoId: z.number().int(),
      }),
    )
    .optional(),
  tributosCentavos: cents.optional(),
  vencimientoPago: isoDate.optional(),
});

/** El último número de `ultimos_numeros`: 0 es "todavía ninguno". */
const lastNumberSchema = z.object({
  numero: z.number().int().min(0).max(99_999_999),
  puntoVenta: z.number().int().min(1).max(99_999),
  tipo: z.number().int().min(1).max(999),
});

export function validateRecord(record: VoucherRecord): void {
  parseAtBoundary(recordSchema, record, 'El comprobante a guardar');
}

export function validateLastNumber(tipo: number, puntoVenta: number, numero: number): void {
  parseAtBoundary(lastNumberSchema, { numero, puntoVenta, tipo }, 'El último número a guardar');
}

/** Un período de fechas del comprobante (`YYYY-MM-DD`, los dos días incluidos): `desde` no puede ser posterior. */
const periodSchema = z
  .object({ desde: isoDate, hasta: isoDate })
  .refine(({ desde, hasta }) => desde <= hasta, { message: 'no puede ser anterior a desde', path: ['hasta'] });

export function validatePeriod(desde: string, hasta: string): void {
  parseAtBoundary(periodSchema, { desde, hasta }, 'El período a leer');
}

const clientLinkSchema = z.object({
  cae: digits,
  clienteId: z.string().trim().min(1, 'vacío'),
});

/** `linkClient` (CLIENTES-1 PR 5): un CAE de dígitos y el id del cliente no vacío. Devuelve el id como se guarda. */
export function validateClientLink(cae: string, clienteId: string): string {
  return parseAtBoundary(clientLinkSchema, { cae, clienteId }, 'El vínculo con el cliente').clienteId.toLowerCase();
}

const correctionText = nonEmpty.nullable().optional();

const correctionSchema = z.object({
  cae: digits,
  correction: z.strictObject({
    condicionVenta: correctionText,
    descripcion: correctionText,
    // Solo las claves de ARCLI: las de ARCA (`wsfex`) no se corrigen, se reemplazarían enteras.
    extras: z.record(z.string().regex(/^arcli\./), z.unknown()).optional(),
    receptorDomicilio: correctionText,
    receptorNombre: correctionText,
  }),
});

/** `correctArcliData`: un CAE de dígitos, textos no vacíos (`null` vacía el dato) y claves de `extras` `arcli.*`. */
export function validateArcliCorrection(cae: string, correction: ArcliDataCorrection): void {
  parseAtBoundary(correctionSchema, { cae, correction }, 'El cambio de lo guardado');
}
