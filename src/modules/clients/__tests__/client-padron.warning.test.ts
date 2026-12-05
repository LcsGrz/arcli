import { describe, expect, it } from 'vitest';

import { AppError, ConfigurationError } from '../../../lib/errors/app-error';
import { completeClientFromPadron } from '../client-padron';

import { CLIENT_CUIT, companyClient } from './client-store.fixtures';

/**
 * El aviso del padrón al agregar (galería de la 2.7, `padron-atencion`): qué pasó, que se guardó con lo escrito y cómo
 * completarlo después, sin el error entero entre paréntesis.
 */

const failing = (error: unknown) => ({
  clock: { now: () => new Date('2026-12-04T15:00:00.000Z') },
  enabled: true,
  environment: 'produccion' as const,
  gateway: () => {
    throw error;
  },
});

const warningFor = async (error: unknown, alias?: string) =>
  (await completeClientFromPadron(companyClient({ alias }), failing(error))).warnings;

describe('el aviso del padrón que falló al agregar', () => {
  it('sin certificado: el motivo, que se guardó, cómo configurarlo y cómo completarlo después', async () => {
    const error = new ConfigurationError(
      'Falta la ruta del certificado para producción. Configurala con `arcli config establecer cert.produccion <ruta>`.',
    );

    expect(await warningFor(error)).toEqual([
      'No se pudo consultar el padrón de ARCA: falta la ruta del certificado para producción. Se guardó con lo escrito. Configurala con `arcli config establecer cert.produccion <ruta>`. Después, completalo con `arcli clientes editar 30-71111111-1 --padron`.',
    ]);
    expect(CLIENT_CUIT).toBe('30711111111');
  });

  it('con alias, el comando para completarlo va con el alias', async () => {
    expect((await warningFor(new Error('connect ETIMEDOUT'), 'loro'))[0]).toBe(
      'No se pudo consultar el padrón de ARCA: connect ETIMEDOUT. Se guardó con lo escrito. Después, completalo con `arcli clientes editar loro --padron`.',
    );
  });

  // Revisión de #362: al bajar la primera letra del motivo, una sigla queda como está.
  it.each(['ARCA no respondió a tiempo', 'CUIT inválido para el padrón', 'WSAA: el ticket venció'])(
    'el motivo que empieza con una sigla la deja en mayúscula: %s',
    async (reason) => {
      expect((await warningFor(new Error(`${reason}.`)))[0]).toContain(
        `No se pudo consultar el padrón de ARCA: ${reason}. Se guardó con lo escrito.`,
      );
    },
  );

  it('sin el servicio del padrón: cómo dejar de consultarlo, no cómo completarlo', async () => {
    const [warning] = await warningFor(
      new AppError('El certificado no tiene el servicio del padrón.', { code: 'PADRON_SERVICE_NOT_AUTHORIZED' }),
    );

    expect(warning).toContain('Para no consultarlo: `--sin-padron`');
    expect(warning).not.toContain('completalo');
  });
});
