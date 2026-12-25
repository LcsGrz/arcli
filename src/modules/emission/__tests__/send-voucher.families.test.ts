import { describe, expect, it, vi } from 'vitest';

import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { billingCommandSchema } from '../../billing/billing.schemas';
import { type BillingEmissionGateway, BillingService } from '../../billing/billing.service';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { ExportEmissionGateway } from '../../export/export.gateway';
import { ExportService } from '../../export/export.service';
import type { ExportVoucherPayload } from '../../export/export.types';
import {
  emitExportInvoice,
  emitInvoices,
  type EmitOptions,
  testClock,
} from '../../pending/__tests__/pending-emission.fixture';

/** El envío a ARCA, con los mismos casos en las dos familias. Un error acá puede duplicar o perder un comprobante. */

interface Sending {
  /** Lo que hace la llamada que emite. */
  readonly answer: (request: object) => unknown;
  readonly beforeSending?: (sent: object) => void;
  readonly saveBeforeSending?: (request: object) => Promise<void>;
}

const CUIT = 20111111112;
const CAE = '75123456789012';
const clock = testClock();
// En producción, para ver que el error no diga el entorno por defecto. Los gateways son falsos.
const environment = 'produccion' as const;

const EXPORT_PAYLOAD = { Cbte_nro: 42, Cbte_Tipo: 19, Id: 8, Punto_vta: 3 } as ExportVoucherPayload;

const FAMILIES = [
  {
    approved: () =>
      billingAnswer({
        cae: CAE,
        caeFchVto: '20261130',
        response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: 42, CbteHasta: 42, Resultado: 'A' }] } },
      }),
    details: { entorno: 'produccion', numero: 42, puntoVenta: 3, tipoArca: 11 },
    emit: (options: EmitOptions) => emitInvoices(options),
    name: 'A, B y C',
    request: { CbteDesde: 42, CbteHasta: 42, CbteTipo: 11, ImpTotal: 1000, PtoVta: 3 },
    send: ({ answer, ...steps }: Sending) =>
      new BillingService({ clock }).emit({
        ...steps,
        gateway: {
          createVoucher: answer as BillingEmissionGateway['createVoucher'],
          getNextVoucherNumber: async () => 42,
        },
        input: billingCommandSchema.parse({
          concept: 'servicios',
          documentType: 'consumidor-final',
          emit: true,
          ivaCondition: 'consumidor-final',
          shortcut: 'fc',
          totalAmount: 1000,
        }),
        runtime: { cuit: CUIT, environment, pointOfSale: 3 },
      }),
    sent: { arcaType: 11, environment, pointOfSale: 3, shortcut: 'fc', voucherNumber: 42 },
    unreadable: () => billingAnswer({}),
  },
  {
    approved: () =>
      exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
          FEXResultAuth: {
            Cae: CAE,
            Cbte_nro: 42,
            Cbte_tipo: 19,
            Fch_venc_Cae: '20261130',
            Id: 8,
            Punto_vta: 3,
            Reproceso: 'N',
            Resultado: 'A',
          },
        },
      }),
    details: { entorno: 'produccion', idSolicitud: 8, numero: 42, puntoVenta: 3, tipoArca: 19 },
    emit: emitExportInvoice,
    name: 'la E',
    request: EXPORT_PAYLOAD,
    send: ({ answer, ...steps }: Sending) =>
      new ExportService({ clock }).execute({
        ...steps,
        gateway: { authorize: answer as ExportEmissionGateway['authorize'] },
        resolved: {
          display: { unitNames: {} },
          payload: EXPORT_PAYLOAD,
          voucherKind: EXPORT_VOUCHER_KIND,
          warnings: [],
        },
        runtime: { config: arcliConfigSchema.parse({}), cuit: CUIT, environment },
      }),
    sent: { arcaType: 19, environment, pointOfSale: 3, requestId: 8, shortcut: 'fe', voucherNumber: 42 },
    unreadable: () => exportAnswer({ FEXAuthorizeResult: {} }),
  },
] as const;

/** Un macrotask: si algo no se espera, lo que sigue corre antes. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe.each(FAMILIES)('el envío: $name', ({ approved, details, emit, request, send, sent, unreadable }) => {
  it('guarda en la cola, avisa y manda; entre el aviso y la llamada no hay nada asincrónico', async () => {
    const steps: string[] = [];
    const beforeSending = vi.fn(() => {
      steps.push('avisa');
      queueMicrotask(() => steps.push('microtask'));
    });
    const result = await send({
      answer: () => {
        steps.push('manda');

        return approved();
      },
      beforeSending,
      saveBeforeSending: async () => {
        await pause();
        steps.push('guarda');
      },
    });

    expect(steps).toEqual(['guarda', 'avisa', 'manda', 'microtask']);
    expect(beforeSending).toHaveBeenCalledExactlyOnceWith(sent);
    expect(result.response).toMatchObject({ cae: CAE, status: 'aprobado' });
  });

  it('manda una sola vez, y lo mismo que se guardó', async () => {
    let saved: object | undefined;
    let copy: object | undefined;
    const answer = vi.fn((_request: object) => approved());

    await send({
      answer,
      saveBeforeSending: async (toSave) => {
        saved = toSave;
        copy = structuredClone(toSave);
      },
    });

    expect(copy).toMatchObject(request);
    expect(answer).toHaveBeenCalledExactlyOnceWith(copy);
    expect(answer.mock.calls[0]?.[0]).toBe(saved);
  });

  it('sin cola ni aviso, manda igual', async () => {
    const answer = vi.fn(approved);

    expect((await send({ answer })).response.cae).toBe(CAE);
    expect(answer).toHaveBeenCalledOnce();
  });

  it('si falla guardar en la cola, no avisa ni manda, y el error sale tal cual', async () => {
    const failure = new Error('base tomada');
    const answer = vi.fn(approved);
    const beforeSending = vi.fn();

    await expect(send({ answer, beforeSending, saveBeforeSending: () => Promise.reject(failure) })).rejects.toBe(
      failure,
    );
    await pause();
    expect(beforeSending).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it('si el aviso frena, no manda, y el error sale tal cual', async () => {
    const failure = new Error('se cortó');
    const answer = vi.fn(approved);

    await expect(
      send({
        answer,
        beforeSending: () => {
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
    await pause();
    expect(answer).not.toHaveBeenCalled();
  });

  it.each([
    ['la llamada falla', () => Promise.reject(new Error('socket hang up')), 'socket hang up'],
    [
      'la llamada tira sin devolver una promesa',
      () => {
        throw new Error('socket hang up');
      },
      'socket hang up',
    ],
    ['la respuesta no se puede leer', unreadable, 'ARCA contestó sin CAE, sin resultado y sin errores'],
  ])('si %s, queda sin confirmar con lo que hace falta para verificarla, sin reintentar', async (_case, act, causa) => {
    const answer = vi.fn(act as Sending['answer']);

    await expect(send({ answer })).rejects.toMatchObject({
      code: 'EMISSION_UNCERTAIN',
      details: { ...details, causa },
      name: 'EmissionUncertainError',
    });
    expect(answer).toHaveBeenCalledOnce();
  });

  // Se mira al empezar, al guardar en la cola y justo antes de mandar.
  it.each([1, 2, 3])('cortado antes de mandar (control %i): no manda nada', async (check) => {
    let checks = 0;
    const onReceived = vi.fn();
    const onSending = vi.fn();
    const outcome = await emit({ clock, onReceived, onSending, shouldStop: () => ++checks >= check });

    expect(outcome).toMatchObject({ error: { code: 'CANCELLED' }, results: [] });
    expect(onSending).not.toHaveBeenCalled();
    expect(onReceived).not.toHaveBeenCalled();
  });

  it('abandonado ya mandado: queda sin confirmar, y si ARCA contesta tarde no se toma como emitido', async () => {
    let abandon: () => void = () => undefined;
    let answerLate: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const onEmitted = vi.fn();
    const onReceived = vi.fn(() => {
      abandon();

      return new Promise<void>((resolve) => {
        answerLate = resolve;
      });
    });
    const outcome = await emit({ abandoned, clock, onEmitted, onReceived });

    answerLate();
    await pause();

    expect(outcome).toMatchObject({
      error: { code: 'EMISSION_UNCERTAIN', details: { causa: 'se cortó antes de que ARCA contestara', numero: 42 } },
      results: [],
    });
    expect(onReceived).toHaveBeenCalledOnce();
    expect(onEmitted).not.toHaveBeenCalled();
  });
});
