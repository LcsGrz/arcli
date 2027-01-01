import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { readSheet } from '../../../testing/read-xlsx';

import {
  EXPIRED,
  exportInvoice,
  invoice,
  location,
  MINUTE,
  neverSent,
  queue,
  run,
  seen,
  sent,
  usePendingCommands,
} from './pendientes.fixture';
import { arcaSays, saveAll, seedCategoriesTable } from './resumen.fixture';

/**
 * `--exportar` y `--reemplazar` en `arcli clientes`, `items`, `pendientes` y `resumen`: el archivo entero, como lo abre
 * un Excel en español. El de `arcli comprobantes`, en comprobantes.exportar.test.ts.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

const BOM = '\uFEFF';
const outPath = (name: string) => join(location().dataDirectory, name);

async function ok(...args: readonly string[]) {
  const result = await run(...args);

  expect(result.code, seen(result)).toBe(0);

  return result;
}

async function exported(name: string, ...args: readonly string[]): Promise<string> {
  await ok(...args, '--exportar', outPath(name));

  return readFileSync(outPath(name), 'utf8');
}

/** Las filas, con el BOM y los fines de línea que espera Excel. El id corto de un pendiente sin número cambia siempre. */
function rowsOf(text: string): readonly string[] {
  expect(text.startsWith(BOM)).toBe(true);
  expect(text.endsWith('\r\n')).toBe(true);

  return text
    .slice(BOM.length, -2)
    .replace(/\([0-9a-f]{8}\)/, '(id)')
    .split('\r\n');
}

async function seedClients(): Promise<void> {
  await ok(
    ...['clientes', 'agregar', '--cuit', '30712222227', '--nombre', '=ÑANDÚ; S.A.', '--alias', 'nandu', '--ir-ri'],
    ...['--domicilio', 'Av. Güemes 742', '--email', 'a@example.com', '--telefono', '+54 11 5555', '--sin-padron'],
  );
  await ok('clientes', 'agregar', '--dni', '12345678', '--nombre', 'José Pérez', '--sin-padron');
}

async function seedItems(): Promise<void> {
  await ok('items', 'agregar', 'Diseño "a medida"', '--precio', '1234567,5', '--alias', 'diseno');
  await ok('items', 'agregar', 'Consultoría', '--precio', '60', '--moneda', 'USD', '--unidad', 'hora');
}

async function seedPendings(): Promise<void> {
  // Con horas distintas: a la misma hora, el orden es cualquiera.
  await sent(invoice(41), { agoMs: EXPIRED + 2 * MINUTE });
  await sent(exportInvoice(7), { agoMs: EXPIRED + MINUTE });
  await neverSent();
  await sent(invoice(42, { DocNro: 30712222227, DocTipo: 80 }), {
    agoMs: EXPIRED + 3 * MINUTE,
    contexto: { receptorNombre: 'ÑANDÚ S.A.' },
  });
}

async function seedSummary(): Promise<void> {
  seedCategoriesTable();
  arcaSays({ 11: 2, 13: 1 });
  await saveAll();
}

const SUMMARY = ['resumen', '--todo-importado', '--produccion'] as const;

/** Los cuatro, con algo guardado. */
const LISTS = [
  { args: ['clientes'], name: 'clientes', seed: seedClients },
  { args: ['items'], name: 'items', seed: seedItems },
  { args: ['pendientes'], name: 'pendientes', seed: seedPendings },
  { args: SUMMARY, name: 'resumen', seed: seedSummary },
] as const;

describe('el CSV', () => {
  it('clientes: acentos, documentos sin guiones ni puntos y lo que parece fórmula con un apóstrofo', async () => {
    await seedClients();

    expect(rowsOf(await exported('clientes.csv', 'clientes'))).toMatchInlineSnapshot(`
      [
        "Razón social;Nombre de fantasía;Alias;Tipo de documento;Documento;Condición de IVA;Domicilio;Emails;Teléfono;Contacto;Notas;País;CUIT del país;ID impositivo;Valores habituales;Último uso",
        ""'=ÑANDÚ; S.A.";;nandu;CUIT;30712222227;Responsable inscripto;Av. Güemes 742;a@example.com;'+54 11 5555;;;;;;;",
        "José Pérez;;;DNI;12345678;;;;;;;;;;;",
      ]
    `);
  });

  it('clientes: exporta los que encuentra la búsqueda', async () => {
    await seedClients();

    const text = await exported('clientes.csv', 'clientes', 'pérez');

    expect(text).toContain('José Pérez');
    expect(text).not.toContain('ÑANDÚ');
  });

  it('items: precios con coma, sin separador de miles ni signo', async () => {
    await seedItems();

    expect(rowsOf(await exported('items.csv', 'items'))).toMatchInlineSnapshot(`
      [
        "Descripción;Precio;Moneda;Unidad;Alias;Código;Último uso",
        "Consultoría;60,00;DOL;hora;;;",
        ""Diseño ""a medida""";1234567,50;PES;unidad;diseno;;",
      ]
    `);
  });

  it('pendientes: estado, comprobante, documento, receptor, total, fecha y por qué no salió', async () => {
    await seedPendings();

    expect(rowsOf(await exported('pendientes.csv', 'pendientes'))).toMatchInlineSnapshot(`
      [
        "Estado;Comprobante;Documento;Receptor;Moneda;Total;Fecha;Por qué no salió",
        "Sin confirmar;Factura C 00002-00000042;30712222227;ÑANDÚ S.A.;PES;1234,35;18/11/2026;Se envió a ARCA y no hubo una respuesta clara. Puede estar emitido: no lo repitas sin revisarlo.",
        "Sin confirmar;Factura C 00002-00000041;12345678;;PES;1234,35;18/11/2026;Se envió a ARCA y no hubo una respuesta clara. Puede estar emitido: no lo repitas sin revisarlo.",
        "Sin confirmar;Factura de exportación E 00003-00000007;US-000-TEST;Acme Inc.;DOL;100,50;18/11/2026;Se envió a ARCA y no hubo una respuesta clara. Puede estar emitido: no lo repitas sin revisarlo.",
        "Sin enviar;Factura C del punto de venta 3 (id);;;PES;1000,00;18/11/2026;ARCA no contestó y no se llegó a mandar, así que no está emitido.",
      ]
    `);
  });

  it('pendientes: una E sin enviar lleva el ID impositivo que se cargó o, sin ese, la CUIT del país', async () => {
    const unsent = (entrada: { readonly cuitPais: number; readonly idImpositivo?: string }) =>
      queue().create({
        atajo: 'fe',
        entrada,
        fecha: '2026-11-18',
        origen: 'cola',
        puntoVenta: 3,
        receptor: 'Acme Inc.',
        servicio: 'wsfex',
        tipo: 19,
      });

    await unsent({ cuitPais: 55000002126, idImpositivo: 'US-000-TEST' });
    await unsent({ cuitPais: 55000002126 });

    const text = await exported('pendientes.csv', 'pendientes');

    expect(text).toContain(';US-000-TEST;Acme Inc.;');
    expect(text).toContain(';55000002126;Acme Inc.;');
  });

  it('resumen: una fila por dato, con las cifras de la pantalla', async () => {
    await seedSummary();

    expect(rowsOf(await exported('resumen.csv', ...SUMMARY))).toMatchInlineSnapshot(`
      [
        "Dato;Valor",
        "Desde;01/01/2026",
        "Hasta;18/11/2026",
        "Entorno;producción",
        "Comprobantes;3",
        "Total;1749999,50",
        "Categoría;D",
        "Tope;30628651,43",
        "Porcentaje usado;5,71",
        "Te quedan;28878651,93",
        "Cierre del período;31/12/2026",
        "Estimación;No pasarías el tope",
        "Aviso;Función experimental. Este número sale de los comprobantes guardados en esta computadora. Antes de tomar una decisión, comparalo con el del Portal Monotributo de ARCA.",
        "Aviso;La cuota del monotributo vence el 20/11.",
        "Aviso;Es una estimación: al ritmo de los últimos 6 meses completos ($ 124.999,92 por mes), cerrarías el 31/12/2026 con $ 1.999.999,34 y no pasarías el tope. Por lo facturado, te correspondería la categoría A. No cuenta aumentos de precios ni cambios de los topes.",
        "Aviso;La categoría también mira la superficie, la luz y el alquiler, no solo lo facturado.",
        "Aviso;No se compara con un año antes: no hay comprobantes guardados del 01/01/2025 al 18/11/2025.",
      ]
    `);
  });
});

describe.each(LISTS)('$name', ({ args, name, seed }) => {
  it('el .json es lo mismo que --json', async () => {
    await seed();

    const { stdout } = await ok(...args, '--json');

    expect(await exported(`${name}.json`, ...args)).toBe(`${stdout.trim()}\n`);
  });

  it('el .xlsx lleva las mismas filas y los mismos títulos que el .csv', async () => {
    await seed();
    await ok(...args, '--exportar', outPath(`${name}.XLSX`));

    const [titles = {}, ...rows] = readSheet(readFileSync(outPath(`${name}.XLSX`)));
    const [header, ...lines] = rowsOf(await exported(`${name}.csv`, ...args));

    expect(
      Object.values(titles)
        .map((title) => title.replace('texto ', ''))
        .join(';'),
    ).toBe(header);
    expect(rows).toHaveLength(lines.length);
  });

  it.each(['csv', 'xlsx'])('no pisa un .%s que ya está; con --reemplazar, sí', async (format) => {
    await seed();

    const file = outPath(`${name}.${format}`);

    writeFileSync(file, 'no me pises');

    const refused = await run(...args, '--exportar', file, '--json');

    expect(refused.code).toBe(1);
    expect(refused.stderr + refused.stdout).toContain('FILE_REPLACE_CONFIRMATION');
    expect(readFileSync(file, 'utf8')).toBe('no me pises');

    await ok(...args, '--exportar', file, '--reemplazar');
    expect(readFileSync(file, 'utf8').startsWith(format === 'csv' ? BOM : 'PK')).toBe(true);
  });

  it('otra extensión o --reemplazar sin --exportar se rechazan sin escribir nada', async () => {
    const wrong = await run(...args, '--exportar', outPath('lista.xls'));

    expect(seen(wrong)).toContain('tiene que terminar en .xlsx, .csv o .json');
    expect(existsSync(outPath('lista.xls'))).toBe(false);
    expect(seen(await run(...args, '--reemplazar'))).toContain('`--reemplazar` va con `--exportar`');
  });
});

it.each([
  { args: ['clientes'], header: 'Razón social;', said: 'sin clientes' },
  { args: ['items'], header: 'Descripción;', said: 'sin ítems' },
  { args: ['pendientes'], header: 'Estado;', said: 'sin comprobantes pendientes' },
])('$args.0 sin ninguno: crea el archivo con los títulos y lo dice', async ({ args, header, said }) => {
  const result = await ok(...args, '--exportar', outPath('vacio.csv'));

  expect(seen(result)).toContain(said);

  expect(rowsOf(readFileSync(outPath('vacio.csv'), 'utf8'))).toEqual([expect.stringContaining(header)]);
});

it.each([
  ['clientes', 'ver', 'nandu'],
  ['items', 'ver', 'diseno'],
  ['pendientes', 'descartar'],
])('en un subcomando (%s %s) se rechaza en lugar de no hacer nada', async (...args) => {
  const result = await run(...args, '--exportar', outPath('no.csv'));

  expect(result.code).toBe(1);
  expect(seen(result)).toContain(`no va con \`arcli ${args[0]} ${args[1]}\``);
  expect(existsSync(outPath('no.csv'))).toBe(false);
});
