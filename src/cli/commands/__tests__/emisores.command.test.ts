import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { askTextStep, chooseOne } from '../../interactive/prompts';

import { invoice, location, queue, rows, run, seen, sent, usePendingCommands, writeConfig } from './pendientes.fixture';

/** `arcli emisores` por el programa entero. Lo que se borra y los cortes, en issuer-folders.test.ts. */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  confirm: vi.fn(),
}));

const ANA = '20111111112';
const ESTUDIO = '30709965812';
const TERCERO = '20333333334';

usePendingCommands();

const inFolder = (...path: string[]) => join(location().dataDirectory, ...path);
const root = () => JSON.parse(readFileSync(inFolder('config.json'), 'utf8')) as Record<string, unknown>;
const jsonOf = async (...args: string[]) => {
  const result = await run('emisores', ...args, '--json');

  expect(result.stderr).toBe('');

  return JSON.parse(result.stdout) as Record<string, unknown>;
};
const failsWith = async (error: RegExp, ...args: string[]) => {
  const before = readFileSync(inFolder('config.json'), 'utf8');
  const { code, stderr, stdout } = await run('emisores', ...args, '--json');

  expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
  expect(JSON.parse(stderr)).toMatchObject({
    codigo: 'INPUT_VALIDATION_ERROR',
    error: expect.stringMatching(error) as string,
  });
  expect(readFileSync(inFolder('config.json'), 'utf8'), 'no se tocó nada').toBe(before);

  return JSON.parse(stderr) as { sugerencia: string };
};
const inTerminal = () => {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
};

describe('con un solo CUIT', () => {
  it('lo lista sin tocar ningún archivo, y no se puede eliminar', async () => {
    // El turno se crea siempre al abrir la config; guarda solo de quién es la vez.
    const files = () => readdirSync(location().dataDirectory).filter((name) => !name.startsWith('.turno-'));
    const before = files();

    expect(await jsonOf()).toEqual({
      conDatosGuardados: [],
      emisores: [{ alias: null, cuit: ANA, enUso: true, razonSocial: null }],
    });
    expect(files()).toEqual(before);
    await failsWith(/es el único CUIT/, 'eliminar', ANA, '--con-datos');
  });

  it('`ver` da los comandos sin --emisor', async () => {
    writeConfig({ puntoVentaPorDefecto: undefined });

    expect(await jsonOf('ver')).toMatchObject({
      faltaCargar: expect.arrayContaining([
        { comando: 'arcli config establecer puntoVenta <número>', dato: 'punto-de-venta' },
      ]) as unknown[],
    });
  });

  it('sin ninguno, dice cómo cargarlo', async () => {
    writeFileSync(inFolder('config.json'), '{}');

    expect(await jsonOf()).toEqual({ conDatosGuardados: [], emisores: [] });
    expect(seen(await run('emisores'))).toContain('arcli config establecer cuit');
  });
});

describe('agregar, usar y ver', () => {
  it('agrega con lo que falta para facturar, y el que está en uso no cambia', async () => {
    expect(await jsonOf('agregar', '30-70996581-2', '--alias', 'estudio')).toMatchObject({
      alias: 'estudio',
      cuit: ESTUDIO,
      datosRecuperados: false,
      enUso: false,
      faltaCargar: [
        { comando: `arcli certificado --emisor ${ESTUDIO} generar --produccion`, dato: 'certificado' },
        { comando: `arcli config --emisor ${ESTUDIO} establecer puntoVenta <número>`, dato: 'punto-de-venta' },
        { dato: 'datos-del-pdf' },
        { dato: 'entorno' },
      ],
    });
    expect(root()).toMatchObject({ emisorEnUso: ANA });
    await failsWith(/ya/i, 'agregar', ESTUDIO);
  });

  it('`usar` cambia el que está en uso, por alias o CUIT, y repetido lo dice', async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

    expect(await jsonOf('usar', 'estudio')).toEqual({ alias: 'estudio', cuit: ESTUDIO, enUso: true });
    expect(root()).toMatchObject({ emisorEnUso: ESTUDIO });
    expect(seen(await run('emisores', 'usar', ESTUDIO))).toContain('ya es el que está en uso');
    expect(await jsonOf('usar', '20-11111111-2')).toMatchObject({ alias: null, cuit: ANA });
    await failsWith(/No tenés configurado/, 'usar', 'otro');
  });

  it('con ARCLI_EMISOR de otro, o de uno que no existe, anda y lo avisa', async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

    for (const value of ['estudio', 'no-existe']) {
      vi.stubEnv('ARCLI_EMISOR', value);
      expect(await jsonOf()).toMatchObject({ avisos: [expect.stringContaining(`"${value}"`)] });
      expect(await jsonOf('usar', ANA)).toHaveProperty('avisos');
      expect(await jsonOf('ver', 'estudio')).toMatchObject({ cuit: ESTUDIO });
    }

    vi.stubEnv('ARCLI_EMISOR', ANA);
    expect(await jsonOf()).not.toHaveProperty('avisos');
  });

  it('la lista sale igual si la config de uno está rota', async () => {
    await run('emisores', 'agregar', ESTUDIO);
    writeFileSync(inFolder('datos', ESTUDIO, 'config.json'), '{ roto');

    expect(await jsonOf()).toMatchObject({ emisores: [{ cuit: ANA }, { cuit: ESTUDIO, razonSocial: null }] });
  });
});

describe('alias', () => {
  it('pone, cambia y saca el de cualquiera, también el primero, y `usar` y `ver` lo muestran', async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

    expect(await jsonOf('alias', ANA, 'Personal')).toEqual({ alias: 'personal', cuit: ANA, enUso: true });
    expect(seen(await run('emisores', 'ver', 'personal'))).toContain('PERSONAL (20-11111111-2)');
    expect(seen(await run('emisores', 'usar', 'personal'))).toContain('personal (20-11111111-2)');

    expect(await jsonOf('alias', 'personal', 'ana')).toMatchObject({
      alias: 'ana',
      avisos: [expect.stringContaining('"personal"')],
    });
    await failsWith(/No tenés configurado/, 'usar', 'personal');

    expect(await jsonOf('alias', 'ana', '--sin-alias')).toMatchObject({ alias: null, cuit: ANA });
    expect(root()).toMatchObject({ emisores: [{ cuit: ANA }, { alias: 'estudio', cuit: ESTUDIO }] });
    expect(seen(await run('emisores', 'alias', ANA, '--sin-alias'))).toContain('no tiene alias');
  });

  it('uno repetido, uno que no sirve o un CUIT que no está son errores; el mismo de antes, no', async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

    await failsWith(/ya lo tiene otro CUIT/, 'alias', ANA, 'estudio');
    await failsWith(/El alias/, 'alias', ANA, '123');
    await failsWith(/No tenés configurado/, 'alias', 'otro', 'nuevo');
    expect(await jsonOf('alias', 'estudio', 'estudio')).toEqual({ alias: 'estudio', cuit: ESTUDIO, enUso: false });
  });

  it('sin el alias nuevo no lo saca: es un error que dice cómo', async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

    expect((await failsWith(/Falta el alias/, 'alias', 'estudio')).sugerencia).toContain('--sin-alias');
    await failsWith(/juntos no/, 'alias', 'estudio', 'otro', '--sin-alias');
    await failsWith(/El alias/, 'alias', 'estudio', '');
  });

  it('`ver` dice la razón social una sola vez, con alias o sin él', async () => {
    writeConfig({ emisor: { razonSocial: 'ANA PEREZ' } });
    await run('emisores', 'agregar', ESTUDIO);

    const count = async () => seen(await run('emisores', 'ver', ANA)).split('ANA PEREZ').length - 1;

    expect(await count()).toBe(1);
    await run('emisores', 'alias', ANA, 'ana');
    expect(await count()).toBe(1);
  });

  it('no pierde lo que una versión más nueva haya guardado de ese CUIT', async () => {
    await run('emisores', 'agregar', ESTUDIO);
    writeFileSync(
      inFolder('config.json'),
      JSON.stringify({ ...root(), emisores: [{ color: 'azul', cuit: ANA }, { cuit: ESTUDIO }] }),
    );
    await jsonOf('alias', ANA, 'ana');

    expect(root()).toMatchObject({ emisores: [{ alias: 'ana', color: 'azul', cuit: ANA }, { cuit: ESTUDIO }] });
  });

  it('con un solo CUIT dice que no hace falta, sin tocar la config', async () => {
    expect((await failsWith(/no hace falta un alias/, 'alias', ANA, 'ana')).sugerencia).toContain('emisores agregar');
  });
});

describe('agregar --copiar-de', () => {
  const saved = async (cuit: string) => ({
    clientes: JSON.parse((await run('clientes', '--emisor', cuit, '--json')).stdout) as { clientes: unknown[] },
    items: JSON.parse((await run('items', '--emisor', cuit, '--json')).stdout) as { items: unknown[] },
  });
  const load = async () => {
    await run('clientes', 'agregar', '--nombre', 'Cliente Uno', '--alias', 'uno', '--email', 'uno@example.com');
    await run('items', 'agregar', 'Hora de clase', '--precio', '1000');
  };

  it('copia clientes e ítems, y nada más; después cada uno cambia los suyos', async () => {
    await load();
    await sent(invoice(41));

    expect(await jsonOf('agregar', ESTUDIO, '--copiar-de', ANA)).toMatchObject({
      copia: { clientes: 1, de: ANA, items: 1, resultado: 'copiado' },
      datos: { certificados: 0, claves: 0, clientes: 1, items: 1, pendientes: { produccion: 0, testing: 0 } },
      datosRecuperados: false,
    });
    expect(await saved(ESTUDIO)).toEqual(await saved(ANA));
    expect(JSON.stringify(await saved(ESTUDIO))).toContain('uno@example.com');
    expect(readdirSync(inFolder('datos', ESTUDIO)).filter((name) => /^[a-z].*\.db$/.test(name))).toEqual([
      'clientes.db',
    ]);

    await run('clientes', 'eliminar', 'uno', '--confirmar', '--emisor', ESTUDIO);
    expect((await saved(ANA)).clientes.clientes).toHaveLength(1);
  });

  it('si el nuevo ya tenía, no lo pisa y lo dice', async () => {
    await run('emisores', 'agregar', ESTUDIO);
    await run('items', 'agregar', 'Propio', '--precio', '5', '--emisor', ESTUDIO);
    await run('emisores', 'eliminar', ESTUDIO, '--conservar-datos');
    await load();

    const text = seen(await run('emisores', 'agregar', ESTUDIO, '--copiar-de', ANA));

    expect(text).toContain('No se copió nada');
    expect(JSON.stringify(await saved(ESTUDIO))).toContain('Propio');
    expect(JSON.stringify(await saved(ESTUDIO))).not.toContain('Hora de clase');
  });

  it('sin nada para copiar lo dice, y con uno que no está no agrega nada', async () => {
    await failsWith(/No tenés configurado/, 'agregar', ESTUDIO, '--copiar-de', 'otro');
    await load();
    await failsWith(/ya está configurado/, 'agregar', ANA, '--copiar-de', ANA);
    await run('emisores', 'agregar', '20333333334');

    expect(await jsonOf('agregar', ESTUDIO, '--copiar-de', '20333333334')).toMatchObject({
      copia: { clientes: 0, items: 0, resultado: 'sin-datos' },
    });
  });

  it('cortado después de copiar, el mismo comando lo termina', async () => {
    await load();

    const { copyLocalClients } = await import('../../local-clients');

    await copyLocalClients(ANA, ESTUDIO, true);
    expect(root()).not.toHaveProperty('emisores');
    expect(await jsonOf('agregar', ESTUDIO, '--copiar-de', ANA)).toMatchObject({
      copia: { clientes: 1, items: 1, resultado: 'copiado' },
      datos: { clientes: 1, items: 1 },
      datosRecuperados: false,
    });
  });

  it('si además tenía algo propio, dice que volvió', async () => {
    await run('emisores', 'agregar', ESTUDIO);
    await run('config', 'establecer', 'puntoVenta', '8', '--emisor', ESTUDIO);
    await run('emisores', 'eliminar', ESTUDIO, '--conservar-datos');
    await load();

    expect(await jsonOf('agregar', ESTUDIO, '--copiar-de', ANA)).toMatchObject({
      copia: { resultado: 'copiado' },
      datosRecuperados: true,
    });
  });

  it('dice cuántos clientes quedaron sin su cuenta bancaria habitual', async () => {
    await load();
    writeConfig({ cbu: '0110599520000012345678', cuentas: [{ cbu: '0110599520000012345678', nombre: 'banco' }] });
    expect((await run('clientes', 'editar', 'uno', '--cuenta', 'banco')).code).toBe(0);

    const text = seen(await run('emisores', 'agregar', ESTUDIO, '--copiar-de', ANA));

    expect(text).toContain('1 cliente quedó sin su cuenta bancaria habitual');
    expect(text).toContain(`arcli clientes --emisor ${ESTUDIO} editar`);
    expect(await jsonOf('agregar', TERCERO, '--copiar-de', ANA)).toMatchObject({ copia: { clientesSinCuenta: 1 } });
    expect(await jsonOf('agregar', '20123456786', '--copiar-de', ESTUDIO)).toMatchObject({
      copia: { clientesSinCuenta: 0 },
    });
  });

  describe('con una base dañada', () => {
    const damage = (cuit: string) => {
      mkdirSync(inFolder('datos', cuit), { recursive: true });
      writeFileSync(inFolder('datos', cuit, 'clientes.db'), 'x'.repeat(4096));
    };
    const failure = async () => {
      const { stderr, stdout } = await run('emisores', 'agregar', TERCERO, '--copiar-de', ESTUDIO, '--json');

      expect(stdout).toBe('');
      expect(root().emisores).toHaveLength(2);

      return JSON.parse(stderr) as { codigo: string; error: string; sugerencia: string };
    };

    beforeEach(async () => {
      await load();
      await run('emisores', 'agregar', ESTUDIO, '--copiar-de', ANA);
    });

    it('la del que se copia: dice cuál es, y el comando la arregla sin tocar la del que está en uso', async () => {
      await run('items', 'agregar', 'Del estudio', '--precio', '5', '--emisor', ESTUDIO);
      damage(ESTUDIO);

      const own = readFileSync(inFolder('datos', ANA, 'clientes.db'));
      const { codigo, error, sugerencia } = await failure();

      expect(codigo).toBe('LOCAL_DATA_ERROR');
      expect(error).toContain('30-70996581-2');

      const [, command = ''] = /`arcli ([^`]+)`/.exec(sugerencia) ?? [];

      expect(command).toBe(`datos --emisor ${ESTUDIO} restaurar ultima --clientes`);
      expect((await run(...command.split(' '), '--reemplazar')).code).toBe(0);
      expect(readFileSync(inFolder('datos', ANA, 'clientes.db')).equals(own)).toBe(true);
      expect(await jsonOf('agregar', TERCERO, '--copiar-de', ESTUDIO)).toMatchObject({ copia: { clientes: 1 } });
    });

    it('la del que se agrega, que todavía no está en la lista: lo dice, sin un comando que no anda', async () => {
      damage(TERCERO);

      const { error, sugerencia } = await failure();

      expect(error).toContain('20-33333333-4');
      expect(sugerencia).toContain('sin `--copiar-de`');
      expect(sugerencia).not.toContain('restaurar');
      expect(await jsonOf('agregar', TERCERO)).toMatchObject({ datos: { clientes: null } });
    });
  });
});

describe('certificados de otro CUIT', () => {
  it('los pasos de `certificado generar` llevan --emisor, solo con varios CUIT', async () => {
    expect(seen(await run('certificado', 'generar', '--testing'))).toContain('Cargalo: `arcli certificado importar');

    await run('emisores', 'agregar', ESTUDIO);

    expect(seen(await run('certificado', 'generar', '--testing', '--emisor', ESTUDIO))).toContain(
      `Cargalo: \`arcli certificado --emisor ${ESTUDIO} importar`,
    );
  });
});

describe('eliminar', () => {
  beforeEach(async () => {
    await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');
    await run('config', 'establecer', 'puntoVenta', '8', '--emisor', 'estudio');
    mkdirSync(inFolder('certificados', ESTUDIO), { recursive: true });
    writeFileSync(inFolder('certificados', ESTUDIO, 'produccion.crt'), 'ficticio');
  });

  const certificate = () => existsSync(inFolder('certificados', ESTUDIO, 'produccion.crt'));

  it('sin decir qué hacer con los datos, con --json o sin terminal, es un error y no pregunta', async () => {
    expect((await failsWith(/Falta decir/, 'eliminar', 'estudio')).sugerencia).toMatch(
      /--conservar-datos.*--con-datos/,
    );
    expect(seen(await run('emisores', 'eliminar', 'estudio'))).toContain('Falta decir');
    inTerminal();
    await failsWith(/Falta decir/, 'eliminar', 'estudio');
    expect(chooseOne).not.toHaveBeenCalled();
    expect(certificate()).toBe(true);
  });

  it('los dos flags juntos, el que está en uso y el alias sin terminal son errores', async () => {
    await failsWith(/no se combina/, 'eliminar', 'estudio', '--con-datos', '--conservar-datos');
    await failsWith(/está en uso/, 'eliminar', ANA, '--conservar-datos');
    await failsWith(/escribir el CUIT, no el alias/, 'eliminar', 'estudio', '--con-datos');
    await failsWith(/No tenés configurado/, 'eliminar', '27111111115', '--con-datos');
    expect(certificate()).toBe(true);
  });

  it('conserva los datos, y al agregarlo de nuevo vuelve con ellos y lo dice', async () => {
    expect(await jsonOf('eliminar', 'estudio', '--conservar-datos')).toEqual({
      alias: 'estudio',
      cuit: ESTUDIO,
      datos: 'conservados',
      eliminado: null,
      quedan: [],
    });
    expect(await jsonOf()).toMatchObject({ conDatosGuardados: [ESTUDIO], emisores: [{ cuit: ANA }] });
    await failsWith(/ya no está configurado/, 'eliminar', ESTUDIO, '--conservar-datos');

    const added = await run('emisores', 'agregar', ESTUDIO);

    expect(seen(added)).toContain('ya había estado en esta computadora');
    expect(await jsonOf('ver', ESTUDIO)).toMatchObject({ datos: { certificados: 1 }, puntoVenta: 8 });
  });

  it('con --con-datos y el CUIT borra lo suyo y no lo del otro; lo de afuera queda y lo dice', async () => {
    const outside = inFolder('mio.crt');
    writeFileSync(outside, 'ficticio');
    writeFileSync(
      inFolder('datos', ESTUDIO, 'config.json'),
      JSON.stringify({ cert: { testing: outside }, cuit: ESTUDIO }),
    );

    expect(await jsonOf('eliminar', ESTUDIO, '--con-datos')).toMatchObject({
      datos: 'eliminados',
      eliminado: { certificados: 1 },
      quedan: [{ motivo: 'fuera-de-arcli', ruta: outside }],
    });
    expect(certificate()).toBe(false);
    expect(existsSync(outside)).toBe(true);
    expect(existsSync(inFolder('datos', ANA, 'config.json'))).toBe(true);
    expect(await jsonOf()).toMatchObject({ conDatosGuardados: [], emisores: [{ cuit: ANA }] });
  });

  it('si lo que ya estaba abierto sigue con el anterior, `usar` lo dice', async () => {
    const changed = seen(await run('emisores', 'usar', 'estudio'));

    expect(changed).toMatch(/ya estaba abierto.*sigue con el anterior/);
    expect(changed).toContain('programa de IA');
    expect(seen(await run('emisores', 'usar', 'estudio'))).not.toContain('sigue con el anterior');
  });

  it('conservar los datos con comprobantes pendientes avisa cuántos y dónde, y no frena', async () => {
    await run('emisores', 'usar', 'estudio');
    await sent(invoice(41), { environment: 'produccion' });
    await sent(invoice(42), { environment: 'produccion' });
    await sent(invoice(43), { environment: 'testing' });

    const { avisos, datos } = await jsonOf('eliminar', ANA, '--conservar-datos');

    expect(datos).toBe('conservados');
    expect(avisos).toEqual([expect.stringMatching(/2 comprobantes pendientes en producción y 1 en testing/)]);
    expect((avisos as string[])[0]).toContain(`arcli emisores agregar ${ANA}`);

    // Ya sacado, `arcli pendientes --emisor` no anda: hay que agregarlo de nuevo.
    const { sugerencia } = await failsWith(/2 comprobantes pendientes/, 'eliminar', ANA, '--con-datos');

    expect(sugerencia).toContain(`arcli emisores agregar ${ANA}`);
    expect(sugerencia).not.toContain('--conservar-datos');
    await run('emisores', 'agregar', ANA);
    expect(seen(await run('emisores', 'eliminar', ANA, '--conservar-datos'))).toContain('2 comprobantes pendientes');
  });

  it('sin pendientes, conservar los datos no avisa nada', async () => {
    expect(await jsonOf('eliminar', 'estudio', '--conservar-datos')).not.toHaveProperty('avisos');
  });

  it('al borrar uno ya sacado, también nombra lo que tenía afuera', async () => {
    const outside = inFolder('mio.crt');

    writeFileSync(outside, 'ficticio');
    writeFileSync(
      inFolder('datos', ESTUDIO, 'config.json'),
      JSON.stringify({ cert: { testing: outside }, cuit: ESTUDIO }),
    );
    await run('emisores', 'eliminar', 'estudio', '--conservar-datos');

    expect(await jsonOf('eliminar', ESTUDIO, '--con-datos')).toMatchObject({
      quedan: [{ motivo: 'fuera-de-arcli', ruta: outside }],
    });
    expect(existsSync(outside)).toBe(true);
  });

  it('con uno solo otra vez, el error de cambiar el CUIT no habla de varios', async () => {
    const change = () => run('config', 'establecer', 'cuit', '20333333334', '--json');
    const several = JSON.parse((await change()).stderr) as { error: string };

    await run('emisores', 'eliminar', 'estudio', '--conservar-datos');

    const { error, sugerencia } = JSON.parse((await change()).stderr) as { error: string; sugerencia: string };

    expect(several.error).toContain('varios CUIT');
    expect(error).not.toContain('varios');
    expect(error).toContain('20-11111111-2');
    expect(sugerencia).toMatch(/arcli emisores agregar .*arcli emisores usar /);
  });

  it.each(['produccion', 'testing'] as const)(
    'con un pendiente en %s no borra nada, ni pregunta',
    async (environment) => {
      await run('emisores', 'usar', 'estudio');
      await sent(invoice(), { environment });

      const { sugerencia } = await failsWith(/comprobante pendiente/, 'eliminar', ANA, '--con-datos');

      expect(sugerencia).toContain(`arcli pendientes --emisor ${ANA} --${environment}`);
      expect(await jsonOf()).toMatchObject({ emisores: [{ cuit: ANA }, { cuit: ESTUDIO }] });
      inTerminal();
      expect(seen(await run('emisores', 'eliminar', ANA, '--con-datos'))).toContain('comprobante pendiente');
      expect(askTextStep).not.toHaveBeenCalled();
      expect(rows(environment)).toHaveLength(1);
    },
  );

  describe('en una terminal', () => {
    beforeEach(() => {
      inTerminal();
      vi.mocked(chooseOne).mockReset();
      vi.mocked(askTextStep).mockReset();
    });

    it('pregunta; borrar todo muestra qué se pierde y pide el CUIT', async () => {
      vi.mocked(chooseOne).mockResolvedValue('con-datos');
      vi.mocked(askTextStep).mockResolvedValue('30-70996581-2');

      const result = seen(await run('emisores', 'eliminar', 'estudio'));

      expect(result).toMatch(/Se borran para siempre.*Certificados: 1.*Lo que emitiste sigue en ARCA/);
      expect(result).toContain('Se eliminó estudio');
      expect(certificate()).toBe(false);

      const { validate } = vi.mocked(askTextStep).mock.calls[0]?.[1] ?? {};

      expect(validate?.('30-70996581-2')).toBe(true);
      expect([validate?.('estudio'), validate?.('si'), validate?.(ANA)]).not.toContain(true);
    });

    it('conservar está marcado, y no pide nada más', async () => {
      vi.mocked(chooseOne).mockResolvedValue('conservar');
      await run('emisores', 'eliminar', 'estudio');

      expect(vi.mocked(chooseOne).mock.calls[0]?.[2]).toBe('conservar');
      expect(askTextStep).not.toHaveBeenCalled();
      expect(certificate()).toBe(true);
    });

    it.each([
      ['al elegir', 'cancelar'],
      ['al escribir el CUIT', 'con-datos'],
    ])('si se arrepiente %s, no cambia nada', async (_when, choice) => {
      vi.mocked(chooseOne).mockResolvedValue(choice);
      vi.mocked(askTextStep).mockResolvedValue(BACK);

      const before = root();

      expect(seen(await run('emisores', 'eliminar', 'estudio'))).toContain('No se eliminó nada');
      expect(root()).toEqual(before);
      expect(certificate()).toBe(true);
    });

    it('si mientras escribe el CUIT entra un pendiente, no borra nada', async () => {
      await run('emisores', 'usar', 'estudio');
      vi.mocked(askTextStep).mockImplementation(async () => {
        await sent(invoice());

        return ANA;
      });

      expect(seen(await run('emisores', 'eliminar', ANA, '--con-datos'))).toContain('comprobante pendiente');
      expect(await queue().list()).toHaveLength(1);
      expect(root().emisores).toHaveLength(2);
    });
  });
});
