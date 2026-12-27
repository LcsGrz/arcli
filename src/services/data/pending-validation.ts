import { z } from 'zod';

import { billingJsonInputSchema } from '../../modules/billing/billing.json-input';
import { exportJsonInputSchema } from '../../modules/export/export.json-input';
import type { NewPending, PendingEvent } from '../../modules/pending/pending-store';
import { cleanEvent, cleanNewPending } from '../../modules/pending/pending-texts';

import { parseAtBoundary } from './boundary-validation';

/**
 * Lo que entra a pendientes.db, validado antes de abrirla y ya sin los textos vacíos (pending-texts.ts). Los objetos son estrictos: una clave de más (el `Auth`, la
 * respuesta cruda, un objeto de error) no se guarda, se rechaza. Lo que sale de la solicitud lo arma y lo controla
 * src/modules/pending/pending-request.ts.
 */

const nonEmpty = z.string().min(1, 'no puede estar vacío');
const digits = z.string().regex(/^\d+$/, 'tiene que tener solo dígitos');
const cents = z.number().int().refine(Number.isSafeInteger, 'tiene que ser un entero exacto');
const voucherNumber = z.number().int().min(1).max(99_999_999);
const summary = {
  fecha: z.iso.date().optional(),
  moneda: nonEmpty.optional(),
  receptor: nonEmpty.optional(),
  totalCentavos: cents.optional(),
};
const error = z.strictObject({ codigo: nonEmpty.optional(), texto: nonEmpty });
const hallazgo = z.strictObject({ ...summary, cae: digits.optional(), diferencias: z.array(nonEmpty).optional() });

const mes = z.number().int().min(0);
const serie = z.strictObject({
  contadas: z
    .strictObject({
      fecha: mes.optional(),
      servicioDesde: mes.optional(),
      servicioHasta: mes.optional(),
      vencimientoPago: mes.optional(),
    })
    .optional(),
  id: nonEmpty,
  mes,
  primero: z.strictObject({
    fecha: z.iso.date(),
    servicioDesde: z.iso.date().optional(),
    servicioHasta: z.iso.date().optional(),
    vencimientoPago: z.iso.date().optional(),
  }),
});

const common = {
  ...summary,
  atajo: nonEmpty.optional(),
  contexto: z
    .strictObject({
      asociadoFecha: z.iso.date().optional(),
      clienteId: nonEmpty.optional(),
      condicionVenta: nonEmpty.optional(),
      descripcion: nonEmpty.optional(),
      itemsGuardados: z.array(nonEmpty.nullable()).optional(),
      paisNombre: nonEmpty.optional(),
      programada: z
        .strictObject({
          email: z.strictObject({ asunto: nonEmpty.optional(), para: z.array(nonEmpty).min(1) }).optional(),
          huella: nonEmpty,
          para: z.iso.date(),
          preciosDelDia: z.array(nonEmpty.nullable()).optional(),
          serie: serie.optional(),
          venta: nonEmpty,
        })
        .optional(),
      receptorDomicilio: nonEmpty.optional(),
      receptorNombre: nonEmpty.optional(),
    })
    .optional(),
  error: error.optional(),
  lote: z.strictObject({ id: nonEmpty, orden: z.number().int().min(1) }).optional(),
  puntoVenta: z.number().int().min(1).max(99_999),
  tipo: z.number().int().min(1).max(999),
};
const request = z.record(z.string(), z.unknown());
const billing = { ...common, entrada: billingJsonInputSchema, servicio: z.literal('wsfe') };
const exportation = { ...common, entrada: exportJsonInputSchema, servicio: z.literal('wsfex') };

const queuedPendingSchema = z.union([
  z.strictObject({ ...billing, origen: z.literal('cola') }),
  z.strictObject({ ...exportation, origen: z.literal('cola') }),
]);

const newPendingSchema = z.union([
  queuedPendingSchema,
  z.strictObject({ ...billing, origen: z.literal('emision'), solicitud: request }),
  z.strictObject({ ...exportation, origen: z.literal('emision'), solicitud: request }),
]);

const eventSchema = z.discriminatedUnion('hecho', [
  z.strictObject({
    cae: digits,
    fuente: z.enum(['consulta', 'respuesta']),
    hecho: z.literal('emitido'),
    numero: voucherNumber,
  }),
  z.strictObject({ error, hecho: z.literal('rechazado') }),
  z.strictObject({ hecho: z.literal('cortado') }),
  z.strictObject({ error, hecho: z.literal('sin-respuesta') }),
  z.strictObject({ hecho: z.literal('numero-libre') }),
  z.strictObject({ hallazgo, hecho: z.literal('numero-de-otro') }),
  z.strictObject({ hallazgo, hecho: z.literal('dudoso') }),
  z.strictObject({
    hallazgo: hallazgo.extend({ anterior: z.literal(true).optional(), numero: voucherNumber }),
    hecho: z.literal('repetida'),
  }),
  z.strictObject({
    entrada: z.union([billingJsonInputSchema, exportJsonInputSchema]).optional(),
    fecha: z.iso.date(),
    hecho: z.literal('toca'),
    totalCentavos: cents.optional(),
  }),
  z.strictObject({ error, hecho: z.literal('no-salio') }),
  z.strictObject({ hecho: z.literal('editado'), nuevo: queuedPendingSchema }),
  z.strictObject({ hecho: z.literal('es-otra-venta') }),
  // `visto` no se guarda: solo se compara.
  z.strictObject({ hecho: z.literal('descartado'), visto: z.record(z.string(), z.unknown()).optional() }),
]);

export function validateNewPending(pending: NewPending): void {
  parseAtBoundary(newPendingSchema, cleanNewPending(pending), 'El pendiente a guardar');
}

export function validatePendingEvent(event: PendingEvent): void {
  parseAtBoundary(eventSchema, cleanEvent(event), 'El cambio del pendiente');
}
