import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { formatCertificateStatusAsText, formatGeneratedRequestAsText } from '../certificate.presenter';

const NOW = new Date('2026-11-04T12:00:00Z');

describe('formatCertificateStatusAsText', () => {
  it('shows one box per environment, with expiry, files and a pending request', () => {
    const text = stripAnsi(
      formatCertificateStatusAsText(
        [
          {
            environment: 'testing',
            pendingRequestPath: '/c/arcli/certificados/1/testing.nueva.csr',
            unreadable: false,
          },
          {
            alias: 'arcli',
            certificatePath: '/c/arcli/certificados/1/produccion.crt',
            environment: 'produccion',
            expiresAt: new Date('2026-11-20T12:00:00Z'),
            keyPath: '/c/arcli/certificados/1/produccion.key',
            unreadable: false,
          },
        ],
        NOW,
      ),
    );

    expect(text).toContain('CERTIFICADO DE TESTING');
    expect(text).toContain('Sin certificado');
    expect(text).toContain('Hay un pedido sin importar: testing.nueva.csr');
    expect(text).toContain('CERTIFICADO DE PRODUCCIÓN');
    expect(text).toMatch(/Vence\s+20\/11\/2026\s+\(vence en 16 días: renovalo\)/);
    expect(text).toContain('.../arcli/certificados/1/produccion.key');
  });

  it('cuenta los días por fecha argentina: a menos de 24 horas pero al día siguiente, vence mañana', () => {
    const at = (now: string, expiresAt: string) =>
      stripAnsi(
        formatCertificateStatusAsText(
          [
            {
              certificatePath: '/c/arcli/certificados/1/testing.crt',
              environment: 'testing',
              expiresAt: new Date(expiresAt),
              keyPath: '/c/arcli/certificados/1/testing.key',
              unreadable: false,
            },
          ],
          new Date(now),
        ),
      );

    expect(at('2026-11-19T20:00:00-03:00', '2026-11-20T10:00:00-03:00')).toMatch(
      /Vence\s+20\/11\/2026\s+\(vence mañana: renovalo\)/,
    );
    expect(at('2026-11-20T08:00:00-03:00', '2026-11-20T10:00:00-03:00')).toContain('(vence hoy: renovalo)');
    expect(at('2026-10-20T12:00:00-03:00', '2026-11-20T10:00:00-03:00')).toMatch(/\(vence en 31 días\)/);
  });

  it('says when the configured certificate cannot be read', () => {
    const text = stripAnsi(
      formatCertificateStatusAsText([{ certificatePath: '/c/x.crt', environment: 'testing', unreadable: true }], NOW),
    );

    expect(text).toContain('No se puede leer');
  });

  it('un pedido cuya clave no se puede leer dice cuál es, debajo del pedido', () => {
    const text = stripAnsi(
      formatCertificateStatusAsText(
        [
          {
            environment: 'testing',
            pendingProblem: 'la clave privada .../1/testing.nueva.key: no tenés permiso',
            pendingRequestPath: '/c/arcli/certificados/1/testing.nueva.csr',
            unreadable: false,
          },
        ],
        NOW,
      ),
    );

    expect(text).toMatch(
      /Hay un pedido sin importar: testing\.nueva\.csr[\s\S]*No se pudo leer la clave privada \.\.\.\/1\/testing\.nueva\.key: no tenés permiso\./,
    );
  });

  it('un certificado sin alias no muestra la fila, ni N/D (TUI-20)', () => {
    const text = stripAnsi(
      formatCertificateStatusAsText(
        [
          {
            certificatePath: '/c/arcli/certificados/1/testing.crt',
            environment: 'testing',
            expiresAt: new Date('2027-11-20T12:00:00Z'),
            keyPath: '/c/arcli/certificados/1/testing.key',
            unreadable: false,
          },
        ],
        NOW,
      ),
    );

    expect(text).toMatch(/Vence\s+20\/11\/2027/);
    expect(text).not.toContain('Alias');
    expect(text).not.toContain('N/D');
  });
});

describe('formatGeneratedRequestAsText', () => {
  const request = {
    alias: 'arcli',
    csrPem: '-----BEGIN CERTIFICATE REQUEST-----',
    cuit: '20123456786',
    environment: 'testing' as const,
    keyPath: '/c/arcli/certificados/1/testing.nueva.key',
    requestPath: '/c/arcli/certificados/1/testing.nueva.csr',
  };

  it('sin certificado activo no habla del actual; con uno, dice que sigue andando', () => {
    const flat = (hasActiveCertificate: boolean) =>
      stripAnsi(formatGeneratedRequestAsText({ ...request, hasActiveCertificate })).replace(/[│\s]+/g, ' ');

    expect(flat(false)).not.toContain('certificado actual');
    expect(flat(true)).toContain('Tu certificado actual sigue andando hasta que importes el nuevo.');
  });
});
