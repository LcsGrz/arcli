import Conf from 'conf';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/billing/voucher-kind-map';
import type { ArcliConfig } from '../../../modules/config/config.schemas';
import type { ConfigService } from '../../../modules/config/config.service';
import type { InvoiceState } from '../../../modules/interactive/invoice-input';
import { stripAnsi } from '../../../ui';
import { openConfigService } from '../../config-service';
import { confirm } from '../prompts';
import { offerSavingCbu } from '../steps/cbu';

vi.mock('../prompts', () => ({
  askTextStep: vi.fn(),
  confirm: vi.fn(),
  isPromptCancellation: (error: unknown) => error instanceof Error && error.name === 'ExitPromptError',
}));

/**
 * REV-52, cruce 2: guardar el CBU escrito a mano con un alias suelto (sin CBU) en la config, hasta el archivo. Desde que
 * se guardan varias cuentas, la oferta suma la cuenta como `config agregar cuenta`; la pregunta y el aviso siguen
 * diciendo, en términos del asistente, que el alias suelto se borra.
 */

const CBU = '0110599520000012345678';
const OLD_ALIAS = 'otra.cuenta';
const STATE: InvoiceState = {
  advanced: { currencyCode: 'ARS', sameCurrency: false },
  cbu: CBU,
  voucherKind: VOUCHER_KIND_MAP.fcea,
};

let directory = '';
let output = '';

function withConfig<T>(run: (service: ConfigService) => T): T {
  const service = openConfigService();

  try {
    return run(service);
  } finally {
    service.close();
  }
}

const saved = (): Pick<ArcliConfig, 'aliasCbu' | 'cbu'> => {
  const { aliasCbu, cbu } = withConfig((service) => service.getConfig());

  return { aliasCbu, cbu };
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-save-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
  withConfig((service) => service.setValue('aliasCbu', OLD_ALIAS));
});

afterEach(() => {
  vi.mocked(process.stdout.write).mockRestore();
  vi.mocked(confirm).mockReset();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe('guardar el CBU con un alias de otra cuenta en la config', () => {
  it('sin alias escrito, lo pregunta, guarda el CBU, borra el alias y lo dice en términos del asistente', async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await offerSavingCbu(saved(), STATE, true);

    expect(vi.mocked(confirm).mock.calls[0]?.[0]).toBe(
      '¿Guardamos el CBU en la config para la próxima y borramos el alias otra.cuenta, que es de otro CBU?',
    );
    expect(saved()).toEqual({ aliasCbu: undefined, cbu: CBU });

    const shown = stripAnsi(output).replace(/[\s│|]+/g, ' ');

    expect(shown).toContain('CBU guardado. Se borró el alias otra.cuenta de la config.');
    // No el aviso de `config agregar cuenta`, que nombra comandos.
    expect(shown).not.toContain('arcli config');
  });

  it('si otra terminal guardó otra cuenta antes del "Sí", la suma sin decir que borró un alias que no borró', async () => {
    const offered = saved();
    const OTHER = '0170099220000067797370';

    vi.mocked(confirm).mockImplementationOnce(async () => {
      withConfig((service) => service.addAccount(OTHER, 'otra.cuenta', { nombre: 'galicia' }));

      return true;
    });

    await offerSavingCbu(offered, STATE, true);

    // La otra quedó predeterminada, con su alias; la escrita se sumó sin tocarla.
    expect(saved()).toEqual({ aliasCbu: 'otra.cuenta', cbu: OTHER });
    expect(withConfig((service) => service.getConfig().cuentas?.map((account) => account.cbu))).toEqual([OTHER, CBU]);
    expect(stripAnsi(output)).not.toContain('Se borró');
  });

  it('si otra terminal guardó el mismo CBU mientras tanto, queda guardado, sin error ni aviso', async () => {
    const offered = saved();

    vi.mocked(confirm).mockImplementationOnce(async () => {
      withConfig((service) => service.addAccount(CBU, undefined, { nombre: 'nacion' }));

      return true;
    });

    await expect(offerSavingCbu(offered, STATE, true)).resolves.toBeUndefined();
    expect(saved()).toEqual({ aliasCbu: undefined, cbu: CBU });
    expect(withConfig((service) => service.getConfig().cuentas)).toEqual([{ cbu: CBU, nombre: 'nacion' }]);
    expect(stripAnsi(output)).toBe('');
  });

  it.each([
    ['"No"', () => vi.mocked(confirm).mockResolvedValueOnce(false)],
    [
      'Ctrl+C',
      () => vi.mocked(confirm).mockRejectedValueOnce(Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' })),
    ],
  ])('%s no cambia nada', async (_name, answer) => {
    answer();

    await offerSavingCbu(saved(), STATE, true);

    expect(saved()).toEqual({ aliasCbu: OLD_ALIAS, cbu: undefined });
    expect(output).toBe('');
  });

  it('con alias escrito guarda los dos, sin aviso', async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await offerSavingCbu(saved(), { ...STATE, cbuAlias: 'mi.alias.cbu' }, true);

    expect(saved()).toEqual({ aliasCbu: 'mi.alias.cbu', cbu: CBU });
    expect(output).toBe('');
  });

  it.each([
    ['el CBU y el alias', { ...STATE, cbuAlias: 'mi.alias.cbu' }],
    ['el CBU, borrando el alias', STATE],
  ])('%s se guardan en una sola escritura', async (_name, state) => {
    vi.mocked(confirm).mockResolvedValueOnce(true);
    withConfig((service) => service.ensureInitialized());

    const original = Object.getOwnPropertyDescriptor(Conf.prototype, 'store');
    let writes = 0;

    // La primera escritura pasa: con una por clave, quedaría el CBU sin su alias.
    const write = vi.spyOn(Conf.prototype, 'store', 'set').mockImplementation(function (this: Conf, value) {
      writes += 1;

      if (writes > 1) {
        throw new Error('disco lleno');
      }

      original?.set?.call(this, value);
    });

    await offerSavingCbu(saved(), state, true);

    write.mockRestore();

    expect(writes).toBe(1);
    expect(saved()).toEqual({ aliasCbu: state.cbuAlias, cbu: CBU });
  });

  it('si el disco falla, queda como estaba y no avisa', async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);

    const before = saved();
    const write = vi.spyOn(Conf.prototype, 'store', 'set').mockImplementation(() => {
      throw new Error('disco lleno');
    });

    await expect(offerSavingCbu(before, { ...STATE, cbuAlias: 'mi.alias.cbu' }, true)).rejects.toThrow('disco lleno');

    write.mockRestore();

    expect(saved()).toEqual(before);
    expect(output).toBe('');
  });

  it('si el CBU no se puede guardar, el alias queda', async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await expect(offerSavingCbu(saved(), { ...STATE, cbu: '123' }, true)).rejects.toThrow();
    expect(saved()).toEqual({ aliasCbu: OLD_ALIAS, cbu: undefined });
  });
});
