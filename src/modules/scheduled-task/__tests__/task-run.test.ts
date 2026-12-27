import { describe, expect, it } from 'vitest';

import { AppError, ConfigurationError } from '../../../lib/errors/app-error';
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
  const { log, notification } = reportTaskRun(runs, {
    bind: (_run, part) => part(),
    hasManyIssuers,
    memory: undefined,
    now: NOW,
  });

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

it('esconde la dirección aunque el servidor la devuelva con otras mayúsculas', () => {
  const email = { error: { message: 'El servidor no aceptó ana+1@ficticia.test: no existe.' }, sent: true, to: [] };
  const issued = {
    ...pending(1, 'emitido'),
    contexto: { programada: { email: { para: ['Ana+1@Ficticia.test'] } } },
  };
  const response = { errors: [], events: [], observaciones: [] };
  const run = runOf(0, 0, {
    reports: [
      { kind: 'reintentado', result: { kind: 'emitido', pending: issued, voucher: { result: { email, response } } } },
    ] as unknown as ScheduledRun['reports'],
  });
  const { log } = report([run]);

  expect(log.join(' ')).toContain('no aceptó el receptor: no existe.');
  expect(log.join(' ')).not.toMatch(/ficticia/i);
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

it('si no se pudo leer lo guardado no dice que hay uno esperando', () => {
  const unread = { failure: { error: new AppError('La base está dañada.', { code: 'LOCAL_DATA_ERROR' }) } };
  const { lines, log } = report([runOf(0, 0, unread)]);

  expect(lines).toEqual(['No se pudieron leer los comprobantes programados.', 'Miralo con arcli programadas.']);
  expect(log).toEqual([expect.stringContaining('La base está dañada.')]);
});

it('un motivo sin punto final no se pega con lo que sigue', () => {
  const failure = { count: 1, error: new ConfigurationError('La ruta del certificado no existe: .../no/existe.crt') };

  expect(report([runOf(0, 0, { failure })]).log[0]).toContain('no existe: .../no/existe.crt. Sigue programado.');
});

it('solo la falta de conexión promete que se prueba cada hora', () => {
  const failing = (code: 'ARCA_UNAVAILABLE' | 'CERTIFICATE_EXPIRED', count: number) =>
    runOf(0, 0, { failure: { count, error: new AppError('No.', { code }) } });

  expect(report([failing('ARCA_UNAVAILABLE', 2), failing('CERTIFICATE_EXPIRED', 1)]).lines).toEqual([
    '1 programado no pudo salir.',
    '2 programados todavía no salieron: se prueba cada hora.',
    'Miralo con arcli programadas.',
  ]);
});

describe('los avisos de uno ya emitido', () => {
  const issued = (pendingRecord: object, localRecord: object, more: object = {}) =>
    ({
      ...runOf(0, 0, { notices: ['"Abono" va con el precio de hoy.'] }),
      reports: [
        {
          kind: 'reintentado',
          result: {
            cae: '75123456789012',
            kind: 'emitido',
            pending: pending(7, 'emitido'),
            voucher: {
              result: {
                environment: 'produccion',
                localRecord,
                payload: { PtoVta: 3 },
                pendingRecord,
                response: { arcaNumber: 7, cae: '75123456789012', errors: [], events: [], observaciones: [], ...more },
                voucherKind: { shortcut: 'fc' },
                warnings: [`El CUIT ${RECEIVER} (20-30405060-7), Pérez SA, no figura en el padrón.`],
              },
              servicio: 'wsfe',
            },
          },
        },
      ],
    }) as unknown as ScheduledRun;

  it('van todos al registro, sin decir a quién', () => {
    const { lines, log } = report([
      issued({}, { kind: 'saved' }, { observaciones: [`El DocNro ${RECEIVER} no está activo.`] }),
    ]);
    const said = log.join('\n');

    expect(lines).toEqual(['Se emitió Factura C 00003-00000007 por $ 1.000.']);
    expect(said).toContain('va con el precio de hoy');
    expect(said).toContain('no figura en el padrón');
    expect(said).toContain('no está activo');
    expect(said).not.toMatch(/Pérez|20304050607|20-30405060-7/);
    // Un renglón por aviso, con su hora.
    expect(log.every((line) => /^20\/11\/2026 12:00 [^\n]+$/.test(line))).toBe(true);
  });

  it.each([
    ['no se guardó', {}, { kind: 'failed', reason: 'disk-full' }, /está emitido .*no se pudo guardar.*no hay lugar/],
    ['otro CAE', { closing: 'other-cae' }, { kind: 'saved' }, /puede estar dos veces en ARCA/],
    ['otra venta', { closing: 'other-sale' }, { kind: 'saved' }, /otra venta de esta computadora usa ese mismo número/],
  ])('%s: también en la notificación', (_name, pendingRecord, localRecord, says) => {
    const { lines, log } = report([issued(pendingRecord, localRecord)]);

    expect(lines?.[0]).toMatch(says);
    expect(lines?.[0]).toMatch(/^Factura C 00003-00000007\. /);
    expect(lines?.join('')).not.toContain('`');
    expect(log.join('\n')).toMatch(says);
  });
});
