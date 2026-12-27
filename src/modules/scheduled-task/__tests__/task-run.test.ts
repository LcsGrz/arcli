import { expect, it } from 'vitest';

import type { StoredPending } from '../../pending/pending-store';
import type { ScheduledRun } from '../../pending/scheduled.presenter';
import { reportTaskRun } from '../task-run';

/** Lo que dicen la notificación y el registro de una vuelta con varios. */
const NOW = new Date('2026-11-20T15:00:00.000Z');
const RECEIVER = '20304050607';

const pending = (numero: number, estado: 'emitido' | 'sin-enviar'): StoredPending =>
  ({
    contexto: { receptorNombre: 'Pérez SA' },
    estado,
    id: `id-${numero}`,
    numero,
    puntoVenta: 3,
    receptor: RECEIVER,
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: 100_000,
  }) as unknown as StoredPending;
const runOf = (issued: number, notIssued: number, changes: Partial<ScheduledRun> = {}) =>
  ({
    environment: 'produccion',
    issuer: { cuit: '20111111112' },
    notices: [],
    reports: [
      ...Array.from({ length: issued }, (_, index) => ({
        kind: 'reintentado',
        result: { cae: '1', kind: 'emitido', pending: pending(index + 1, 'emitido') },
      })),
      ...Array.from({ length: notIssued }, (_, index) => ({
        kind: 'reintentado',
        result: { kind: 'sin-emitir', pending: pending(index + 50, 'sin-enviar'), reason: 'arca-no-responde' },
      })),
    ],
    ...changes,
  }) as unknown as ScheduledRun;
const report = (runs: readonly ScheduledRun[], hasManyIssuers = false) => {
  const { log, notification } = reportTaskRun(runs, { hasManyIssuers, memory: undefined, now: NOW });

  return { lines: notification?.replaceAll('\u00a0', ' ').split('\n'), log };
};

it('con muchos nombra 3 y cuenta el resto; el registro los tiene todos', () => {
  const { lines, log } = report([runOf(5, 4)]);

  expect(lines).toEqual([
    'Factura C 00003-00000050 por $ 1.000: no se emitió.',
    'Factura C 00003-00000051 por $ 1.000: no se emitió.',
    'Factura C 00003-00000052 por $ 1.000: no se emitió.',
    'Y 1 más.',
    'Miralo con arcli programadas.',
    'Se emitió Factura C 00003-00000001 por $ 1.000.',
    'Se emitió Factura C 00003-00000002 por $ 1.000.',
    'Se emitió Factura C 00003-00000003 por $ 1.000.',
    'Y 2 más.',
  ]);
  expect(log).toHaveLength(9);
});

it('nunca dice a quién, ni en la notificación ni en el registro', () => {
  const said = JSON.stringify(report([runOf(1, 1), runOf(0, 0, { left: [pending(90, 'sin-enviar')] })]));

  expect(said).toContain('1 programado sin resolver.');
  expect(said).not.toContain('Pérez');
  expect(said.replace(/\D/g, '')).not.toContain(RECEIVER);
});

it('con varios CUIT dice de cuál es cada uno', () => {
  const studio = { issuer: { alias: 'estudio', cuit: '30709965812' } };

  expect(report([runOf(1, 1, studio), runOf(1, 0)], true).lines).toEqual([
    'Factura C 00003-00000050 por $ 1.000 con estudio: no se emitió.',
    'Miralo con arcli programadas.',
    'Se emitió Factura C 00003-00000001 por $ 1.000 con estudio.',
    'Se emitió Factura C 00003-00000001 por $ 1.000 con 20-11111111-2.',
  ]);
  expect(JSON.stringify(report([runOf(1, 1, studio)]))).not.toContain('estudio');
});

it('sin nada que contar no hay notificación ni registro', () => {
  expect(report([runOf(0, 0)])).toEqual({ lines: undefined, log: [] });
});
