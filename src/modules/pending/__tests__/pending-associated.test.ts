import { expect, it } from 'vitest';

import type { StoredPending } from '../pending-store';
import { serializePendings } from '../pendings.presenter';

import { billingRequest, exportRequest } from './pending-store.fixtures';

const PERIOD = { periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } };

const associatedOf = (pending: Partial<StoredPending>) => {
  const base = {
    creadoEl: 'x',
    estado: 'sin-enviar',
    id: 'x',
    origen: 'cola',
    puntoVenta: 3,
    servicio: 'wsfe',
    tipo: 13,
  };
  const [{ comprobantesAsociados, periodoAsociado } = {}] = serializePendings(
    [{ ...base, ...pending } as StoredPending],
    'testing',
    [],
  ).pendientes;

  return { comprobantesAsociados, periodoAsociado };
};
const only = (atajo: string | null, tipoArca: number | null, numero: number, puntoVenta: number) => ({
  comprobantesAsociados: [{ atajo, numero, puntoVenta, tipoArca }],
  periodoAsociado: null,
});
const ISO_PERIOD = { comprobantesAsociados: [], periodoAsociado: { desde: '2026-11-01', hasta: '2026-11-15' } };

it.each<[string, Partial<StoredPending>, object]>([
  ['una factura', { entrada: { montoTotal: 1 } }, { comprobantesAsociados: [], periodoAsociado: null }],
  ['uno vaciado', {}, { comprobantesAsociados: [], periodoAsociado: null }],
  [
    'una nota enviada',
    { solicitud: billingRequest({ CbtesAsoc: [{ Cuit: '20111111112', Nro: 41, PtoVta: 2, Tipo: 51 }] }) },
    only('fa', 51, 41, 2),
  ],
  [
    'una nota enviada sobre un período',
    { solicitud: billingRequest({ PeriodoAsoc: { FchDesde: '20261101', FchHasta: '20261115' } }) },
    ISO_PERIOD,
  ],
  [
    'una nota E enviada',
    {
      servicio: 'wsfex',
      solicitud: exportRequest({
        Cmps_asoc: { Cmp_asoc: [{ Cbte_cuit: 20111111112, Cbte_nro: 12, Cbte_punto_vta: 4, Cbte_tipo: 19 }] },
      }),
    },
    only('fe', 19, 12, 4),
  ],
  [
    'sin enviar, con el punto de venta de la nota',
    { entrada: { comprobanteAsociado: { atajo: 'fc', numero: 41 } } },
    only('fc', 11, 41, 3),
  ],
  [
    'sin enviar, sobre un A que puede ser el sujeto a retención',
    { entrada: { comprobanteAsociado: { atajo: 'fa', numero: 41, puntoVenta: 2 } } },
    only('fa', null, 41, 2),
  ],
  [
    'sin enviar, por código',
    { entrada: { comprobanteAsociado: { numero: 41, puntoVenta: 2, tipo: 51 } } },
    only('fa', 51, 41, 2),
  ],
  [
    'una nota E sin enviar',
    { entrada: { comprobanteAsociado: { numero: 12 } }, servicio: 'wsfex' },
    only('fe', 19, 12, 3),
  ],
  ['sin enviar, sobre un período', { entrada: PERIOD }, ISO_PERIOD],
])('%s', (_what, pending, expected) => {
  expect(associatedOf(pending)).toEqual(expected);
});
