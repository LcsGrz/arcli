import type { StoredPending } from '../pending/pending-store';
import { formatDiscardAsText, formatDiscardQuestionAsText, formatPendingsAsText } from '../pending/pendings.presenter';

/* Los comprobantes pendientes del storybook: la lista, la pregunta y lo que pasó al descartar. Datos ficticios. */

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

export function buildPendingSamples(): string[] {
  const environment = 'produccion';
  const requested = { pending: UNCERTAIN };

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
  ];
}
