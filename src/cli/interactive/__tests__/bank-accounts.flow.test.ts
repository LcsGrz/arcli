import { mkdtempSync, readFileSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ConfigService } from '../../../modules/config/config.service';
import { BACK } from '../../../modules/interactive/wizard';
import { colorize, noticePanel, stripAnsi } from '../../../ui';
import { clientsFileOf, seedClientList } from '../../__tests__/clients-seed.fixture';
import { openConfigService } from '../../config-service';
import { dataDirectory } from '../../data-directory';
import { runConfigMenu } from '../config.flow';
import { filterRows } from '../filter-list';
import { askTextStep, type Choice, chooseFromFilterList, chooseOne, chooseStep, confirm } from '../prompts';

import { failOnUnusedAnswers } from './script';

vi.mock('../prompts', () => ({
  askTextStep: vi.fn(),
  chooseFromFilterList: vi.fn(),
  chooseOne: vi.fn(),
  chooseOrTypeStep: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
  fitPageSize: () => 12,
}));

/**
 * "Cuentas bancarias" de Configuración (y "Cuenta bancaria" de "Modificar configuración", que abre la misma pantalla),
 * como los clientes: un menú con "Elegir una cuenta" y "Agregar una cuenta", la lista de las guardadas y la ficha de
 * la elegida, con sus acciones (elegir la predeterminada, cambiar el alias y eliminar), como `config agregar|
 * establecer|eliminar cuenta`.
 */

const CBU = '0110599520000012345678';
const OTHER_CBU = '0170099220000067797370';
const THIRD_CBU = '2850590940090418135201';
const ALIAS = 'mi.alias.cbu';

let directory = '';
let output = '';

function withConfig<T>(run: (service: ConfigService) => T): T {
  const service = openConfigService();

  return run(service);
}

const file = () => JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as Record<string, unknown>;
const saved = () => {
  const { aliasCbu, cbu, cuentas } = file();

  return { aliasCbu, cbu, cuentas };
};
const shown = () => stripAnsi(output);

type Choices = ReadonlyArray<Choice<unknown> | { readonly type?: string }>;

const names = (choices: Choices) =>
  choices.flatMap((choice) => ('name' in choice ? [stripAnsi(String(choice.name))] : []));

/** El valor de la opción cuyo nombre empieza con `name`. */
function pick(choices: Choices, name: string): never {
  const found = choices.find((choice) => 'name' in choice && stripAnsi(String(choice.name)).startsWith(name));

  if (!found || !('value' in found)) {
    throw new Error(`No está la opción ${name}: ${names(choices).join(' | ')}`);
  }

  return found.value as never;
}

/** Lo que se ve en la lista de cuentas, cada vez que se muestra. */
let lists: string[][] = [];
/** Lo que se ve en el menú de cuentas, cada vez que se muestra. */
let menus: string[][] = [];

/**
 * Entra a Configuración > Cuentas bancarias y sigue `picks`: "Agregar una cuenta" en el menú, o el principio del nombre
 * de una cuenta (el menú abre la lista y la lista la elige), o "Elegir una cuenta" para abrir la lista sin elegir. Sin más, vuelve. Las acciones de la ficha las responde
 * `chooseStep` (por defecto, Volver) y una lista sin cuentas pregunta si se agrega una: eso lo responde `confirm`.
 */
function openAccounts(...picks: string[]): void {
  failOnUnusedAnswers(() => picks);
  vi.mocked(chooseOne).mockImplementation(async (message, choices, _default, options) => {
    if (message === 'Configuración') {
      return (
        vi.mocked(chooseOne).mock.calls.filter(([text]) => text === 'Configuración').length === 1 ? 'cuentas' : BACK
      ) as never;
    }

    menus.push(names(choices as Choices));

    if (picks[0] === undefined) {
      return options?.back?.value as never;
    }

    if (picks[0] === 'Agregar una cuenta' || picks[0] === 'Elegir una cuenta') {
      return pick(choices as Choices, picks.shift() as string);
    }

    return pick(choices as Choices, 'Elegir una cuenta');
  });
  vi.mocked(chooseFromFilterList).mockImplementation(async (_message, rows) => {
    lists.push(rows.map((row) => stripAnsi(row.label)));

    const next = picks[0] === 'Agregar una cuenta' || picks[0] === 'Elegir una cuenta' ? undefined : picks.shift();
    const row = rows.find((candidate) => stripAnsi(candidate.label).startsWith(next ?? '\0'));

    return row ? row.value : (BACK as never);
  });
}

function answerTexts(...answers: Array<string | typeof BACK>): void {
  for (const answer of answers) {
    vi.mocked(askTextStep).mockResolvedValueOnce(answer);
  }
}

function question(index: number) {
  const [message, options] = vi.mocked(askTextStep).mock.calls[index] ?? [];

  return { message, ...options };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-bank-accounts-flow-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.mocked(askTextStep).mockReset();
  vi.mocked(chooseOne).mockReset();
  vi.mocked(chooseStep).mockReset();
  vi.mocked(chooseStep).mockResolvedValue(BACK);
  vi.mocked(chooseFromFilterList).mockReset();
  vi.mocked(confirm).mockReset();
  lists = [];
  menus = [];
  output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
  withConfig((service) => service.repairValue('cuenta', CBU, ALIAS));
});

afterEach(() => {
  vi.mocked(process.stdout.write).mockRestore();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe('Configuración > Cuentas bancarias', () => {
  it('el menú separa "Elegir una cuenta" de "Agregar una cuenta", como el de clientes', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts();

    await runConfigMenu();

    const configMenu = vi.mocked(chooseOne).mock.calls[0]?.[1] as Choices;

    expect(pick(configMenu, 'Cuentas bancarias')).toBe('cuentas');
    expect(vi.mocked(chooseOne).mock.calls[1]?.[0]).toBe('¿Qué querés hacer con tus cuentas?');
    expect(menus).toEqual([['Elegir una cuenta', 'Agregar una cuenta']]);
    expect(lists).toEqual([]);
  });

  it('"Elegir una cuenta" lista las guardadas con la predeterminada marcada, sin "Agregar"', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts('cuenta-5678');

    await runConfigMenu();

    expect(vi.mocked(chooseFromFilterList).mock.calls[0]?.[0]).toBe('¿Qué cuenta?');
    expect(lists[0]).toEqual([`cuenta-5678: ${CBU} (${ALIAS}) • predeterminada`, `nacion: ${OTHER_CBU}`]);
  });

  it('la lista se busca por nombre, CBU y alias', async () => {
    openAccounts('cuenta-5678');

    await runConfigMenu();

    const [row] = vi.mocked(chooseFromFilterList).mock.calls[0]?.[1] ?? [];

    expect(row?.keywords).toBe(`cuenta-5678 ${CBU} ${ALIAS}`);
  });

  it('la lista filtra de verdad: "nacion" deja nacion y nacion2, y "nacion2" solo la segunda, primera', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    withConfig((service) => service.addAccount(THIRD_CBU, undefined, { nombre: 'nacion2' }));
    openAccounts('cuenta-5678');

    await runConfigMenu();

    const rows = vi.mocked(chooseFromFilterList).mock.calls[0]?.[1] ?? [];
    const found = (term: string) => filterRows(rows, term).map((row) => (row.value as { nombre: string }).nombre);

    expect(found('nacion')).toEqual(['nacion', 'nacion2']);
    expect(found('nacion2')).toEqual(['nacion2']);
    expect(found(THIRD_CBU.slice(0, 8))).toEqual(['nacion2']);
    expect(found('mi.alias')).toEqual(['cuenta-5678']);
  });

  it('la ficha de una cuenta sin alias lo dice atenuado', async () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts('nacion');

    await runConfigMenu();

    expect(output).toContain(colorize('sin alias', 'muted'));
  });

  it('elegir una cuenta muestra su ficha con el CBU, el alias y si es la predeterminada', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts('nacion', 'cuenta-5678');

    await runConfigMenu();

    const text = shown();

    expect(text).toContain('NACION');
    expect(text).toContain(OTHER_CBU);
    expect(text).toContain('CUENTA-5678');
    expect(text).toMatch(/Alias\s+mi\.alias\.cbu/);
    expect(text).toMatch(/Predeterminada\s+Sí/);
    expect(text).toMatch(/Predeterminada\s+No/);
    expect(text).not.toContain('GUARDADO');
  });

  it('agregar pide el CBU, el alias y el nombre (propone el automático), y no borra la anterior', async () => {
    openAccounts('Agregar una cuenta');
    answerTexts(OTHER_CBU, '', 'nacion');

    await runConfigMenu();

    expect(question(0).message).toContain('CBU');
    expect(question(1)).toMatchObject({ hint: '(Enter para omitirlo)', message: 'Alias del CBU' });
    expect(question(2)).toMatchObject({ defaultValue: 'cuenta-7370', message: expect.stringContaining('Nombre') });
    expect(saved()).toEqual({
      aliasCbu: ALIAS,
      cbu: CBU,
      cuentas: [
        { alias: ALIAS, cbu: CBU, nombre: 'cuenta-5678' },
        { cbu: OTHER_CBU, nombre: 'nacion' },
      ],
    });
    expect(shown()).toContain('Cuenta guardada. La predeterminada es cuenta-5678.');
    expect(shown()).not.toContain('arcli config');
    // Al volver de agregar, el menú sigue (no se salió) y la lista ya la trae.
    expect(menus).toHaveLength(2);
  });

  it('después de agregar, "Elegir una cuenta" ya trae la cuenta nueva', async () => {
    openAccounts('Agregar una cuenta', 'Elegir una cuenta');
    answerTexts(OTHER_CBU, '', 'nacion');

    await runConfigMenu();

    expect(lists[0]).toContain(`nacion: ${OTHER_CBU}`);
  });

  it('al agregar, Enter en el nombre deja el automático', async () => {
    openAccounts('Agregar una cuenta');
    answerTexts(OTHER_CBU, 'otro.alias', '');

    await runConfigMenu();

    expect(saved().cuentas).toEqual([
      { alias: ALIAS, cbu: CBU, nombre: 'cuenta-5678' },
      { alias: 'otro.alias', cbu: OTHER_CBU, nombre: 'cuenta-7370' },
    ]);
  });

  it('al agregar valida el CBU, el alias y el nombre como `config agregar cuenta`', async () => {
    openAccounts('Agregar una cuenta');
    answerTexts(OTHER_CBU, '', BACK, BACK, BACK);

    await runConfigMenu();

    const cbu = question(0).validate;
    const alias = question(1).validate;
    const name = question(2).validate;

    expect(cbu?.('123')).toContain('22 dígitos');
    expect(cbu?.(CBU)).toBe('Ese CBU ya está guardado, en la cuenta cuenta-5678.');
    expect(cbu?.(OTHER_CBU)).toBe(true);
    expect(alias?.('abc')).toContain('entre 6 y 20');
    expect(alias?.('')).toBe(true);
    expect(name?.('1234')).toBe('El nombre de la cuenta no puede ser solo números: se confundiría con un CBU.');
    expect(name?.('Cuenta-5678')).toBe('Ya hay una cuenta con el nombre cuenta-5678.');
    expect(name?.('Nación')).toBe(true);
    expect(name?.('-')).toBe('El nombre de la cuenta no puede ser solo números o signos: se confundiría con un CBU.');
    expect(saved().cuentas).toBeUndefined();
  });

  it('Esc en el CBU no guarda nada', async () => {
    openAccounts('Agregar una cuenta');
    answerTexts(BACK);

    await runConfigMenu();

    expect(saved()).toEqual({ aliasCbu: ALIAS, cbu: CBU, cuentas: undefined });
  });

  it('"Usar como predeterminada" la elige, con su alias', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, 'otro.alias', { nombre: 'nacion' }));
    openAccounts('nacion');
    vi.mocked(chooseStep).mockImplementationOnce(async (_message, choices) =>
      pick(choices as Choices, 'Usar como predeterminada'),
    );

    await runConfigMenu();

    expect(saved()).toMatchObject({ aliasCbu: 'otro.alias', cbu: OTHER_CBU });
    expect(shown()).toContain('Listo. La predeterminada es nacion.');
    expect(shown()).not.toContain('sigue guardada');
    expect(lists[1]?.[1]).toBe(`nacion: ${OTHER_CBU} (otro.alias) • predeterminada`);
    // La ficha se vuelve a mostrar con lo nuevo.
    expect(shown().match(/Predeterminada\s+Sí/g)).toHaveLength(1);
  });

  it('"Cambiar el alias" propone el actual, lo cambia sin cambiar la predeterminada, y "-" lo borra', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, 'otro.alias', { nombre: 'nacion' }));
    openAccounts('nacion');
    vi.mocked(chooseStep).mockResolvedValueOnce('alias').mockResolvedValueOnce('alias');
    answerTexts('nuevo.alias', '-');

    await runConfigMenu();

    expect(question(0)).toMatchObject({ defaultValue: 'otro.alias', message: 'Alias del CBU ("-" para borrarlo)' });
    expect(question(0).validate?.('-')).toBe(true);
    expect(question(0).validate?.('abc')).toContain('entre 6 y 20');
    expect(question(1).defaultValue).toBe('nuevo.alias');
    expect(saved()).toMatchObject({ aliasCbu: ALIAS, cbu: CBU });
    expect(saved().cuentas).toEqual([
      { alias: ALIAS, cbu: CBU, nombre: 'cuenta-5678' },
      { cbu: OTHER_CBU, nombre: 'nacion' },
    ]);
    expect(shown()).toContain('Alias guardado. La predeterminada es cuenta-5678.');
    expect(shown()).toContain('Alias borrado.');
  });

  it('el alias de la predeterminada también cambia `aliasCbu`', async () => {
    openAccounts('cuenta-5678');
    vi.mocked(chooseStep).mockResolvedValueOnce('alias');
    answerTexts('nuevo.alias');

    await runConfigMenu();

    expect(saved()).toMatchObject({ aliasCbu: 'nuevo.alias', cbu: CBU });
  });

  it('agregar con otras guardadas pregunta si pasa a ser la predeterminada', async () => {
    openAccounts('Agregar una cuenta');
    answerTexts(OTHER_CBU, '', '');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runConfigMenu();

    expect(vi.mocked(confirm).mock.calls[0]?.[0]).toBe('¿La usamos como predeterminada?');
    expect(saved()).toMatchObject({ aliasCbu: undefined, cbu: OTHER_CBU });
    expect(shown()).toContain('Cuenta guardada. La predeterminada es cuenta-7370.');
  });

  it('la predeterminada no ofrece "Usar como predeterminada"', async () => {
    openAccounts('cuenta-5678');

    await runConfigMenu();

    expect(names(vi.mocked(chooseStep).mock.calls[0]?.[1] as Choices)).toEqual(['Cambiar el alias', 'Eliminar']);
  });

  it('eliminar la predeterminada con otra guardada deja esa como predeterminada (P5)', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts('cuenta-5678');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runConfigMenu();

    expect(saved()).toEqual({ aliasCbu: undefined, cbu: OTHER_CBU, cuentas: [{ cbu: OTHER_CBU, nombre: 'nacion' }] });
    expect(shown()).toContain('Cuenta eliminada. La predeterminada es nacion.');
  });

  it('eliminar la cuenta habitual de un cliente lo dice antes de confirmar, con dónde cambiársela', async () => {
    const cuit = '20111111112';

    withConfig((service) => {
      service.repairValue('cuit', cuit);
      service.addAccount(OTHER_CBU, undefined, { nombre: 'galicia' });
    });
    await seedClientList(dataDirectory(), cuit, [companyClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } })]);
    openAccounts('galicia');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockImplementationOnce(async () => {
      // Antes de "¿La eliminamos?": el panel ya lo dijo.
      expect(shown().replace(/[│┃╏]/g, ' ').replace(/\s+/g, ' ')).toContain(
        'Es la cuenta habitual de Distribuidora Ñandú SRL: sus FCE van a dar error hasta que le elijas otra o se la saques en Clientes > Editar.',
      );

      return false;
    });

    await runConfigMenu();

    expect(vi.mocked(confirm)).toHaveBeenCalledTimes(1);
    expect(shown()).not.toContain('arcli clientes editar');
  });

  /** El panel antes de "¿La eliminamos?", sin bordes ni cortes de línea; "No" la deja. */
  async function noticeBeforeConfirm(account: string): Promise<string> {
    let seen = '';

    openAccounts(account);
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockImplementationOnce(async () => {
      seen = shown().replace(/[│┃╏]/g, ' ').replace(/\s+/g, ' ');

      return false;
    });

    await runConfigMenu();

    return seen;
  }

  it.each([
    ['nacion', true],
    ['cuenta-5678', false],
  ])('con `pdfCuenta nacion`, eliminar %s dice antes de confirmar que sale en los PDF: %s', async (account, warns) => {
    withConfig((service) => {
      service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' });
      service.setValue('pdfCuenta', 'nacion');
    });

    expect((await noticeBeforeConfirm(account)).includes('Es la que sale en tus PDF para que te paguen')).toBe(warns);
  });

  it('la última cuenta, habitual de un cliente: no manda a elegir otra, solo a sacársela', async () => {
    const cuit = '20111111112';

    withConfig((service) => service.repairValue('cuit', cuit));
    await seedClientList(dataDirectory(), cuit, [
      companyClient({ valoresPorDefecto: { abc: { cuenta: 'cuenta-5678' } } }),
    ]);

    expect(await noticeBeforeConfirm('cuenta-5678')).toContain(
      'Es la cuenta habitual de Distribuidora Ñandú SRL: sus FCE van a dar error hasta que se la saques en Clientes > Editar.',
    );
  });

  it('la agenda que no se puede leer: avisa que no se pudo revisar, con volver a una copia en el asistente', async () => {
    const cuit = '20111111112';

    withConfig((service) => service.repairValue('cuit', cuit));
    await seedClientList(dataDirectory(), cuit, [companyClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } })]);
    truncateSync(clientsFileOf(dataDirectory(), cuit), 100);

    const seen = await noticeBeforeConfirm('cuenta-5678');

    expect(seen).toContain('No se pudo revisar si es la cuenta habitual de algún cliente.');
    expect(seen).toContain('Para volver a una copia: Configuración > Datos locales > Restaurar una copia.');
    expect(seen).not.toContain('arcli datos restaurar');
    expect(vi.mocked(confirm)).toHaveBeenCalledTimes(1);
  });

  it('una cuenta que no es la habitual de nadie: no dice nada de clientes', async () => {
    openAccounts('cuenta-5678');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await runConfigMenu();

    expect(shown()).not.toContain('cuenta habitual');
  });

  it('eliminar pide confirmación con un panel de atención: "No" la deja', async () => {
    openAccounts('cuenta-5678');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await runConfigMenu();

    expect(shown()).toContain('ELIMINAR CUENTA');
    expect(vi.mocked(confirm).mock.calls[0]?.slice(0, 3)).toEqual(['¿La eliminamos?', 'Sí, eliminar', 'No, dejarla']);
    expect(saved()).toMatchObject({ aliasCbu: ALIAS, cbu: CBU });
    expect(shown()).toContain('No se eliminó nada: la cuenta sigue guardada.');
  });

  it('eliminar una cuenta vuelve a la lista, ya sin ella', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    openAccounts('nacion');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runConfigMenu();

    expect(shown()).toContain('Cuenta eliminada. La predeterminada es cuenta-5678.');
    // Sin pasar otra vez por la ficha de la eliminada.
    expect(vi.mocked(chooseStep)).toHaveBeenCalledTimes(1);
    expect(lists[1]).toEqual([`cuenta-5678: ${CBU} (${ALIAS}) • predeterminada`]);
  });

  it('eliminar la última cuenta vuelve al menú, sin lista vacía', async () => {
    openAccounts('cuenta-5678');
    vi.mocked(chooseStep).mockResolvedValueOnce('eliminar');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runConfigMenu();

    expect(shown()).toContain('Cuenta eliminada. No quedan cuentas guardadas.');
    expect(lists).toHaveLength(1);
    expect(menus).toHaveLength(2);
  });

  it('sin cuentas lo dice y ofrece agregar una; "No" vuelve sin preguntar nada', async () => {
    withConfig((service) => service.repairUnset('cuenta'));
    openAccounts('Elegir una cuenta');
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await runConfigMenu();

    expect(shown()).toContain('Todavía no guardaste cuentas bancarias.');
    expect(askTextStep).not.toHaveBeenCalled();
    expect(lists).toEqual([]);
  });

  // El aviso gris de toda lista vacía (design system, "Un tipo, un componente").
  it('sin cuentas, el aviso sale en gris', async () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    withConfig((service) => service.repairUnset('cuenta'));
    openAccounts('Elegir una cuenta');
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await runConfigMenu();

    expect(output).toContain(
      noticePanel('Todavía no guardaste cuentas bancarias. Van en las facturas de crédito electrónica (FCE).', 'muted'),
    );
  });

  it('sin cuentas, la primera que se agrega es la predeterminada', async () => {
    withConfig((service) => service.repairUnset('cuenta'));
    openAccounts('Elegir una cuenta');
    vi.mocked(confirm).mockResolvedValueOnce(true);
    answerTexts(OTHER_CBU, '', '');

    await runConfigMenu();

    expect(saved()).toEqual({ aliasCbu: undefined, cbu: OTHER_CBU, cuentas: undefined });
    expect(shown()).toContain('Cuenta guardada. La predeterminada es cuenta-7370.');
  });
});

describe('Modificar configuración > Cuenta bancaria', () => {
  it('abre la misma pantalla de cuentas', async () => {
    vi.mocked(chooseOne).mockImplementation(async (message, choices, _default, options) => {
      if (message === 'Configuración') {
        return (
          vi.mocked(chooseOne).mock.calls.filter(([text]) => text === 'Configuración').length === 1 ? 'cambiar' : BACK
        ) as never;
      }

      menus.push(names(choices as Choices));

      return options?.back?.value as never;
    });
    vi.mocked(chooseStep)
      .mockImplementationOnce(
        async (_message, choices) =>
          (choices as ReadonlyArray<{ value?: { key?: string } }>).find((choice) => choice.value?.key === 'cuenta')
            ?.value as never,
      )
      .mockResolvedValueOnce(BACK);

    await runConfigMenu();

    expect(menus).toEqual([['Elegir una cuenta', 'Agregar una cuenta']]);
    expect(askTextStep).not.toHaveBeenCalled();
  });

  /** Lo que dice la fila "Cuenta bancaria" de la lista de datos. */
  async function accountRow(): Promise<string | undefined> {
    vi.mocked(chooseOne).mockResolvedValueOnce('cambiar').mockResolvedValueOnce(BACK);
    vi.mocked(chooseStep).mockResolvedValueOnce(BACK);

    await runConfigMenu();

    const fields = vi.mocked(chooseStep).mock.calls[0]?.[1] as unknown as ReadonlyArray<{
      description?: string;
      name?: string;
    }>;

    return fields.find((field) => field.name === 'Cuenta bancaria (CBU y alias)')?.description;
  }

  it('y la fila dice la predeterminada como `arcli config`', async () => {
    expect(await accountRow()).toBe(`${CBU} (${ALIAS})`);
  });

  it('con otras guardadas dice cuántas más; sin predeterminada no dice "sin configurar"', async () => {
    withConfig((service) => service.addAccount(OTHER_CBU, undefined, { nombre: 'nacion' }));
    withConfig((service) => service.addAccount(THIRD_CBU, undefined, { nombre: 'tercera' }));

    expect(await accountRow()).toBe(`${CBU} (${ALIAS}) y 2 cuentas más`);

    withConfig((service) => service.repairUnset('cuenta', CBU));
    vi.mocked(chooseStep).mockReset();

    expect(await accountRow()).toBe('2 cuentas guardadas, sin predeterminada');
  });
});
