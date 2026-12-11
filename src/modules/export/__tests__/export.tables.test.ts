import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import { QueryCancelledError } from '../../../lib/errors/query-cancelled';
import { createExportTableReader, isRetryableTableError } from '../export.tables';

describe('createExportTableReader', () => {
  it('una tabla no obligatoria que falla en WSFEX sigue sin ella', async () => {
    const error = new AppError('ARCA caido', { code: 'ARCA_EXPORT_ERROR' });

    await expect(
      createExportTableReader().read(async () => {
        throw error;
      }),
    ).resolves.toEqual({ error, ok: false, rows: [] });
  });

  it('una consulta cancelada (Ctrl+C en el asistente) no es una tabla que fallo: sigue de largo', async () => {
    const cancelled = new QueryCancelledError();

    await expect(
      createExportTableReader().read(async () => {
        throw cancelled;
      }),
    ).rejects.toBe(cancelled);
  });

  const fails = (error: unknown) => async () => {
    throw error;
  };
  const timeout = () => new ArcaDeadlineError('ARCA', 30_000);
  const network = () => new Error('socket hang up');

  it('dos errores de conexión cortan con el primero, también dos plazos vencidos (el comando)', async () => {
    const tables = createExportTableReader();
    const first = timeout();

    await expect(tables.read(fails(first))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(timeout()))).rejects.toBe(first);
  });

  it('con `countsDeadlines: false` (el asistente), los plazos vencidos no cuentan: sigue sin las tablas', async () => {
    const tables = createExportTableReader({ countsDeadlines: false });

    await expect(tables.read(fails(timeout()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(timeout()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(network()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(timeout()))).resolves.toMatchObject({ ok: false });
    await expect(tables.observe(fails(timeout()))).rejects.toBeInstanceOf(ArcaDeadlineError);
    expect(() => tables.assertConnected()).not.toThrow();
  });

  it('con `countsDeadlines: false`, dos errores de red de verdad siguen cortando con el primero', async () => {
    const tables = createExportTableReader({ countsDeadlines: false });
    const first = network();

    await expect(tables.read(fails(first))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(new Error('connect ECONNREFUSED 127.0.0.1:443')))).rejects.toBe(first);
  });
});

describe('isRetryableTableError', () => {
  it.each([
    ['un plazo vencido de ARCA', new ArcaDeadlineError('ARCA', 30_000), true],
    ['un error de WSFEX', new AppError('ARCA devolvió un error', { code: 'ARCA_EXPORT_ERROR' }), true],
    ['un plazo vencido de WSAA', new ArcaDeadlineError('WSAA', 30_000), false],
    ['un error de token', new AppError('ValidacionDeToken: no vale', { code: 'ARCA_EXPORT_ERROR' }), false],
    // Puede ser el segundo de la vista previa, el que corta para no emitir a ciegas.
    ['uno de red de verdad', new Error('socket hang up'), false],
    ['uno desconocido', new Error('Request failed with status code 503'), false],
  ])('%s: %s', (_name, error, retryable) => {
    expect(isRetryableTableError(error)).toBe(retryable);
  });
});
