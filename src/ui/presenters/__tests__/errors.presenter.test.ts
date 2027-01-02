import { describe, expect, it } from 'vitest';

import { AppError, ConfigurationError, InputValidationError } from '../../../lib/errors/app-error';
import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import type { ErrorCode } from '../../../lib/errors/error-codes';
import { serializeError } from '../../../lib/errors/serialize-error';
import { formatAppError } from '../errors.presenter';

describe('errors.presenter', () => {
  it('formats configuration errors in a friendly text panel', () => {
    const output = formatAppError(
      new ConfigurationError('La ruta de la clave privada apunta a un archivo con formato PEM inválido.', {
        path: '.../testing/ARCATestingKey.key',
      }),
    );

    expect(output).toContain('ERROR DE CONFIGURACIÓN');
    expect(output).toContain('La ruta de la clave privada apunta a un archivo con formato PEM');
    expect(output).toContain('inválido.');
    expect(output).toContain('Ruta:');
    expect(output).toContain('ARCATestingKey.key');
    expect(output).toContain('Sugerencia');
  });

  it('titles an expired certificate and keeps its code and details in JSON', () => {
    const error = new AppError('El certificado de producción venció el 20/11/2026: ARCA no lo acepta.', {
      code: 'CERTIFICATE_EXPIRED',
      details: { entorno: 'produccion', vencimiento: '20/11/2026' },
      suggestion: 'Renovalo.',
    });

    expect(formatAppError(error)).toContain('CERTIFICADO VENCIDO');
    expect(serializeError(error)).toEqual({
      codigo: 'CERTIFICATE_EXPIRED',
      detalles: { entorno: 'produccion', vencimiento: '20/11/2026' },
      error: 'El certificado de producción venció el 20/11/2026: ARCA no lo acepta.',
      sugerencia: 'Renovalo.',
    });
  });

  it('formats input errors in a friendly text panel', () => {
    const output = formatAppError(new InputValidationError('Falta el concepto.'));

    expect(output).toContain('ERROR DE ENTRADA');
    expect(output).toContain('Falta el concepto.');
    expect(output).toContain('ayuda');
  });

  it('shows the suggestion of any app error, in text and JSON', () => {
    const error = new AppError('No se pudo confirmar la emisión: timeout', {
      code: 'EMISSION_UNCERTAIN',
      suggestion: 'Verificá con arcli ultimos fc --pv 3.',
    });

    expect(formatAppError(error)).toContain('Verificá con arcli ultimos fc --pv 3.');
    expect(serializeError(error)).toMatchObject({
      codigo: 'EMISSION_UNCERTAIN',
      sugerencia: 'Verificá con arcli ultimos fc --pv 3.',
    });
  });

  it('keeps json output structured for app errors', () => {
    const output = JSON.stringify(
      serializeError(new ConfigurationError('Mensaje de prueba', { path: '/tmp/test.key' })),
      null,
      2,
    );

    expect(output).toContain('"codigo": "CONFIGURATION_ERROR"');
    expect(output).toContain('"error": "Mensaje de prueba"');
    expect(output).toContain('"ruta": "/tmp/test.key"');
  });

  it.each([
    [
      'coe.alreadyAuthenticated',
      new Error('Fault: coe.alreadyAuthenticated: El CEE ya posee un TA valido para el acceso al WSN solicitado'),
      'Error transitorio WSAA',
      'ARCA todavía tiene abierta una sesión anterior. Esperá un par de minutos y probá de nuevo, con los mismos datos.',
    ],
    [
      'Transacción Activa',
      new Error('(502) Transacción Activa'),
      'Error transitorio ARCA',
      'ARCA devolvió una transacción activa. Esperá unos segundos y reintentá la emisión antes de modificar datos del comprobante.',
    ],
  ])('reports %s as TRANSIENT_ERROR with its suggestion', (_name, error, title, suggestion) => {
    expect(serializeError(error)).toEqual({
      codigo: 'TRANSIENT_ERROR',
      detalles: null,
      error: error.message,
      sugerencia: suggestion,
    });

    const text = formatAppError(error);

    expect(text).toContain(title.toUpperCase());
    expect(text).toContain('Esperá');
  });

  it.each([
    ['an unrelated error', new Error('boom'), 'ERROR INESPERADO'],
    ['a dropped connection', new Error('socket hang up'), 'SIN CONEXIÓN'],
    ['a deadline', new ArcaDeadlineError('ARCA', 30_000), 'ARCA NO CONTESTA'],
    ['a deadline of the login', new ArcaDeadlineError('WSAA', 60_000), 'ARCA NO CONTESTA'],
    ['a non-Error value', 'coe.alreadyAuthenticated', 'ERROR INESPERADO'],
  ])('reports %s as UNEXPECTED_ERROR without a suggestion', (_name, error, title) => {
    expect(serializeError(error)).toMatchObject({
      codigo: 'UNEXPECTED_ERROR',
      sugerencia: null,
    });
    expect(formatAppError(error)).toContain(title);
  });

  it('an error page of ARCA, which soap throws as a plain object, says so', () => {
    const error = { body: '<html>ORA-01033</html>', Fault: { faultstring: 'Invalid XML' }, response: { status: 500 } };
    const text = formatAppError(error);

    expect(serializeError(error)).toEqual({
      codigo: 'UNEXPECTED_ERROR',
      detalles: null,
      error: 'ARCA contestó una página de error en lugar de la respuesta.',
      sugerencia: null,
    });
    expect(text).toContain('ARCA NO CONTESTA');
    expect(text).toContain('Probá de nuevo en unos minutos.');
    expect(text).not.toMatch(/ORA-01033|arcli config revisar/);
  });

  it.each(['ARCA', 'WSAA'] as const)('a deadline of %s hints at the connection, not at the config', (service) => {
    const text = formatAppError(new ArcaDeadlineError(service, 30_000));

    expect(text).toContain(`${service} no contestó en 30 segundos.`);
    expect(text).toContain('Revisá tu conexión a internet');
    expect(text).not.toContain('arcli config revisar');
  });

  it.each([
    ['app error without suggestion', new ConfigurationError('Falta el CUIT.')],
    ['input error', new InputValidationError('Falta el concepto.')],
    ['unexpected error', new Error('boom')],
  ])('always includes sugerencia in JSON, null when there is none (%s)', (_name, error) => {
    const json = serializeError(error) as Record<string, unknown>;

    expect(Object.keys(json).sort()).toEqual(['codigo', 'detalles', 'error', 'sugerencia']);
    expect(json.sugerencia).toBeNull();
  });
});

describe('titulos y sugerencias por codigo', () => {
  it.each<[ErrorCode, string, string | undefined]>([
    ['BATCH_VALIDATION_ERROR', 'LOTE INVÁLIDO', 'Corregí esos comprobantes'],
    ['BATCH_EMISSION_ERROR', 'LOTE INTERRUMPIDO', undefined],
    ['EMISSION_UNCERTAIN', 'EMISIÓN SIN CONFIRMAR', undefined],
    ['PDF_GENERATION_ERROR', 'PDF NO GENERADO', undefined],
    ['PDF_ISSUER_INCOMPLETE', 'PDF NO GENERADO', undefined],
    ['PDF_PLUGIN_MISSING', 'PDF NO GENERADO', undefined],
    ['PDF_PLUGIN_INSTALL_ERROR', 'PLUGIN DE PDF NO INSTALADO', undefined],
  ])('%s se titula "%s"', (code, title, hint) => {
    const output = formatAppError(new AppError('Algo pasó.', { code })).replace(/\s+/g, ' ');

    expect(output).toContain(title);
    expect(output).not.toContain('undefined');

    if (hint) {
      expect(output).toContain(hint);
    }
  });

  it('los detalles vacios, nulos u objetos no se muestran en texto; en JSON van los que tienen valor', () => {
    const error = new AppError('Falló.', {
      code: 'INPUT_VALIDATION_ERROR',
      details: { lista: [1, 2], nada: null, path: '/tmp/x.json', vacio: '' },
    });

    const text = formatAppError(error);

    expect(text).toContain('Ruta:');
    expect(text).not.toContain('lista');
    expect(text).not.toContain('nada');
    expect(serializeError(error).detalles).toEqual({ lista: [1, 2], ruta: '/tmp/x.json' });
  });

  it('el entorno de otros errores se muestra con su etiqueta si el texto no lo dice (REV-49)', () => {
    const error = new AppError('Falló.', { code: 'CERTIFICATE_EXPIRED', details: { entorno: 'testing' } });

    expect(formatAppError(error)).toContain('Entorno:');
  });

  it('un error de sesion abierta en WSAA o de transaccion activa se reconoce como transitorio', () => {
    expect(serializeError(new Error('coe.alreadyAuthenticated'))).toMatchObject({
      codigo: 'TRANSIENT_ERROR',
    });
    expect(formatAppError(new Error('Transacción Activa en ARCA'))).toContain('reintentá');
  });
});
