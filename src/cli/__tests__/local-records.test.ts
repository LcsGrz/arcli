import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LocalSaveSubject } from '../../modules/local-data/local-save.presenter';
import { stripAnsi } from '../../ui';
import { withLocalSaveWarnings, writeLocalSaveNotices } from '../local-records';

/** Los avisos del guardado en esta computadora (LIBRO-1 PR 2): en `avisos` del `--json` y en el panel de stderr. */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const NOT_SAVED: LocalSaveSubject = {
  cae: '75123456789042',
  environment: 'testing',
  number: 42,
  pointOfSale: 3,
  report: { kind: 'failed', reason: 'locked' },
  shortcut: 'fc',
};

const NOTICE =
  'El comprobante está emitido (CAE 75123456789042), pero no se pudo guardar en esta computadora: la base la está usando otro ARCLI. No lo vuelvas a emitir. Cerrá los otros ARCLI y lo que tenga abierta la base (o retomá con `fg` el que pausaste con Ctrl+Z). Si no hay ninguno abierto, puede ser OneDrive o un antivirus: no sincronices la carpeta de datos. Cuando lo arregles, se guarda al consultarlo con `arcli consultar fc 42 --pv 3 --testing`.';

describe('withLocalSaveWarnings', () => {
  it('suma el aviso a los avisos que ya tenía el comprobante, sin perderlos', () => {
    expect(withLocalSaveWarnings({ warnings: ['Aviso de ARCA.'] }, NOT_SAVED)).toEqual({
      warnings: ['Aviso de ARCA.', NOTICE],
    });
  });

  it('sin avisos previos, queda solo el del guardado', () => {
    expect(withLocalSaveWarnings({}, NOT_SAVED)).toEqual({ warnings: [NOTICE] });
  });
});

describe('writeLocalSaveNotices', () => {
  it('escribe el panel "Datos locales" en stderr, no en stdout', () => {
    vi.stubEnv('NO_COLOR', '1');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    writeLocalSaveNotices([undefined, NOT_SAVED]);

    const written = stripAnsi(stderr.mock.calls.map(([chunk]) => String(chunk)).join(''));

    // El título va en mayúsculas (docs/design-system.md).
    expect(written).toContain('DATOS LOCALES');
    expect(written).toContain('No lo vuelvas a emitir');
    expect(stdout).not.toHaveBeenCalled();
  });
});
