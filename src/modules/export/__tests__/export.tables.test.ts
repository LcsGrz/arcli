import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import { QueryCancelledError } from '../../../lib/errors/query-cancelled';
import { RememberedTableTimeout } from '../export.table-cache';
import { createExportTableReader } from '../export.tables';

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
  const remembered = () => new RememberedTableTimeout(timeout());

  it('dos errores de conexión de ahora cortan con el primero', async () => {
    const tables = createExportTableReader();
    const first = timeout();

    await expect(tables.read(fails(first))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(timeout()))).rejects.toBe(first);
  });

  it('un plazo vencido de la memoria no cuenta: con otro de la memoria o uno de ahora, sigue sin las tablas', async () => {
    const tables = createExportTableReader();

    await expect(tables.read(fails(remembered()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(remembered()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(timeout()))).resolves.toMatchObject({ ok: false });
    await expect(tables.read(fails(remembered()))).resolves.toMatchObject({ ok: false });
    expect(() => tables.assertConnected()).not.toThrow();
  });
});
