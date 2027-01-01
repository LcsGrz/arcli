import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { openConfigFileStore } from '../../../services/files/conf-config-store';
import { nodeLocalFiles } from '../../../services/files/local-files';
import { ConfigService } from '../config.service';
import { buildConfigDoctorReport } from '../config-doctor';
import { givenAccountName, resolvePdfAccount } from '../pdf-account';

const GALICIA = { alias: 'mi.alias.galicia', cbu: '0070054220000001234569', nombre: 'galicia' };
const NACION = { alias: 'Mi.Alias.Nacion', cbu: '0110599520000012345678', nombre: 'nacion' };
const directories: string[] = [];

/** Con `galicia` predeterminada y `nacion`. */
function createService(): ConfigService {
  const cwd = mkdtempSync(join(tmpdir(), 'arcli-pdf-cuenta-'));

  directories.push(cwd);

  const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(cwd) });

  service.addAccount(NACION.cbu, NACION.alias, { nombre: NACION.nombre });
  service.addAccount(GALICIA.cbu, GALICIA.alias, { nombre: GALICIA.nombre, predeterminada: true });

  return service;
}

const saved = (service: ConfigService) =>
  (JSON.parse(readFileSync(service.getPath(), 'utf8')) as { pdfCuenta?: string }).pdfCuenta;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('config establecer pdfCuenta', () => {
  it.each([
    ['su nombre', 'Nacion', 'nacion'],
    ['su CBU', NACION.cbu, 'nacion'],
    ['su alias', 'mi.alias.nacion', 'nacion'],
    ['la predeterminada', ' Predeterminada ', 'predeterminada'],
    ['ninguna', 'NO', 'no'],
  ])('con %s guarda cuál es, no el CBU', (_name, typed, stored) => {
    const service = createService();

    expect(service.repairValue('pdfCuenta', typed).warnings).toBeUndefined();
    expect(saved(service)).toBe(stored);
  });

  it.each(['santander', '0170099220000067797370', 'otro.alias'])(
    'una que no está guardada (%s) se rechaza, con las guardadas, y no cambia nada',
    (typed) => {
      const service = createService();

      service.setValue('pdfCuenta', 'galicia');

      expect(() => service.repairValue('pdfCuenta', typed)).toThrow(
        expect.objectContaining({
          code: 'INPUT_VALIDATION_ERROR',
          message: expect.stringContaining(`No hay una cuenta guardada con`),
          suggestion: expect.stringContaining('galicia (0070054220000001234569)'),
        }),
      );
      expect(saved(service)).toBe('galicia');
    },
  );

  it('una cuenta que se llama como una opción se guarda por su CBU', () => {
    const service = createService();

    service.addAccount('0170099220000067797370', undefined, { nombre: 'no' });
    service.setValue('pdfCuenta', '0170099220000067797370');

    expect(saved(service)).toBe('0170099220000067797370');
    expect(resolvePdfAccount(service.getConfig())?.account?.nombre).toBe('no');
  });

  it('la predeterminada sin ninguna guardada se acepta y avisa', () => {
    const service = createService();

    service.repairUnset('cuenta', 'galicia');
    service.repairUnset('cuenta', 'nacion');

    expect(service.repairValue('pdfCuenta', 'predeterminada').warnings).toEqual([
      expect.stringContaining('No hay una cuenta bancaria predeterminada'),
    ]);
  });
});

describe('la cuenta que sale en el PDF', () => {
  it('sin la clave o con `no`, ninguna', () => {
    const config = createService().getConfig();

    expect(resolvePdfAccount(config)).toBeUndefined();
    expect(resolvePdfAccount({ ...config, pdfCuenta: 'no' })).toBeUndefined();
  });

  it('sale con los datos de ahora: otro alias u otra predeterminada cambian el próximo PDF', () => {
    const service = createService();

    service.setValue('pdfCuenta', 'nacion');
    service.changeAccountAlias('nacion', 'alias.nuevo');
    expect(resolvePdfAccount(service.getConfig())).toEqual({ account: { ...NACION, alias: 'alias.nuevo' } });

    service.setValue('pdfCuenta', 'predeterminada');
    expect(resolvePdfAccount(service.getConfig())).toEqual({ account: GALICIA });
    service.setValue('cuenta', 'nacion');
    expect(resolvePdfAccount(service.getConfig())?.account?.cbu).toBe(NACION.cbu);
  });

  it('eliminada, no sale ninguna en su lugar: avisa al eliminarla y en `config revisar`', () => {
    const service = createService();

    service.setValue('pdfCuenta', 'nacion');

    expect(service.repairUnset('cuenta', 'galicia').warnings?.join()).not.toContain('pdfCuenta');
    expect(service.repairUnset('cuenta', 'nacion').warnings).toEqual([
      'Era la cuenta de tus PDF (`pdfCuenta`): van a salir sin cuenta para pagar. Elegí otra con `arcli config establecer pdfCuenta <nombre|CBU>`.',
    ]);

    const config = service.getConfig();

    expect(resolvePdfAccount(config)).toEqual({ missing: 'nacion' });
    expect(buildConfigDoctorReport(config, new Date(), nodeLocalFiles, []).checks).toContainEqual({
      category: 'warning',
      detail: expect.stringContaining('La cuenta nacion ya no está guardada'),
      label: 'Cuenta del PDF',
      section: 'pdf',
    });
  });

  it('un alias escrito a mano en el archivo no elige una cuenta', () => {
    expect(resolvePdfAccount({ ...createService().getConfig(), pdfCuenta: 'mi.alias.nacion' })).toEqual({
      missing: 'mi.alias.nacion',
    });
  });

  it('el nombre automático no va al PDF; el que puso la persona, sí', () => {
    expect(givenAccountName({ cbu: NACION.cbu, nombre: 'cuenta-5678' })).toBeUndefined();
    expect(givenAccountName({ cbu: NACION.cbu, nombre: 'cuenta-5678-2' })).toBeUndefined();
    expect(givenAccountName({ cbu: NACION.cbu, nombre: 'cuenta-1111' })).toBe('cuenta-1111');
    expect(givenAccountName(NACION)).toBe('nacion');
  });
});

describe('con pago en CBU informada', () => {
  const WARNING = [expect.stringContaining('tiene que ser la que le informaste a ARCA')];

  it('avisa al elegir la cuenta y al elegir la factura A, en cualquier orden', () => {
    const first = createService();

    first.setValue('emisor.facturaA', 'cbu-informada');
    expect(first.repairValue('pdfCuenta', 'galicia').warnings).toEqual(WARNING);
    expect(first.repairValue('pdfCuenta', 'no').warnings).toBeUndefined();

    const second = createService();

    expect(second.repairValue('emisor.facturaA', 'cbu-informada').warnings).toBeUndefined();
    second.setValue('emisor.facturaA', 'comun');
    second.setValue('pdfCuenta', 'galicia');
    expect(second.repairValue('emisor.facturaA', 'cbu-informada').warnings).toEqual(WARNING);
  });
});
