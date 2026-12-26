import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { addIssuer } from '../../../modules/config/add-issuer';
import { ConfigService } from '../../../modules/config/config.service';
import {
  CONFIG_COPY_FILE_NAME,
  type ConfigFiles,
  IssuerConfigStore,
  type IssuerSelection,
} from '../../../modules/config/issuer-config-store';
import { openConfigFiles } from '../config-files';
import { nodeLocalFiles } from '../local-files';

/** La config de varios CUIT en el disco: separarla cortando en cada paso, leerla y cambiarla. */

const ANA = '20111111112';
const ESTUDIO = '30709965812';
const TERCERO = '20333333334';
const BEFORE = {
  cert: { testing: '/ana.pem' },
  claveNueva: 1,
  copias: false,
  cuit: ANA,
  emisor: { razonSocial: 'Ana' },
  output: { brutoPorDefecto: false, emitirPorDefecto: true, jsonPorDefecto: false },
  puntoVentaPorDefecto: 3,
  tema: 'dracula',
};

let dir = '';
let files: ConfigFiles;

const rootPath = () => join(dir, 'config.json');
const issuerPath = (cuit: string) => join(dir, 'datos', cuit, 'config.json');
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
const storeFor = (selection: IssuerSelection = {}, from = files) => new IssuerConfigStore(from, selection);
const serviceFor = (requested?: string) => new ConfigService({ files: nodeLocalFiles, store: storeFor({ requested }) });
const useIssuer = (cuit: string) => files.root.update((saved) => ({ ...saved, emisorEnUso: cuit }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arcli-emisores-'));
  files = openConfigFiles(dir);
  writeFileSync(rootPath(), JSON.stringify(BEFORE));
});

afterEach(() => rmSync(dir, { force: true, recursive: true }));

function errorOf(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;

    throw error;
  }

  throw new Error('Se esperaba un error.');
}

class Cut extends Error {}

/** Los mismos archivos, pero el proceso se corta antes o después de la escritura número `at`. */
function cutFiles(at: number, when: 'antes' | 'después'): ConfigFiles {
  let step = 0;
  const cutting = <T>(write: () => T): T => {
    step += 1;
    if (step === at && when === 'antes') throw new Cut();
    const result = write();
    if (step === at) throw new Cut();

    return result;
  };

  return {
    hasIssuerList: () => files.hasIssuerList(),
    issuer: (cuit) => {
      const store = files.issuer(cuit);

      return {
        path: store.path,
        read: () => store.read(),
        update: (change, options) => cutting(() => store.update(change, options)),
      };
    },
    keepCopy: (path) => cutting(() => files.keepCopy(path)),
    root: {
      path: files.root.path,
      read: () => files.root.read(),
      // Lo de adentro son los otros pasos: el de la raíz es solo su escritura.
      update: (change, options) => {
        let next: ReturnType<typeof change>;

        files.root.update((saved) => {
          next = change(saved);

          return undefined;
        }, options);
        cutting(() => files.root.update(() => next, options));
      },
    },
  };
}

/** Copia de la raíz, copia de la del primero, config del primero, config del nuevo y raíz. */
const STEPS = 5;

describe('sumar el segundo CUIT', () => {
  it('separa la config, deja la copia de antes y no cambia la que ve quien ya usaba ARCLI', () => {
    const before = readFileSync(rootPath(), 'utf8');
    const config = serviceFor().getConfig();
    const seen = readFileSync(rootPath(), 'utf8');

    addIssuer(files, { alias: ' Estudio ', cuit: '30-70996581-2' });

    expect(json(rootPath())).toEqual({
      copias: false,
      emisorEnUso: ANA,
      emisores: [{ cuit: ANA }, { alias: 'estudio', cuit: ESTUDIO }],
      output: { brutoPorDefecto: false, jsonPorDefecto: false },
      tema: 'dracula',
    });
    expect(json(issuerPath(ANA))).toMatchObject({
      cert: BEFORE.cert,
      claveNueva: 1,
      cuit: ANA,
      emisor: BEFORE.emisor,
      output: { emitirPorDefecto: true },
      puntoVentaPorDefecto: 3,
    });
    expect(json(issuerPath(ESTUDIO))).toEqual({ cuit: ESTUDIO });
    expect(readFileSync(join(dir, CONFIG_COPY_FILE_NAME), 'utf8')).toBe(seen);
    expect(JSON.parse(before)).toMatchObject(BEFORE);
    expect(serviceFor().getConfig()).toEqual(config);
    expect(serviceFor('estudio').getConfig()).toMatchObject({
      cert: {},
      cuit: ESTUDIO,
      output: { emitirPorDefecto: false },
      tema: 'dracula',
    });
  });

  it.skipIf(process.platform === 'win32')('todos los archivos quedan solo para el dueño', () => {
    addIssuer(files, { cuit: ESTUDIO });

    for (const path of [rootPath(), issuerPath(ANA), issuerPath(ESTUDIO), join(dir, CONFIG_COPY_FILE_NAME)]) {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
  });

  const cuts = Array.from({ length: STEPS }, (_, index) => index + 1).flatMap((step) =>
    (['antes', 'después'] as const).map((when) => ({ step, when })),
  );

  it.each(cuts)('cortado $when del paso $step: queda la vieja entera o la nueva entera, y se puede seguir', (cut) => {
    const bytes = readFileSync(rootPath(), 'utf8');
    const committed = cut.step === STEPS && cut.when === 'después';

    expect(() => addIssuer(cutFiles(cut.step, cut.when), { alias: 'estudio', cuit: ESTUDIO })).toThrow(Cut);

    if (committed) {
      expect(() => addIssuer(files, { alias: 'estudio', cuit: ESTUDIO })).toThrow(/ya está configurado/);
    } else {
      expect(readFileSync(rootPath(), 'utf8')).toBe(bytes);
      expect(storeFor().read()).toEqual(BEFORE);
      // Lo que se cambia entre el corte y el próximo intento manda sobre lo que había quedado escrito.
      files.root.update((saved) => ({ ...saved, puntoVentaPorDefecto: 9 }));
      addIssuer(files, { alias: 'estudio', cuit: ESTUDIO });
    }

    expect(storeFor().read()).toEqual({ ...BEFORE, puntoVentaPorDefecto: committed ? 3 : 9 });
    expect(storeFor({ requested: 'estudio' }).read()).toMatchObject({ cuit: ESTUDIO, tema: 'dracula' });
  });

  it('los pasos son esos: cortar en uno más no corta nada', () => {
    expect(() => addIssuer(cutFiles(STEPS + 1, 'antes'), { cuit: ESTUDIO })).not.toThrow();
  });

  it('el tercero no toca la config de los otros ni vuelve a copiar', () => {
    addIssuer(files, { cuit: ESTUDIO });
    const untouched = [issuerPath(ANA), issuerPath(ESTUDIO), join(dir, CONFIG_COPY_FILE_NAME)];
    const bytes = untouched.map((path) => readFileSync(path, 'utf8'));

    addIssuer(files, { alias: 'tercero', cuit: TERCERO });

    expect(untouched.map((path) => readFileSync(path, 'utf8'))).toEqual(bytes);
    expect(json(rootPath()).emisores).toEqual([{ cuit: ANA }, { cuit: ESTUDIO }, { alias: 'tercero', cuit: TERCERO }]);
  });

  it('uno que ya tenía su config guardada la recupera, y la vieja del primero queda copiada', () => {
    for (const cuit of [ANA, ESTUDIO]) {
      mkdirSync(join(dir, 'datos', cuit), { recursive: true });
      writeFileSync(issuerPath(cuit), JSON.stringify({ cuit, puntoVentaPorDefecto: 8 }));
    }

    addIssuer(files, { cuit: ESTUDIO });

    expect(serviceFor(ESTUDIO).getConfig().puntoVentaPorDefecto).toBe(8);
    expect(serviceFor(ANA).getConfig().puntoVentaPorDefecto).toBe(3);
    expect(json(join(dir, 'datos', ANA, CONFIG_COPY_FILE_NAME)).puntoVentaPorDefecto).toBe(8);
  });

  it.each([
    ['el mismo CUIT', { cuit: ANA }, /20-11111111-2 ya está configurado/],
    ['un CUIT inválido', { cuit: '30709965813' }, /dígito verificador/],
    ['un alias que parece un CUIT', { alias: '30-1', cuit: ESTUDIO }, /se confundiría con un CUIT/],
  ])('con %s no toca nada', (_name, input, message) => {
    const bytes = readFileSync(rootPath(), 'utf8');

    expect(() => addIssuer(files, input)).toThrow(message);
    expect(readFileSync(rootPath(), 'utf8')).toBe(bytes);
    expect(existsSync(join(dir, 'datos'))).toBe(false);
  });

  it('el alias de otro no se repite, y sin ningún CUIT dice que falta', () => {
    addIssuer(files, { alias: 'estudio', cuit: ESTUDIO });
    expect(() => addIssuer(files, { alias: 'ESTUDIO', cuit: TERCERO })).toThrow(/ya lo tiene otro CUIT/);

    writeFileSync(rootPath(), '{}');
    expect(() => addIssuer(files, { cuit: ESTUDIO })).toThrow(/Falta el CUIT/);
  });
});

describe('la config con varios CUIT', () => {
  beforeEach(() => {
    addIssuer(files, { alias: 'estudio', cuit: ESTUDIO });
    // Al abrir se completan los valores por defecto que faltan.
    serviceFor();
    serviceFor('estudio');
  });

  it('cada cambio va a su archivo y no toca los otros', () => {
    const bytes = () => [rootPath(), issuerPath(ANA), issuerPath(ESTUDIO)].map((path) => readFileSync(path, 'utf8'));
    const [root, ana, estudio] = bytes();

    serviceFor('estudio').setValue('puntoVenta', '7');
    const [rootAfter, anaAfter, estudioAfter] = bytes();
    expect([rootAfter, anaAfter]).toEqual([root, ana]);
    expect(estudioAfter).not.toBe(estudio);

    serviceFor('estudio').setValue('json', 'si');
    expect(bytes().slice(1)).toEqual([ana, estudioAfter]);
    expect(serviceFor().getConfig()).toMatchObject({ output: { jsonPorDefecto: true }, puntoVentaPorDefecto: 3 });
    expect(json(rootPath())).toMatchObject({ emisorEnUso: ANA });

    serviceFor('estudio').unsetValue('tema');
    expect(json(rootPath())).not.toHaveProperty('tema');
  });

  it('una corrida usa hasta el final el CUIT con el que empezó, aunque otra cambie el que está en uso', () => {
    const run: IssuerSelection = {};
    expect(storeFor(run).read().cuit).toBe(ANA);

    useIssuer(ESTUDIO);
    expect(storeFor().read().cuit).toBe(ESTUDIO);

    expect(storeFor(run).read().cuit).toBe(ANA);
    storeFor(run).update((saved) => ({ ...saved, puntoVentaPorDefecto: 12 }));
    expect(json(issuerPath(ANA)).puntoVentaPorDefecto).toBe(12);
    expect(json(issuerPath(ESTUDIO))).not.toHaveProperty('puntoVentaPorDefecto');
  });

  it('el CUIT de cada config no se cambia ni se borra', () => {
    const bytes = readFileSync(issuerPath(ANA), 'utf8');

    expect(() => serviceFor().setValue('cuit', TERCERO)).toThrow(/no se cambia ni se borra/);
    expect(() => serviceFor().unsetValue('cuit')).toThrow(/no se cambia ni se borra/);
    serviceFor().setValue('cuit', ANA);
    expect(readFileSync(issuerPath(ANA), 'utf8')).toBe(bytes);
  });

  it('sin el archivo de un CUIT, o con el de otro, falla y no lo completa', () => {
    writeFileSync(issuerPath(ANA), JSON.stringify({ cuit: ESTUDIO }));
    expect(() => serviceFor()).toThrow(/es de otro/);

    rmSync(issuerPath(ANA));
    expect(() => serviceFor()).toThrow(/Falta la configuración del CUIT 20-11111111-2/);
    expect(existsSync(issuerPath(ANA))).toBe(false);
    expect(serviceFor('estudio').getConfig().cuit).toBe(ESTUDIO);
  });

  it('una lista rota no se toma como un solo CUIT', () => {
    const saved = json(rootPath());

    for (const emisores of [[], 'roto', [{ cuit: '../x' }], [{ cuit: ESTUDIO }]]) {
      writeFileSync(rootPath(), JSON.stringify({ ...saved, emisores }));
      expect(() => serviceFor()).toThrow(/La lista de CUIT/);
    }
  });

  it('con un archivo ilegible, el error nombra ese archivo', () => {
    writeFileSync(issuerPath(ANA), '{ roto');
    expect(() => serviceFor()).toThrow(expect.objectContaining({ details: { path: issuerPath(ANA) } }));

    writeFileSync(rootPath(), '{ roto');
    expect(() => serviceFor()).toThrow(expect.objectContaining({ details: { path: rootPath() } }));
  });

  it.each([
    ['ilegible', () => writeFileSync(issuerPath(ESTUDIO), '{ roto')],
    ['que falta', () => rmSync(issuerPath(ESTUDIO))],
    ['de otro CUIT', () => writeFileSync(issuerPath(ESTUDIO), JSON.stringify({ cuit: ANA }))],
  ])('con el archivo de un CUIT %s, lo que sugiere el error funciona', (_name, spoil) => {
    spoil();

    const { suggestion = '' } = errorOf(() => serviceFor('estudio'));
    const content = `{ "cuit": "${ESTUDIO}" }`;

    expect(suggestion).toContain(content);
    expect(suggestion).toContain(`arcli config establecer <clave> <valor> --emisor ${ESTUDIO}`);
    expect(suggestion).not.toMatch(/renombr/);

    writeFileSync(issuerPath(ESTUDIO), content);
    serviceFor(ESTUDIO).setValue('puntoVenta', '7');
    expect(serviceFor(ESTUDIO).getConfig()).toMatchObject({ cuit: ESTUDIO, puntoVentaPorDefecto: 7 });
    expect(serviceFor().getConfig().puntoVentaPorDefecto).toBe(3);
  });

  it('con la lista de CUIT ilegible, sugiere cómo rehacerla y no renombrar el archivo', () => {
    writeFileSync(rootPath(), readFileSync(rootPath(), 'utf8').slice(0, -2));

    const { suggestion = '' } = errorOf(() => serviceFor());

    expect(suggestion).toContain('{ "emisorEnUso": "<CUIT>", "emisores": [{ "cuit": "<CUIT>" }] }');
    expect(suggestion).toMatch(/No lo renombres/);

    writeFileSync(
      rootPath(),
      `{ "emisorEnUso": "${ESTUDIO}", "emisores": [{ "cuit": "${ANA}" }, { "cuit": "${ESTUDIO}" }] }`,
    );
    expect(serviceFor().getConfig().cuit).toBe(ESTUDIO);
    expect(serviceFor(ANA).getConfig().puntoVentaPorDefecto).toBe(3);
  });

  it('lo que una versión anterior escribe en el config.json de la raíz no llega a ningún CUIT', () => {
    writeFileSync(
      rootPath(),
      JSON.stringify({ ...json(rootPath()), cert: { testing: '/vieja.pem' }, cuit: TERCERO, puntoVentaPorDefecto: 99 }),
    );

    expect(serviceFor().getConfig()).toMatchObject({ cert: BEFORE.cert, cuit: ANA, puntoVentaPorDefecto: 3 });
  });

  it('la contraseña del email es de cada CUIT; los tickets y los certificados siguen en la carpeta de datos', () => {
    const service = serviceFor('estudio');

    expect(service.getEmailPasswordPath()).toBe(join(dir, 'datos', ESTUDIO, 'email.clave'));
    expect(service.getDefaultTicketPath()).toBe(join(dir, 'tickets'));
    expect(service.getCertificatesPath()).toBe(join(dir, 'certificados'));
  });
});

describe('con un solo CUIT', () => {
  it('una corrida que ya empezó sigue con el suyo si otra suma el segundo y lo pone en uso', () => {
    const run: IssuerSelection = {};
    const service = new ConfigService({ files: nodeLocalFiles, store: storeFor(run) });

    addIssuer(files, { cuit: ESTUDIO });
    useIssuer(ESTUDIO);
    service.setValue('puntoVenta', '5');

    expect(service.getConfig().cuit).toBe(ANA);
    expect(json(issuerPath(ANA)).puntoVentaPorDefecto).toBe(5);
    expect(json(rootPath())).not.toHaveProperty('puntoVentaPorDefecto');
  });

  it('elegir el propio vale y se puede cambiar el CUIT; otro es un error que dice cuál hay', () => {
    const service = serviceFor('20-11111111-2');

    service.setValue('cuit', TERCERO);
    expect(service.getConfig().cuit).toBe(TERCERO);
    expect(() => serviceFor(ESTUDIO)).toThrow(
      expect.objectContaining({
        code: 'INPUT_VALIDATION_ERROR',
        suggestion: expect.stringContaining('El configurado es 20-33333333-4'),
      }),
    );
    expect(existsSync(join(dir, 'datos'))).toBe(false);
  });
});
