import { billingCommandSchema } from '../billing/billing.schemas';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import {
  formatRetryAsText,
  formatRetryConfirmationAsText,
  formatRetryDatesAsText,
} from '../pending/pending-retry.presenter';
import type { StoredPending } from '../pending/pending-store';
import { formatDiscardAsText, formatDiscardQuestionAsText, formatPendingsAsText } from '../pending/pendings.presenter';
import {
  formatCancelQuestionAsText,
  formatEditedAsText,
  formatEditQuestionAsText,
  formatScheduledAsSavedText,
  formatScheduledAsText,
  formatScheduledDetailAsText,
  formatScheduleQuestionAsText,
} from '../pending/scheduled.presenter';
import { scheduledChangeLines } from '../pending/scheduled-edit.presenter';
import type { TaskStatus } from '../scheduled-task/scheduled-task';
import {
  aloneText,
  formatActivatedAsText,
  formatActivateQuestionAsText,
  formatDeactivatedAsText,
} from '../scheduled-task/scheduled-task.presenter';

/* Los comprobantes pendientes y programados del storybook: la lista, y lo que se pregunta y lo que pasó al descartar y al reintentar. Datos ficticios. */

const UNCERTAIN: StoredPending = {
  atajo: 'fc',
  contexto: { receptorNombre: 'Juana Prueba' },
  creadoEl: '2026-11-18T14:39:56.000Z',
  enviadoAntes: false,
  enviadoEl: '2026-11-18T14:39:56.000Z',
  estado: 'sin-confirmar',
  fecha: '2026-11-18',
  id: '1a2b3c4d-0000-4000-8000-000000000001',
  intento: 1,
  moneda: 'PES',
  numero: 41,
  origen: 'emision',
  puntoVenta: 2,
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 123_435,
};
const FOUND = {
  cae: '75123456789012',
  fecha: '2026-11-17',
  moneda: 'DOL',
  receptor: 'Acme Inc.',
  totalCentavos: 10_050,
};
const DOUBTFUL: StoredPending = {
  ...UNCERTAIN,
  atajo: 'fe',
  contexto: {},
  estado: 'a-revisar',
  hallazgo: { ...FOUND, numero: 7 },
  id: '5e6f7a8b-0000-4000-8000-000000000002',
  moneda: 'DOL',
  motivo: 'dudoso',
  numero: 7,
  puntoVenta: 3,
  receptor: 'Acme Inc.',
  servicio: 'wsfex',
  tipo: 19,
  totalCentavos: 10_050,
};

const EMITTED: StoredPending = { ...UNCERTAIN, cae: FOUND.cae, estado: 'emitido' };
const SOLD = billingCommandSchema.parse({
  concept: 'servicios',
  ivaCondition: 'consumidor-final',
  shortcut: 'fc',
  totalAmount: 1234.35,
});
const REJECTED: StoredPending = {
  ...UNCERTAIN,
  error: { codigo: '10016', texto: '10016 El número o la fecha del comprobante no es el próximo a autorizar.' },
  estado: 'a-revisar',
  id: '9a0b1c2d-0000-4000-8000-000000000003',
  motivo: 'rechazado',
  numero: 42,
};
const TASK: TaskStatus = {
  active: true,
  allowed: true,
  path: '/Users/ana/Library/LaunchAgents/com.github.lcsgrz.arcli.programadas.plist',
};
const SCHEDULED: StoredPending = {
  ...UNCERTAIN,
  contexto: {
    programada: { email: { para: ['juana@example.com'] }, huella: '', para: '2026-11-28', venta: '' },
    receptorNombre: 'Juana Prueba',
  },
  entrada: { concepto: 'servicios', items: [{ cantidad: 1, descripcion: 'Abono mensual', precioUnitario: 1234.35 }] },
  estado: 'programado',
  fecha: '2026-11-28',
  id: '3c4d5e6f-0000-4000-8000-000000000004',
  numero: undefined,
};
const REPEATING: StoredPending = {
  ...SCHEDULED,
  contexto: {
    ...SCHEDULED.contexto,
    programada: {
      huella: '',
      para: '2027-01-31',
      serie: {
        id: '4d5e6f7a-0000-4000-8000-000000000005',
        mes: 0,
        primero: {
          fecha: '2027-01-31',
          servicioDesde: '2027-01-01',
          servicioHasta: '2027-01-31',
          vencimientoPago: '2027-02-10',
        },
      },
      venta: '',
    },
  },
  fecha: '2027-01-31',
  id: '4d5e6f7a-0000-4000-8000-000000000005',
};
const ACCEPTED = { from: '2026-11-19', to: '2026-12-09' };

/** `emitted`: el comprobante de los que se emitieron al reintentar. */
export function buildPendingSamples(emitted: BillingExecutionResult): string[] {
  const environment = 'produccion';
  const requested = { pending: UNCERTAIN };
  const scope = { environment, issuer: { alias: 'estudio', cuit: '30709965812' } } as const;

  return [
    formatPendingsAsText([UNCERTAIN, DOUBTFUL], environment),
    formatPendingsAsText([], environment),
    formatDiscardQuestionAsText({ pending: UNCERTAIN, seen: { kind: 'libre' } }),
    formatDiscardAsText({ environment, requested, result: { kind: 'descartado' } }),
    formatDiscardAsText({
      environment,
      requested,
      result: { cae: FOUND.cae, kind: 'ya-emitido', recovered: { unidentifiedReceiver: false } },
    }),
    formatDiscardAsText({
      environment,
      requested,
      result: { kind: 'sin-descartar', left: 120_000, reason: 'en-viaje' },
    }),
    formatDiscardAsText({
      environment,
      requested: { pending: DOUBTFUL },
      result: { kind: 'sin-descartar', reason: 'dudoso', seen: { hallazgo: FOUND, kind: 'dudoso' } },
    }),
    formatRetryDatesAsText({ accepted: ACCEPTED, pendings: [UNCERTAIN, { ...UNCERTAIN, numero: 42 }] }),
    formatRetryConfirmationAsText(
      [
        { fecha: '2026-11-29', pending: UNCERTAIN, vencimiento: '2026-11-29' },
        { cotizacion: 1450, fecha: '2026-11-18', pending: DOUBTFUL },
      ],
      environment,
      DOUBTFUL,
    ),
    formatRetryAsText(
      [
        {
          kind: 'reintentado',
          result: {
            cae: FOUND.cae,
            kind: 'emitido',
            pending: EMITTED,
            voucher: { input: SOLD, result: emitted, servicio: 'wsfe' },
          },
        },
        {
          kind: 'reintentado',
          result: { cae: '75123456789013', kind: 'ya-emitido', pending: { ...EMITTED, numero: 40 } },
        },
        { kind: 'reintentado', result: { kind: 'sin-emitir', pending: REJECTED, reason: 'rechazado' } },
        {
          kind: 'reintentado',
          result: { accepted: ACCEPTED, kind: 'sin-emitir', pending: UNCERTAIN, reason: 'fecha' },
        },
      ],
      environment,
    ),
    formatRetryAsText([{ item: { fecha: '2026-11-18', pending: UNCERTAIN }, kind: 'falta-emitir' }], environment),
    formatRetryAsText([], environment),
    formatScheduleQuestionAsText(SCHEDULED, true),
    formatActivateQuestionAsText(TASK, 1),
    formatScheduledAsSavedText({ ...scope, pending: SCHEDULED }, true),
    formatScheduledAsText([SCHEDULED, REPEATING], scope, aloneText(TASK, '2026-11-27T15:10:00.000Z')),
    formatActivatedAsText('activated', TASK, { due: 1, logPath: '/Users/ana/arcli/programadas/registro.log' }),
    formatDeactivatedAsText(true),
    formatScheduledDetailAsText({ ...scope, pending: SCHEDULED }),
    formatCancelQuestionAsText({ ...scope, pending: SCHEDULED }),
    formatEditQuestionAsText(
      SCHEDULED,
      scheduledChangeLines([{ ahora: 1234.35, antes: 1100, dato: 'total' }], { after: SCHEDULED, before: SCHEDULED }),
      true,
    ),
    formatEditedAsText({ ...scope, pending: SCHEDULED }),
    formatScheduleQuestionAsText(REPEATING, true),
    formatCancelQuestionAsText({ ...scope, pending: REPEATING }),
  ];
}
