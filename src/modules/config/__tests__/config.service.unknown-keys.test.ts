import { describe, expect, it } from 'vitest';

import { nodeLocalFiles } from '../../../services/files/local-files';
import { MemoryConfigStore } from '../../../testing/memory-config-store';
import { CONFIG_DEFAULTS } from '../config.schemas';
import { ConfigService } from '../config.service';
import type { StoredConfig } from '../config-store';

/**
 * Las claves que esta versión no conoce (las de una versión más nueva, si la persona volvió a una anterior) viven en
 * el archivo: abrir ARCLI no lo reescribe, y guardar otro cambio no las borra. Lo que devuelve el servicio sigue sin
 * ellas.
 */

const CUIT = '20123456786';
const CBU = '0110599520000012345678';

/** Sana y completa: abrirla no tiene nada que escribir. */
const HEALTHY: StoredConfig = { ...CONFIG_DEFAULTS, cuit: CUIT, monedaPorDefecto: 'USD', puntoVentaPorDefecto: 4 };

/** Lo que guardó una versión más nueva: una clave de primer nivel y una dentro de `emisor`. */
const FROM_NEWER_VERSION: StoredConfig = {
  ...HEALTHY,
  claveNuevaDeLa29: { activa: true },
  emisor: { nuevoCampo: 'de la 2.9', razonSocial: 'Ana Ficticia' },
};

function open(initial: StoredConfig) {
  const store = new MemoryConfigStore({ initial });
  const service = new ConfigService({ files: nodeLocalFiles, store });

  store.updates = 0;
  store.writes.length = 0;

  return { service, store };
}

describe('ConfigService con claves que esta versión no conoce', () => {
  describe('abrir sin cambiar nada no escribe', () => {
    it('ensureInitialized sobre una config sana y completa', () => {
      const { service, store } = open(HEALTHY);

      service.ensureInitialized();

      expect(store.writes).toEqual([]);
      expect(store.read()).toEqual(HEALTHY);
    });

    it('ensureInitialized sobre una config con claves desconocidas', () => {
      const { service, store } = open(FROM_NEWER_VERSION);

      service.ensureInitialized();

      expect(store.writes).toEqual([]);
      expect(store.read()).toEqual(FROM_NEWER_VERSION);
    });
  });

  describe('las desconocidas sobreviven a un cambio de otra clave', () => {
    const CHANGES: ReadonlyArray<readonly [name: string, change: (service: ConfigService) => unknown]> = [
      ['ensureInitialized', (service) => service.ensureInitialized()],
      ['setValue', (service) => service.setValue('moneda', 'pes')],
      ['unsetValue', (service) => service.unsetValue('puntoVenta')],
      ['addAccount', (service) => service.addAccount(CBU, undefined)],
    ];

    it.each(CHANGES)('%s', (_name, change) => {
      const { service, store } = open(FROM_NEWER_VERSION);

      change(service);

      expect(store.read()).toMatchObject({
        claveNuevaDeLa29: { activa: true },
        emisor: { nuevoCampo: 'de la 2.9', razonSocial: 'Ana Ficticia' },
      });
    });

    it.each(CHANGES)('%s sigue guardando lo que cambia', (name, change) => {
      const { service, store } = open(FROM_NEWER_VERSION);

      change(service);

      const expected: Record<string, StoredConfig> = {
        addAccount: { cbu: CBU },
        ensureInitialized: { monedaPorDefecto: 'USD' },
        setValue: { monedaPorDefecto: 'PES' },
        unsetValue: { monedaPorDefecto: 'USD' },
      };

      expect(store.read()).toMatchObject({ cuit: CUIT, ...expected[name] });

      if (name === 'unsetValue') {
        expect(store.read()).not.toHaveProperty('puntoVentaPorDefecto');
      }
    });
  });

  describe('lo que un cambio borra sigue borrado', () => {
    it('unsetValue deja el archivo sin la clave', () => {
      const { service, store } = open(FROM_NEWER_VERSION);

      service.unsetValue('puntoVenta');

      expect(store.writes).toHaveLength(1);
      expect(store.read()).not.toHaveProperty('puntoVentaPorDefecto');
    });

    it('establecer filasPorLista borra la deprecada comprobantesPorLista', () => {
      const { service, store } = open({ ...FROM_NEWER_VERSION, comprobantesPorLista: 8 });

      service.setValue('filasPorLista', '20');

      expect(store.read()).toMatchObject({ filasPorLista: 20 });
      expect(store.read()).not.toHaveProperty('comprobantesPorLista');
    });

    it('eliminar filasPorLista borra también la deprecada comprobantesPorLista', () => {
      const { service, store } = open({ ...FROM_NEWER_VERSION, comprobantesPorLista: 8, filasPorLista: 20 });

      service.unsetValue('filasPorLista');

      expect(store.read()).not.toHaveProperty('filasPorLista');
      expect(store.read()).not.toHaveProperty('comprobantesPorLista');
    });
  });

  describe('el servicio no muestra las desconocidas', () => {
    const RETURNED: ReadonlyArray<readonly [name: string, read: (service: ConfigService) => unknown]> = [
      ['getConfig', (service) => service.getConfig()],
      ['ensureInitialized', (service) => service.ensureInitialized()],
      ['setValue', (service) => service.setValue('moneda', 'pes')],
      ['unsetValue', (service) => service.unsetValue('puntoVenta')],
      ['addAccount', (service) => (service.addAccount(CBU, undefined) as { config: unknown }).config],
    ];

    it.each(RETURNED)('%s', (_name, read) => {
      const { service } = open(FROM_NEWER_VERSION);
      const config = read(service) as Record<string, unknown>;

      expect(config).not.toHaveProperty('claveNuevaDeLa29');
      expect(config.emisor).toEqual({ razonSocial: 'Ana Ficticia' });
    });
  });
});

describe('ConfigService con claves desconocidas adentro de cada cuenta', () => {
  const NACION = '0170099220000067797370';
  const THIRD = '2850590940090418135201';

  /** Dos cuentas guardadas por una versión más nueva, cada una con `banco`. */
  const WITH_ACCOUNTS: StoredConfig = {
    ...HEALTHY,
    cbu: CBU,
    cuentas: [
      { banco: 'Macro', cbu: CBU, nombre: 'macro' },
      { alias: 'otro.alias.cbu', banco: 'Nación', cbu: NACION, nombre: 'nacion' },
    ],
  };

  const accounts = (store: MemoryConfigStore) => store.read().cuentas as Array<Record<string, unknown>>;

  it('cambiar otra clave conserva las de cada cuenta', () => {
    const { service, store } = open(WITH_ACCOUNTS);

    service.setValue('moneda', 'pes');

    expect(accounts(store)).toEqual(WITH_ACCOUNTS.cuentas);
  });

  it('agregar una cuenta conserva las de las otras, y la nueva no trae ninguna', () => {
    const { service, store } = open(WITH_ACCOUNTS);

    service.addAccount(THIRD, undefined, { nombre: 'tercera' });

    expect(accounts(store)).toEqual([...(WITH_ACCOUNTS.cuentas as unknown[]), { cbu: THIRD, nombre: 'tercera' }]);
  });

  it('cambiar el alias de una cuenta conserva las suyas y las de las otras', () => {
    const { service, store } = open(WITH_ACCOUNTS);

    service.changeAccountAlias('nacion', 'nuevo.alias.cbu');

    expect(accounts(store)).toEqual([
      { banco: 'Macro', cbu: CBU, nombre: 'macro' },
      { alias: 'nuevo.alias.cbu', banco: 'Nación', cbu: NACION, nombre: 'nacion' },
    ]);
  });

  it('borrar el alias de una cuenta no lo devuelve', () => {
    const { service, store } = open(WITH_ACCOUNTS);

    service.changeAccountAlias('nacion', undefined);

    expect(accounts(store)[1]).toEqual({ banco: 'Nación', cbu: NACION, nombre: 'nacion' });
  });

  it('eliminar una cuenta no la resucita', () => {
    const { service, store } = open(WITH_ACCOUNTS);

    service.repairUnset('cuenta', 'nacion');

    expect(JSON.stringify(store.read())).not.toContain(NACION);
    expect(JSON.stringify(store.read())).not.toContain('Nación');
  });

  it('el servicio no muestra las desconocidas de las cuentas', () => {
    const { service } = open(WITH_ACCOUNTS);

    expect(JSON.stringify(service.getConfig())).not.toContain('banco');
    expect(JSON.stringify(service.setValue('moneda', 'pes'))).not.toContain('banco');
  });
});
