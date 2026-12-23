import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { signRequestLikeArca } from '../../../modules/certificates/__tests__/fake-arca-ca';
import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { runCertificateMenu, runGenerateCertificate, runImportCertificate } from '../certificate.flow';
import { askTextStep, chooseOne, chooseStep, confirm } from '../prompts';

vi.mock('../prompts', async () => ({
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
  isPromptCancellation: (await import('../../prompt-cancellation')).isPromptCancellation,
}));

// Pocas claves RSA por archivo, reusadas: generar una por pedido hacía lento el archivo.
vi.mock('node:crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:crypto')>();
  const { pooledGenerateKeyPairSync } = await import('../../../modules/certificates/__tests__/rsa-key-pool');

  return { ...original, generateKeyPairSync: pooledGenerateKeyPairSync(original.generateKeyPairSync) };
});

const state = vi.hoisted(() => ({ config: {} as Record<string, unknown>, root: '' }));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public changeValues({ set }: { readonly set: ReadonlyArray<readonly [string, string]> }) {
      set.forEach(([key, value]) => this.setValue(key, value));
    }
    public getCertificatesPath() {
      return join(state.root, 'certificados');
    }
    public getConfig() {
      return state.config;
    }
    public setValue(key: string, value: string) {
      const [group, environment] = key.split('.') as ['cert' | 'key', string];

      state.config = {
        ...state.config,
        [group]: { ...(state.config[group] as object), [environment]: value },
      };
    }
  },
}));

const askTextMock = vi.mocked(askTextStep);
const chooseStepMock = vi.mocked(chooseStep);
const menuMock = vi.mocked(chooseOne);
let output = '';

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'arcli-certificate-flow-'));
  state.config = {
    cert: {},
    cuit: '20123456786',
    emisor: {},
    entornoPorDefecto: 'testing',
    key: {},
    output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
  };
  output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
});

afterEach(() => {
  rmSync(state.root, { force: true, recursive: true });
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** El CSR que dejo `generar`, firmado como ARCA, en un .crt con un espacio en el nombre. */
function downloadCertificate(environment = 'testing'): string {
  const csr = readFileSync(join(state.root, 'certificados', '20123456786', `${environment}.nueva.csr`), 'utf8');
  const path = join(state.root, 'mi certificado.crt');

  writeFileSync(path, signRequestLikeArca(csr));

  return path;
}

describe('runGenerateCertificate', () => {
  it('arma el pedido, muestra el CSR y lo deja pendiente si el .crt todavía no está', async () => {
    askTextMock.mockResolvedValueOnce('mi-pc');
    chooseStepMock.mockResolvedValueOnce('despues');

    await expect(runGenerateCertificate('testing')).resolves.toBe('pendiente');

    expect(output).toContain('BEGIN CERTIFICATE REQUEST');
    expect(output).toContain('Certificados de ARCA');
    expect(state.config.cert).toEqual({});
  });

  it('carga el .crt en el momento, aunque la ruta venga arrastrada con espacios escapados', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('testing').mockImplementationOnce(async () => {
      const path = downloadCertificate();

      // Arrastrado a la terminal: macOS escapa los espacios; Windows lo pega entre comillas.
      askTextMock.mockResolvedValueOnce(process.platform === 'win32' ? `"${path}"` : `${path.replace(/ /g, '\\ ')} `);

      return 'importar';
    });

    await expect(runGenerateCertificate()).resolves.toBe('importado');

    expect(state.config.cert).toEqual({ testing: join(state.root, 'certificados', '20123456786', 'testing.crt') });
    expect(output).toContain('cargado');
  });

  it('con un pedido pendiente, ofrece verlo de nuevo sin armar otro', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');

    const csr = readFileSync(join(state.root, 'certificados', '20123456786', 'testing.nueva.csr'), 'utf8');

    output = '';
    chooseStepMock.mockResolvedValueOnce('ver').mockResolvedValueOnce('despues');

    await runGenerateCertificate('testing');

    expect(output).toContain(csr.replace(/\r/g, '').trim());
    expect(askTextMock).toHaveBeenCalledTimes(1);
  });
});

describe('runGenerateCertificate: el pedido pendiente y el aviso de después', () => {
  const folder = () => join(state.root, 'certificados', '20123456786');

  it('sin certificado activo, el aviso no habla de seguir usando el actual', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');

    await runGenerateCertificate('testing');

    expect(stripAnsi(output)).toContain('Cuando tengas el .crt');
    expect(output).not.toContain('certificado actual');
  });

  it('con certificado activo, el aviso dice que se sigue usando', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('importar');
    askTextMock.mockImplementationOnce(async () => downloadCertificate());
    await expect(runGenerateCertificate('testing')).resolves.toBe('importado');

    output = '';
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');

    expect(stripAnsi(output).replace(/[│\s]+/g, ' ')).toContain('Hasta entonces seguís usando el certificado actual.');
    expect(stripAnsi(output).replace(/[│\s]+/g, ' ')).toContain('Tu certificado actual sigue andando');
  });

  it('un CSR sin su clave no es un pedido: arma otro sin preguntar, como `certificado generar`', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');
    rmSync(join(folder(), 'testing.nueva.key'));

    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');

    await expect(runGenerateCertificate('testing')).resolves.toBe('pendiente');
    expect(chooseStepMock).not.toHaveBeenCalledWith(expect.stringContaining('sin importar'), expect.anything());
  });

  it('una clave pendiente sin su CSR sigue siendo un pedido: solo ofrece descartarlo', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');
    rmSync(join(folder(), 'testing.nueva.csr'));

    chooseStepMock.mockResolvedValueOnce(BACK);

    await expect(runGenerateCertificate('testing')).resolves.toBe(BACK);
    expect(chooseStepMock).toHaveBeenLastCalledWith(expect.stringContaining('sin importar'), [
      expect.objectContaining({ value: 'reemplazar' }),
    ]);
  });

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'con la clave pendiente sin permiso, dice qué archivo no se puede leer y no arma nada',
    async () => {
      askTextMock.mockResolvedValueOnce('arcli');
      chooseStepMock.mockResolvedValueOnce('despues');
      await runGenerateCertificate('testing');
      chmodSync(join(folder(), 'testing.nueva.key'), 0o000);
      output = '';
      vi.clearAllMocks();

      try {
        await expect(runGenerateCertificate('testing')).resolves.toBe(BACK);
      } finally {
        chmodSync(join(folder(), 'testing.nueva.key'), 0o600);
      }

      expect(stripAnsi(output)).toContain('.../20123456786/testing.nueva.key: no tenés permiso');
      expect(output).not.toContain('EACCES');
      expect(askTextMock).not.toHaveBeenCalled();
    },
  );
});

describe('runImportCertificate', () => {
  it('pregunta antes de reemplazar otro certificado y no toca nada si se dice que no', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');
    state.config = { ...state.config, cert: { testing: '/otra/carpeta/cert.crt' } };
    askTextMock.mockResolvedValueOnce(downloadCertificate());
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await expect(runImportCertificate()).resolves.toBe(BACK);

    expect(state.config.cert).toEqual({ testing: '/otra/carpeta/cert.crt' });
    // La misma caja que `arcli certificado importar`, en vez del aviso amarillo centrado.
    expect(stripAnsi(output)).toContain('REEMPLAZAR CERTIFICADO');
    expect(stripAnsi(output)).toContain('No se reemplazó nada: sigue el certificado actual.');
    // Revisión de #362 (decidido por Lucas): arranca en "No", como restaurar y eliminar.
    expect(confirm).toHaveBeenCalledWith(
      '¿Lo reemplazamos por el nuevo?',
      'Sí, reemplazar',
      'No, dejar el actual',
      undefined,
      expect.objectContaining({ compactTop: true, defaultAnswer: false }),
    );
  });

  it('muestra el error de un certificado que no corresponde y vuelve', async () => {
    const path = join(state.root, 'otro.crt');

    writeFileSync(path, 'no es un certificado');
    askTextMock.mockResolvedValueOnce(path);

    await expect(runImportCertificate()).resolves.toBe(BACK);

    expect(output).toContain('no tiene un certificado');
  });

  it('un archivo que no se puede leer se muestra en castellano y vuelve', async () => {
    askTextMock.mockResolvedValueOnce(state.root);

    await expect(runImportCertificate()).resolves.toBe(BACK);

    expect(output).toContain('No se pudo leer');
    expect(output).toContain('es una carpeta');
    expect(output).not.toContain('EISDIR');
  });

  it('valida que el archivo exista', async () => {
    askTextMock.mockImplementationOnce(async (_message, options) => {
      expect(options?.validate?.('/no/existe.crt')).toMatch(/No existe/);
      expect(options?.validate?.('')).toMatch(/arrastralo/);

      return BACK;
    });

    await expect(runImportCertificate()).resolves.toBe(BACK);
  });
});

describe('runCertificateMenu', () => {
  it('muestra el estado de los dos entornos', async () => {
    menuMock.mockResolvedValueOnce(BACK);

    await runCertificateMenu();

    expect(output).toContain('Sin certificado');
    expect(output.toUpperCase()).toContain('CERTIFICADO DE TESTING');
    expect(output.toUpperCase()).toContain('CERTIFICADO DE PRODUCCIÓN');
  });
});

describe('runCertificateMenu: la clave pendiente sin permiso', () => {
  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'el menú abre y dice qué archivo no se puede leer',
    async () => {
      askTextMock.mockResolvedValueOnce('arcli');
      chooseStepMock.mockResolvedValueOnce('despues');
      await runGenerateCertificate('testing');

      const pendingKey = join(state.root, 'certificados', '20123456786', 'testing.nueva.key');

      chmodSync(pendingKey, 0o000);
      output = '';
      menuMock.mockResolvedValueOnce(BACK);

      try {
        await expect(runCertificateMenu()).resolves.toBeUndefined();
      } finally {
        chmodSync(pendingKey, 0o600);
      }

      const text = stripAnsi(output);

      // La caja parte la línea: se compara sin los bordes.
      expect(text.replace(/[│\s]+/g, ' ')).toContain(
        'No se pudo leer la clave privada .../20123456786/testing.nueva.key: no tenés permiso',
      );
      expect(text).not.toContain(state.root);
    },
  );
});

describe('certificados: volver y casos raros', () => {
  it('volver al elegir el entorno, con un pedido pendiente o en el alias no arma nada', async () => {
    chooseStepMock.mockResolvedValueOnce(BACK);
    await expect(runGenerateCertificate()).resolves.toBe(BACK);

    askTextMock.mockResolvedValueOnce(BACK);
    await expect(runGenerateCertificate('testing')).resolves.toBe(BACK);
    expect(output).not.toContain('BEGIN CERTIFICATE REQUEST');

    // Con un pedido pendiente, volver en "¿Qué hacemos?" no lo toca.
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');

    const csr = readFileSync(join(state.root, 'certificados', '20123456786', 'testing.nueva.csr'), 'utf8');

    chooseStepMock.mockResolvedValueOnce(BACK);
    await expect(runGenerateCertificate('testing')).resolves.toBe(BACK);
    expect(readFileSync(join(state.root, 'certificados', '20123456786', 'testing.nueva.csr'), 'utf8')).toBe(csr);
  });

  it('"Descartarlo y armar otro" reemplaza el pedido pendiente', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');

    const before = readFileSync(join(state.root, 'certificados', '20123456786', 'testing.nueva.csr'), 'utf8');

    askTextMock.mockResolvedValueOnce('otro-alias');
    chooseStepMock.mockResolvedValueOnce('reemplazar').mockResolvedValueOnce('despues');
    await expect(runGenerateCertificate('testing')).resolves.toBe('pendiente');

    expect(readFileSync(join(state.root, 'certificados', '20123456786', 'testing.nueva.csr'), 'utf8')).not.toBe(before);
  });

  it('si al cargar el .crt se vuelve, el pedido queda pendiente', async () => {
    askTextMock.mockResolvedValueOnce('arcli').mockResolvedValueOnce(BACK);
    chooseStepMock.mockResolvedValueOnce('importar');

    await expect(runGenerateCertificate('testing')).resolves.toBe('pendiente');
    expect(state.config.cert).toEqual({});
  });

  it('una carpeta no es un .crt', async () => {
    askTextMock.mockImplementationOnce(async (_message, options) => {
      expect(options?.validate?.(state.root)).toMatch(/No existe/);

      return BACK;
    });

    await expect(runImportCertificate()).resolves.toBe(BACK);
  });

  it('reemplaza el certificado configurado si se confirma', async () => {
    askTextMock.mockResolvedValueOnce('arcli');
    chooseStepMock.mockResolvedValueOnce('despues');
    await runGenerateCertificate('testing');
    state.config = { ...state.config, cert: { testing: '/otra/carpeta/cert.crt' } };
    askTextMock.mockResolvedValueOnce(downloadCertificate());
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await expect(runImportCertificate()).resolves.toBe('importado');

    expect(state.config.cert).toEqual({ testing: join(state.root, 'certificados', '20123456786', 'testing.crt') });
    expect(output).toContain('reemplaza al anterior');
  });

  it('sin CUIT en la config (configuración incompleta), avisa y vuelve sin cargar nada', async () => {
    const path = join(state.root, 'x.crt');

    writeFileSync(path, '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');
    askTextMock.mockResolvedValueOnce(path);
    state.config = { ...state.config, cuit: undefined };

    await expect(runImportCertificate()).resolves.toBe(BACK);
    expect(state.config.cert).toEqual({});
    expect(output).toMatch(/CUIT/);
  });

  it('desde el menu se saca o carga un certificado y se vuelve al menu', async () => {
    askTextMock.mockResolvedValueOnce('arcli').mockResolvedValueOnce(BACK);
    menuMock.mockResolvedValueOnce('generar').mockResolvedValueOnce('importar').mockResolvedValueOnce(BACK);
    chooseStepMock.mockResolvedValueOnce('testing').mockResolvedValueOnce('despues');

    await runCertificateMenu();

    expect(output).toContain('BEGIN CERTIFICATE REQUEST');
    expect(menuMock).toHaveBeenCalledTimes(3);
  });

  it('vuelve al menú con la última opción marcada', async () => {
    askTextMock.mockResolvedValueOnce(BACK);
    menuMock.mockResolvedValueOnce('importar').mockResolvedValueOnce(BACK);

    await runCertificateMenu();

    expect(menuMock.mock.calls.map(([, , marked]) => marked)).toEqual([undefined, 'importar']);
  });

  it('un error se muestra y sigue en el menú', async () => {
    chooseStepMock.mockRejectedValueOnce(new Error('se rompió adentro'));
    menuMock.mockResolvedValueOnce('generar').mockResolvedValueOnce(BACK);

    await expect(runCertificateMenu()).resolves.toBeUndefined();

    expect(stripAnsi(output)).toContain('se rompió adentro');
    expect(menuMock).toHaveBeenCalledTimes(2);
  });

  it('Ctrl+C sale del menú', async () => {
    const cancelled = Object.assign(new Error('x'), { name: 'ExitPromptError' });

    chooseStepMock.mockRejectedValueOnce(cancelled);
    menuMock.mockResolvedValueOnce('generar').mockResolvedValueOnce(BACK);

    await expect(runCertificateMenu()).rejects.toBe(cancelled);
    expect(menuMock).toHaveBeenCalledTimes(1);
  });
});
