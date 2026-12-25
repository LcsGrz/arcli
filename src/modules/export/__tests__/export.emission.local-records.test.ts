import { describe, expect, it } from 'vitest';

import { failingVoucherRecordStore, fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { arcliConfigSchema } from '../../config/config.schemas';
import { EmissionUncertainError } from '../../emission/emission.errors';
import type { ExportExecutionResult } from '../export.types';

import { emit, FAMILIES, INVOICE, runtime } from './export-emission.fixture';

/**
 * LIBRO-1 PR 2 (diseño 2.1): `emitExport` guarda la E y sus notas como `emitBilling`, por wsfex, y lo que pasó al guardar
 * vuelve en `localRecord` (ver billing.emission.local-records.test.ts).
 */

const localRecordOf = (result: ExportExecutionResult | undefined) => result?.localRecord;

describe('emitExport guarda lo emitido (LIBRO-1 PR 2)', () => {
  it.each(FAMILIES)('%s: guarda por wsfex, con el detalle de la E', async (_name, input, tipo) => {
    const records = fakeVoucherRecordStore();
    const outcome = await emit(input, 'A', records);

    expect(records.saved).toEqual([
      expect.objectContaining({
        cae: '75123456789012',
        detalleCompleto: true,
        fuente: 'emitido',
        puntoVenta: 3,
        receptorNombre: 'ACME LLC',
        servicio: 'wsfex',
        tipo,
      }),
    ]);
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'saved' });
  });

  // El emisor de la config de ese momento va en el PDF y ARCA no lo tiene: queda guardado con la E y sus notas.
  it.each(FAMILIES)('%s: guarda el emisor de la config', async (_name, input) => {
    const records = fakeVoucherRecordStore();
    const config = arcliConfigSchema.parse({
      cuit: '20111111112',
      emisor: { domicilio: 'Calle 123, Ciudad', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
      puntoVentaPorDefecto: 3,
    });

    await emit(input, 'A', records, { runtime: { ...runtime, config } });

    expect(records.saved[0]?.extras).toMatchObject({
      'arcli.emisor': {
        domicilio: 'Calle 123, Ciudad',
        inicioActividades: '2020-03-01',
        razonSocial: 'Empresa de Prueba SA',
      },
    });
  });

  it('el rechazo y el incierto no se guardan; el aprobado sí', async () => {
    const records = fakeVoucherRecordStore();
    const rejected = await emit(INVOICE, 'R', records);
    const uncertain = await emit(INVOICE, 'incierta', records);

    expect(rejected.results).toHaveLength(1);
    expect(uncertain).toEqual({ error: expect.any(EmissionUncertainError), results: [] });
    expect(records.saved).toEqual([]);

    await emit(INVOICE, 'A', records);

    expect(records.saved).toHaveLength(1);
  });

  it('si guardar falla, la emisión sale igual y el guardado dice por qué', async () => {
    const records = failingVoucherRecordStore('locked');
    const outcome = await emit(INVOICE, 'A', records);

    expect(records.saved).toHaveLength(1);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results[0]?.response.cae).toBe('75123456789012');
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'failed', reason: 'locked' });
  });
});

describe('emitExport: la espera del guardado y Ctrl+C (LIBRO-1 PR 2, diseño 2.1.1)', () => {
  it('avisa cuándo empieza y cuándo termina de guardar, para la espera visible', async () => {
    const saving: boolean[] = [];

    await emit(INVOICE, 'A', fakeVoucherRecordStore(), { onSaving: (value) => saving.push(value) });

    expect(saving).toEqual([true, false]);
  });

  it('con Ctrl+C mientras guarda, la E sigue emitida y el guardado queda interrumpido', async () => {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const records = fakeVoucherRecordStore(() => {
      abandon();

      return new Promise(() => undefined);
    });
    const outcome = await emit(INVOICE, 'A', records, { abandoned });

    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results[0]?.response.cae).toBe('75123456789012');
    expect(localRecordOf(outcome.results[0])).toEqual({ kind: 'failed', reason: 'interrupted' });
  });
});
