import { basename, dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CERTIFICATE_GUIDE_URL, EXPORT_CERTIFICATE_GUIDE_URL, PRODUCTION_RENEWAL_GUIDE_URL } from '../../../lib/links';
import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import { computeCertificateExpiry } from '../../../lib/security/certificate';
import { CERTIFICATE_EXPIRY_WARNING_DAYS } from '../../../lib/time/times';
import { nodeLocalFiles } from '../../../services/files/local-files';
import {
  CertificateExpiredError,
  describeCertificateExpiry,
  exportCertificateView,
  inspectCertificateExpiry,
  inspectConfiguredCertificates,
} from '../certificate-expiry';

beforeAll(() => [5, 10, 365].forEach(createSelfSignedCertificate), OPENSSL_WARM_UP_TIMEOUT_MS);
afterAll(removeSelfSignedCertificates);

// 20/11/2026 23:59:59 en Argentina.
const EXPIRES_AT = new Date('2026-11-21T02:59:59Z');

function noticeAt(now: string, environment: 'produccion' | 'testing' = 'produccion') {
  return describeCertificateExpiry(computeCertificateExpiry(EXPIRES_AT, new Date(now)), environment);
}

describe('describeCertificateExpiry', () => {
  it('stays silent when the certificate expires beyond the threshold', () => {
    expect(CERTIFICATE_EXPIRY_WARNING_DAYS).toBe(30);
    expect(noticeAt('2026-10-20T12:00:00-03:00')).toBeUndefined();
  });

  it('warns from the threshold on, with the date, the days left and the guide', () => {
    expect(noticeAt('2026-10-21T12:00:00-03:00')?.daysRemaining).toBe(30);
    expect(noticeAt('2026-11-10T12:00:00-03:00')).toEqual({
      daysRemaining: 10,
      environment: 'produccion',
      expired: false,
      expiresOn: '20/11/2026',
      message: `El certificado de producción vence el 20/11/2026 (en 10 días). Renovalo: ${PRODUCTION_RENEWAL_GUIDE_URL}`,
      summary: 'El certificado de producción vence el 20/11/2026 (en 10 días).',
    });
  });

  it('uses "mañana" and "hoy" for the last days', () => {
    expect(noticeAt('2026-11-19T12:00:00-03:00', 'testing')?.message).toBe(
      `El certificado de testing vence el 20/11/2026 (mañana). Renovalo: ${CERTIFICATE_GUIDE_URL}`,
    );
    expect(noticeAt('2026-11-20T12:00:00-03:00')?.message).toContain('vence el 20/11/2026 (hoy).');
  });

  it('describes an expired certificate', () => {
    expect(noticeAt('2026-11-25T12:00:00-03:00')).toMatchObject({
      expired: true,
      message: `El certificado de producción venció el 20/11/2026. Renovalo: ${PRODUCTION_RENEWAL_GUIDE_URL}`,
    });
  });
});

describe('inspectCertificateExpiry', () => {
  it('does not invent a notice when the certificate cannot be read', () => {
    expect(
      inspectCertificateExpiry('-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----', 'testing', new Date()),
    ).toBe(undefined);
  });
});

describe('inspectConfiguredCertificates', () => {
  it('warns about the certificate of the other environment too, the active one first', () => {
    const testing = createSelfSignedCertificate(10);
    const production = createSelfSignedCertificate(5);

    const notices = inspectConfiguredCertificates(
      { cert: { produccion: production.certPath, testing: testing.certPath } },
      { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() },
    );

    expect(notices.map((notice) => notice.environment)).toEqual(['testing', 'produccion']);
    expect(notices.every((notice) => !notice.expired)).toBe(true);
  }, 10_000);

  it('warns about the other environment even when the active certificate is fine', () => {
    const testing = createSelfSignedCertificate(365);
    const production = createSelfSignedCertificate(10);

    const notices = inspectConfiguredCertificates(
      { cert: { produccion: production.certPath, testing: testing.certPath } },
      { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() },
    );

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ environment: 'produccion', expired: false });
    expect(notices[0]?.summary).toMatch(/^El certificado de producción vence el/);
  }, 10_000);

  it('uses the active certificate already read instead of reading its file again', () => {
    const production = createSelfSignedCertificate(10);

    const notices = inspectConfiguredCertificates(
      { cert: { produccion: '/no/existe/cert.pem' } },
      { activeEnvironment: 'produccion', activePem: production.pem, files: nodeLocalFiles, now: new Date() },
    );

    expect(notices).toHaveLength(1);
    expect(notices[0]?.environment).toBe('produccion');
  }, 10_000);

  it('skips certificates that are not configured or cannot be read', () => {
    expect(
      inspectConfiguredCertificates({}, { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() }),
    ).toEqual([]);
    expect(
      inspectConfiguredCertificates(
        { cert: { produccion: '/no/existe/cert.pem' } },
        { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() },
      ),
    ).toEqual([]);
  });
});

describe('el certificado propio de exportacion (ARQ-22)', () => {
  const own = (cert: string, key = 'x.key') => ({ exportacion: { cert: { testing: cert }, key: { testing: key } } });

  it('entra en los avisos, nombrado y sin mandar a renovar el general', () => {
    const general = createSelfSignedCertificate(365);
    const { certPath } = createSelfSignedCertificate(10);
    const [notice, ...rest] = inspectConfiguredCertificates(
      { cert: { testing: general.certPath }, ...own(certPath) },
      { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() },
    );

    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ environment: 'testing', expired: false, use: 'exportacion' });
    expect(notice?.message).toMatch(/^El certificado de exportación de testing vence el .* Renovalo: /);
    expect(notice?.message).toContain(EXPORT_CERTIFICATE_GUIDE_URL);
  }, 10_000);

  it('sin la clave, o si es el mismo archivo que el general, no suma un aviso', () => {
    const { certPath } = createSelfSignedCertificate(10);
    const inspect = (config: Parameters<typeof inspectConfiguredCertificates>[0]) =>
      inspectConfiguredCertificates(config, { activeEnvironment: 'testing', files: nodeLocalFiles, now: new Date() });

    expect(inspect(own(certPath, ''))).toEqual([]);
    expect(
      inspect({ cert: { testing: certPath }, ...own(`${dirname(certPath)}/./${basename(certPath)}`) }).map(
        ({ use }) => use,
      ),
    ).toEqual([undefined]);
  }, 10_000);

  it('vencido, la sugerencia es cargarlo en la config', () => {
    const notice = describeCertificateExpiry(
      computeCertificateExpiry(EXPIRES_AT, new Date('2026-11-25T12:00:00-03:00')),
      'produccion',
      'exportacion',
    );

    if (!notice) {
      throw new Error('expected a notice');
    }

    const error = new CertificateExpiredError(notice);

    expect(error.code).toBe('CERTIFICATE_EXPIRED');
    expect(error.message).toBe('El certificado de exportación de producción venció el 20/11/2026: ARCA no lo acepta.');
    expect(error.suggestion).toContain('`arcli config establecer exportacion.cert.produccion <ruta>`');
    expect(error.suggestion).not.toContain('arcli certificado');
  });

  it('la E con par propio avisa por el suyo y los de otro entorno, no por el general', () => {
    const notice = (environment: 'produccion' | 'testing', use?: 'exportacion') => ({
      daysRemaining: 5,
      environment,
      expired: false,
      expiresOn: '20/11/2026',
      message: '',
      summary: '',
      ...(use ? { use } : {}),
    });
    const general = notice('testing');
    const exportNotice = notice('testing', 'exportacion');
    const production = notice('produccion');
    const profile = {
      certificateExpiry: general,
      certificateNotices: [general, exportNotice, production],
      environment: 'testing' as const,
    };

    expect(exportCertificateView({ ...profile, config: own('x.crt') })).toEqual({
      certificateExpiry: exportNotice,
      certificateNotices: [exportNotice, production],
    });
    expect(exportCertificateView({ ...profile, config: {} })).toEqual({
      certificateExpiry: general,
      certificateNotices: profile.certificateNotices,
    });
  });
});

describe('CertificateExpiredError', () => {
  it('carries its own code, the guide and the environment to fix', () => {
    const notice = noticeAt('2026-11-25T12:00:00-03:00');

    if (!notice) {
      throw new Error('expected a notice');
    }

    const error = new CertificateExpiredError(notice);

    expect(error.code).toBe('CERTIFICATE_EXPIRED');
    expect(error.message).toBe('El certificado de producción venció el 20/11/2026: ARCA no lo acepta.');
    expect(error.details).toEqual({ entorno: 'produccion', vencimiento: '20/11/2026' });
    expect(error.suggestion).toContain('arcli certificado generar --produccion');
    expect(error.suggestion).toContain(PRODUCTION_RENEWAL_GUIDE_URL);
    expect(error.notice).toBe(notice);
  });
});
