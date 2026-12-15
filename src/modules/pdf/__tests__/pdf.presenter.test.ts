import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { formatPdfPluginStatusAsText, serializePdfPluginStatus } from '../pdf.presenter';

describe('formatPdfPluginStatusAsText', () => {
  const base = { browser: '/chrome', browserSource: 'sistema', path: '/plugins/pdf', version: '0.2.1' } as const;

  it('instalado con otra versión de ARCLI: está listo y recomienda reinstalarlo', () => {
    const text = stripAnsi(
      formatPdfPluginStatusAsText({ ...base, installed: true, installedVersion: '0.2.1', staleInstall: true }),
    );

    expect(text).toContain('0.2.1 (instalada con otra versión de ARCLI)');
    expect(text).toContain('Listo para generar PDFs. Te conviene correr `arcli pdf instalar`');
  });

  it('sin instalar sigue pidiendo instalarlo', () => {
    const text = stripAnsi(formatPdfPluginStatusAsText({ ...base, installed: false }));

    expect(text).toContain('no instalada (ARCLI usa la 0.2.1)');
    expect(text).toContain('Instalalo con `arcli pdf instalar`.');
  });

  it('el JSON no suma campos', () => {
    expect(
      Object.keys(
        serializePdfPluginStatus({ ...base, installed: true, installedVersion: '0.2.1', staleInstall: true }),
      ),
    ).toEqual(['instalado', 'navegador', 'origenNavegador', 'ruta', 'version', 'versionInstalada']);
  });
});
