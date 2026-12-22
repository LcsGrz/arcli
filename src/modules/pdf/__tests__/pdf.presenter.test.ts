import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { formatPdfOutcomeAsText, formatPdfStatusAsText, serializePdfStatus } from '../pdf.presenter';

const flat = (text: string) => stripAnsi(text).replaceAll(/[│╏┃\s]+/g, ' ');

describe('estado de los PDF', () => {
  const path = '/plugins/pdf';

  it('listo, sin nada que instalar ni que borrar', () => {
    const status = { oldPlugin: { path }, version: '0.1.0' };

    expect(flat(formatPdfStatusAsText(status))).toContain('0.1.0');
    expect(flat(formatPdfStatusAsText(status))).not.toMatch(/instalar`|Avisos/i);
    // Los campos de cuando había un plugin son contrato hasta la 3.0; `avisos` es el único que se suma.
    expect(serializePdfStatus(status)).toEqual({
      avisos: [],
      instalado: true,
      navegador: null,
      origenNavegador: null,
      ruta: path,
      version: '0.1.0',
      versionInstalada: '0.1.0',
    });
  });

  it('con el plugin de antes: cuánto ocupa y cómo borrarlo, en el texto y en el JSON', () => {
    const status = { oldPlugin: { bytes: 380_000_000, path }, version: '0.1.0' };
    const notice =
      'ARCLI ya no usa el plugin de PDF que habías instalado, y ocupa 362 MB. Borralo con `arcli pdf desinstalar`.';

    expect(serializePdfStatus(status, ['otro']).avisos).toEqual(['otro', notice]);
    expect(flat(formatPdfStatusAsText(status))).toContain('ocupa 362 MB');
  });
});

describe('estado de los PDF con `pdfNavegador` guardada', () => {
  it('dice que no se usa y cómo sacarla, en el texto y en el JSON', () => {
    const status = { browserKey: true, oldPlugin: { path: '/plugins/pdf' }, version: '0.1.0' };

    expect(serializePdfStatus(status).avisos).toEqual([
      expect.stringContaining('`arcli config eliminar pdfNavegador`'),
    ]);
    expect(flat(formatPdfStatusAsText(status))).toContain('pdfNavegador');
  });
});

describe('formatPdfOutcomeAsText', () => {
  it('un PDF guardado, con lo que no pudo dibujar', () => {
    const missingCharacters = { itemCount: 1, texts: [{ characters: ['王'], field: 'receptor.razonSocial' }] };

    expect(formatPdfOutcomeAsText({ path: '/a.pdf' })).not.toMatch(/avisos/i);
    expect(flat(formatPdfOutcomeAsText({ missingCharacters, path: '/a.pdf' }))).toContain(
      '"王" en el nombre del receptor',
    );
  });
});
