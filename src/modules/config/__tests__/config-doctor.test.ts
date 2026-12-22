import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { nodeLocalFiles } from '../../../services/files/local-files';
import { first } from '../../../testing/indices';
import { buildConfigDoctorReport } from '../config-doctor';

const temporaryDirectories: string[] = [];

afterAll(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function createCertificateFile(days: number): string {
  const directory = mkdtempSync(join(tmpdir(), 'arcli-config-doctor-test-'));

  temporaryDirectories.push(directory);

  const keyPath = join(directory, 'key.pem');
  const certPath = join(directory, 'cert.pem');

  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      String(days),
      '-nodes',
      '-subj',
      '/CN=arcli-test',
    ],
    { stdio: 'ignore' },
  );

  return certPath;
}

describe('config-doctor', () => {
  it('marks a complete testing-first config as healthy', () => {
    const testingCert = createCertificateFile(365);
    const produccionCert = createCertificateFile(365);

    const report = buildConfigDoctorReport(
      {
        cert: {
          produccion: produccionCert,
          testing: testingCert,
        },
        cuit: '20333333334',
        conceptoPorDefecto: 'servicios',
        emisor: {},
        entornoPorDefecto: 'testing',
        ivaReceptorPorDefecto: 'consumidor-final',
        key: {
          produccion: '/tmp/produccion.key',
          testing: '/tmp/testing.key',
        },
        output: {
          emitirPorDefecto: false,
          jsonPorDefecto: false,
          brutoPorDefecto: false,
        },
        puntoVentaPorDefecto: 3,
      },
      new Date(),
      nodeLocalFiles,
      [{ environment: 'testing' }, { environment: 'produccion' }],
    );

    expect(report.ok).toBe(true);
    expect(report.checks.find((item) => item.label === 'Credenciales testing')?.category).toBe('ok');
    expect(report.checks.find((item) => item.label === 'Credenciales producción')?.category).toBe('ok');
    expect(report.checks.find((item) => item.label === 'Validación testing')?.category).toBe('ok');
    expect(report.checks.find((item) => item.label === 'Validación producción')?.category).toBe('ok');
    expect(report.checks.find((item) => item.label === 'Vencimiento cert. testing')?.category).toBe('ok');
    expect(report.checks.find((item) => item.label === 'Vencimiento cert. producción')?.category).toBe('ok');
  }, 10_000);

  it('warns when key defaults are still missing', () => {
    const report = buildConfigDoctorReport(
      {
        cert: {},
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: {
          emitirPorDefecto: false,
          jsonPorDefecto: false,
          brutoPorDefecto: false,
        },
      },
      new Date(),
      nodeLocalFiles,
    );

    expect(report.ok).toBe(false);
    expect(report.checks.find((item) => item.label === 'CUIT')?.category).toBe('warning');
    expect(report.checks.find((item) => item.label === 'Punto de venta')?.category).toBe('warning');
    expect(report.checks.find((item) => item.label === 'Credenciales testing')?.category).toBe('warning');
    expect(report.checks.find((item) => item.label === 'Vencimiento cert. testing')).toBeUndefined();
  });

  it('warns when the testing certificate is about to expire', () => {
    const testingCert = createCertificateFile(10);

    const report = buildConfigDoctorReport(
      {
        cert: { testing: testingCert },
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: {
          emitirPorDefecto: false,
          jsonPorDefecto: false,
          brutoPorDefecto: false,
        },
      },
      new Date(),
      nodeLocalFiles,
    );

    const check = report.checks.find((item) => item.label === 'Vencimiento cert. testing');

    expect(check?.category).toBe('warning');
    expect(check?.detail).toMatch(/vence en \d+ días/);
  }, 10_000);

  it('dice "vence mañana" con un día, no "1 días"', () => {
    const report = buildConfigDoctorReport(
      {
        cert: { testing: createCertificateFile(1) },
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: { emitirPorDefecto: false, jsonPorDefecto: false, brutoPorDefecto: false },
      },
      new Date(),
      nodeLocalFiles,
    );

    const check = report.checks.find((item) => item.label === 'Vencimiento cert. testing');

    expect(check?.category).toBe('warning');
    expect(check?.detail).toMatch(/^El certificado de testing vence mañana \(\d{2}\/\d{2}\/\d{4}\)\./);
  }, 10_000);

  it('reports an error when a certificate path cannot be read', () => {
    const report = buildConfigDoctorReport(
      {
        cert: { testing: '/no/existe/testing.crt' },
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: {
          emitirPorDefecto: false,
          jsonPorDefecto: false,
          brutoPorDefecto: false,
        },
      },
      new Date(),
      nodeLocalFiles,
    );

    const check = report.checks.find((item) => item.label === 'Vencimiento cert. testing');

    expect(check?.category).toBe('warning');
    expect(check?.detail).toContain('No se pudo verificar');
  });

  it('warns about missing issuer data only when the PDF is always generated', () => {
    const base = {
      cert: {},
      emisor: {},
      entornoPorDefecto: 'testing' as const,
      key: {},
      output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
    };

    expect(
      buildConfigDoctorReport(base, new Date(), nodeLocalFiles).checks.find((check) => check.label === 'PDF'),
    ).toBeUndefined();
    expect(
      buildConfigDoctorReport({ ...base, pdf: 'siempre' }, new Date(), nodeLocalFiles).checks.find(
        (check) => check.label === 'PDF',
      ),
    ).toMatchObject({
      category: 'warning',
    });
  });
});

describe('config revisar: el plugin de PDF de antes', () => {
  const review = (oldPdfPluginBytes?: number) =>
    buildConfigDoctorReport(
      {
        cert: {},
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
        pdf: 'siempre',
      },
      new Date(),
      nodeLocalFiles,
      [],
      oldPdfPluginBytes,
    );
  const pluginCheck = (bytes?: number) => review(bytes).checks.find((check) => check.label === 'Plugin de PDF');

  it('si quedó, dice cuánto ocupa y cómo borrarlo; es un consejo, no un aviso', () => {
    expect(pluginCheck(380_000_000)).toMatchObject({
      category: 'ok',
      detail: expect.stringMatching(/362 MB.*`arcli pdf desinstalar`/),
      section: 'pdf',
      value: '362 MB',
    });
  });

  it('si no está, no aparece', () => {
    expect(pluginCheck()).toBeUndefined();
  });
});

describe('config revisar: el logo y la clave del navegador', () => {
  const review = (extra: { readonly emisor?: { readonly logo: string }; readonly pdfNavegador?: string }) =>
    buildConfigDoctorReport(
      {
        cert: {},
        emisor: {},
        entornoPorDefecto: 'testing',
        key: {},
        output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
        ...extra,
      },
      new Date(),
      nodeLocalFiles,
    ).checks;
  const logoCheck = (logo: string) => review({ emisor: { logo } }).find(({ label }) => label === 'Logo');
  const writeLogo = (content: Buffer | string) => {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-config-doctor-test-'));

    temporaryDirectories.push(directory);
    writeFileSync(join(directory, 'logo.png'), content);

    return join(directory, 'logo.png');
  };

  it('un logo que no es PNG ni JPG de verdad se avisa antes de emitir', () => {
    expect(logoCheck(writeLogo('RIFF\0\0\0\0WEBPVP8 '))).toMatchObject({
      category: 'warning',
      detail: expect.stringMatching(/no es una imagen PNG o JPG.*`arcli config establecer emisor\.logo <ruta>`/),
      section: 'pdf',
    });
  });

  it('uno que ya no está, también', () => {
    expect(logoCheck('/no/existe/logo.png')).toMatchObject({ category: 'warning', section: 'pdf' });
  });

  it('con un PNG o sin logo no aparece', () => {
    expect(logoCheck(writeLogo(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])))).toBeUndefined();
    expect(review({}).some(({ label }) => label === 'Logo')).toBe(false);
  });

  it('`pdfNavegador` guardada: dice que no se usa y cómo sacarla, sin dejar de estar bien', () => {
    expect(review({ pdfNavegador: '/usr/bin/chrome' })).toContainEqual(
      expect.objectContaining({
        category: 'ok',
        detail: expect.stringContaining('`arcli config eliminar pdfNavegador`'),
        section: 'pdf',
      }),
    );
    expect(JSON.stringify(review({}))).not.toContain('pdfNavegador');
  });
});

describe('config revisar: huecos de Stryker (TEST-21)', () => {
  const base = {
    cert: {},
    emisor: {},
    entornoPorDefecto: 'testing' as const,
    key: {},
    output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
  };
  const find = (report: ReturnType<typeof buildConfigDoctorReport>, label: string) =>
    report.checks.filter((check) => check.label === label);

  afterEach(() => {
    vi.useRealTimers();
  });

  it('un certificado vencido es un error, con la fecha', () => {
    const testingCert = createCertificateFile(10);

    // El certificado dura 10 días: 30 días después ya venció.
    vi.useFakeTimers({ now: Date.now() + 30 * 24 * 60 * 60 * 1000, toFake: ['Date'] });

    const report = buildConfigDoctorReport({ ...base, cert: { testing: testingCert } }, new Date(), nodeLocalFiles);
    const [check] = find(report, 'Vencimiento cert. testing');

    expect(report.ok).toBe(false);
    expect(check).toMatchObject({ category: 'error', detail: expect.stringContaining('venció el') });
    expect(check?.detail).toContain(check?.value ?? '-');
  }, 10_000);

  it.each([
    ['solo el certificado', { produccion: '/c.crt' }, {}],
    ['solo la clave', {}, { produccion: '/c.key' }],
  ])('credenciales de producción con %s: aviso', (_case, cert, key) => {
    const report = buildConfigDoctorReport({ ...base, cert, key }, new Date(), nodeLocalFiles);

    expect(find(report, 'Credenciales producción')).toEqual([expect.objectContaining({ category: 'warning' })]);
  });

  it.each([
    ['solo el certificado', { testing: '/c.crt' }, {}],
    ['solo la clave', {}, { testing: '/c.key' }],
  ])('credenciales de testing con %s: aviso', (_case, cert, key) => {
    const report = buildConfigDoctorReport({ ...base, cert, key }, new Date(), nodeLocalFiles);

    expect(find(report, 'Credenciales testing')).toEqual([expect.objectContaining({ category: 'warning' })]);
  });

  it('WSFEX: completo en testing es ok y a medias en producción es aviso; sin nada, no aparece', () => {
    const exportCert = createCertificateFile(365);
    const report = buildConfigDoctorReport(
      {
        ...base,
        exportacion: { cert: { testing: exportCert }, key: { produccion: '/e.key', testing: '/e.key' } },
      },
      new Date(),
      nodeLocalFiles,
    );

    expect(find(report, 'Credenciales WSFEX')).toEqual([
      expect.objectContaining({ category: 'ok', value: 'testing' }),
      expect.objectContaining({
        category: 'warning',
        detail: expect.stringContaining('`exportacion.cert.produccion` y `exportacion.key.produccion`'),
      }),
    ]);
    expect(find(report, 'Vencimiento cert. exportación testing')).toEqual([
      expect.objectContaining({ category: 'ok' }),
    ]);
    expect(find(buildConfigDoctorReport(base, new Date(), nodeLocalFiles), 'Credenciales WSFEX')).toEqual([]);
  }, 10_000);

  it('el certificado de exportación por vencer no manda a renovar el general (ARQ-22)', () => {
    const report = buildConfigDoctorReport(
      { ...base, exportacion: { cert: { testing: createCertificateFile(10) }, key: { testing: '/e.key' } } },
      new Date(),
      nodeLocalFiles,
    );
    const check = first(find(report, 'Vencimiento cert. exportación testing'));

    expect(check.detail).toContain('`arcli config establecer exportacion.cert.testing <ruta>`');
    expect(check.detail).not.toContain('arcli certificado');
  }, 10_000);

  it('con los datos del emisor completos el PDF está ok, aunque pdf no sea siempre', () => {
    const report = buildConfigDoctorReport(
      {
        ...base,
        cuit: '20333333334',
        emisor: { domicilio: 'Calle 123', inicioActividades: '2020-03-01', razonSocial: 'Ana' },
      },
      new Date(),
      nodeLocalFiles,
    );

    expect(find(report, 'PDF')).toEqual([expect.objectContaining({ category: 'ok' })]);
  });
});
