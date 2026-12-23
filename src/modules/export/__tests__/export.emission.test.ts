import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { EmissionUncertainError } from '../../emission/emission.errors';
import { emitExport, previewExport } from '../export.emission';
import type { ExportPreviewGateway } from '../export.gateway';
import type { ExportVoucherInput } from '../export.types';

import { clock, FAMILIES, gatewayWith, INVOICE, readsOnly, runtime } from './export-emission.fixture';

/** Los casos de uso de la E sin el CLI (REV-50): como los va a llamar otro adaptador. */

const preview = (input: ExportVoucherInput, extraWarnings?: readonly string[]) =>
  previewExport({ clock, extraWarnings, gateway: readsOnly(gatewayWith('A')), input, runtime });

describe('previewExport', () => {
  it('por tipo, su gateway no emite', () => {
    expectTypeOf<ExportPreviewGateway>().not.toHaveProperty('authorize');
  });

  it.each(FAMILIES)('%s: resuelve y arma la vista previa, aunque la entrada pida emitir', async (_name, input) => {
    const result = await preview(input);

    expect(result.preview).toMatchObject({ dryRun: true, payload: { Cbte_Tipo: input.voucherKind?.arcaType } });
    expect(result.preview.payload).toBe(result.resolved.payload);
  });

  it('los avisos de quien llama van antes que los de la resolución', async () => {
    const { preview: result, warnings } = await preview({ ...INVOICE, voucherDate: '20/11/2026' }, ['certificado']);

    expect(warnings).toEqual(['certificado', expect.stringContaining('1535')]);
    expect(result.warnings).toEqual(warnings);
  });

  it('sin avisos de quien llama ni de la resolución, no hay ninguno', async () => {
    expect((await preview(INVOICE)).warnings).toEqual([]);
  });

  it('un error de la entrada sale tal cual', async () => {
    await expect(preview({ ...INVOICE, amount: 0 })).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
  });
});

describe('emitExport', () => {
  it.each(FAMILIES)('%s: emite lo resuelto, sin volver a consultar, y avisa', async (_name, input) => {
    const { resolved } = await preview(input);
    const gateway = gatewayWith('A');
    const onEmitted = vi.fn();
    const outcome = await emitExport({ clock, gateway, input, onEmitted, resolved, runtime, warnings: ['aviso'] });

    expect(gateway.authorize).toHaveBeenCalledExactlyOnceWith(resolved.payload);
    expect(gateway.getLastVoucherNumber).not.toHaveBeenCalled();
    expect(outcome).toEqual({ results: [expect.objectContaining({ dryRun: false, warnings: ['aviso'] })] });
    expect(onEmitted).toHaveBeenCalledExactlyOnceWith(outcome.results[0], 0);
  });

  it('con el día del reloj que se pasa', async () => {
    const { resolved } = await previewExport({
      clock: { now: () => new Date('2026-12-03T15:00:00.000Z') },
      gateway: readsOnly(gatewayWith('A')),
      input: INVOICE,
      runtime,
    });

    expect(resolved.payload.Fecha_cbte).toBe('20261203');
  });

  it('una entrada que no pide emitir: error interno, sin llamar a ARCA', async () => {
    const { resolved, warnings } = await preview(INVOICE);
    const gateway = gatewayWith('A');
    const outcome = await emitExport({
      clock,
      gateway,
      input: { ...INVOICE, emit: false },
      resolved,
      runtime,
      warnings,
    });

    expect(outcome).toEqual({ error: expect.any(Error), results: [] });
    expect('error' in outcome && outcome.error).not.toBeInstanceOf(AppError);
    expect(gateway.authorize).not.toHaveBeenCalled();
  });

  it('un rechazo es un resultado, no un error', async () => {
    const { resolved, warnings } = await preview(INVOICE);
    const outcome = await emitExport({ clock, gateway: gatewayWith('R'), input: INVOICE, resolved, runtime, warnings });

    expect(outcome).toEqual({
      results: [expect.objectContaining({ response: expect.objectContaining({ status: 'rechazado' }) })],
    });
  });

  it('si falla la llamada que emite, el error vuelve como dato y no se avisa', async () => {
    const { resolved, warnings } = await preview(INVOICE);
    const onEmitted = vi.fn();
    const outcome = await emitExport({
      clock,
      gateway: gatewayWith('A', { authorize: () => Promise.reject(new Error('socket hang up')) }),
      input: INVOICE,
      onEmitted,
      resolved,
      runtime,
      warnings,
    });

    expect(outcome).toEqual({ error: expect.any(EmissionUncertainError), results: [] });
    expect(onEmitted).not.toHaveBeenCalled();
  });

  it('si el aviso falla, lo emitido no se ve como un error', async () => {
    const { resolved, warnings } = await preview(INVOICE);
    const outcome = await emitExport({
      clock,
      gateway: gatewayWith('A'),
      input: INVOICE,
      onEmitted: () => {
        throw new Error('disco lleno');
      },
      resolved,
      runtime,
      warnings,
    });

    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results).toHaveLength(1);
  });
});
