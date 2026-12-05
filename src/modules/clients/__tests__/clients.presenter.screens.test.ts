import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTerminal } from '../../../testing/terminal-layout';
import { stripAnsi } from '../../../ui/primitives';
import type { StoredClient } from '../client-store';
import { formatClientAsText, formatClientListAsText, formatClientRemovalAsText } from '../clients.presenter';

import { companyClient, foreignClient, personClient } from './client-store.fixtures';

/**
 * Las pantallas de `arcli clientes` elegidas en la galería de la 2.7 (docs/backlog/tanda-ui-2-7.md): la lista con aire
 * y la búsqueda resaltada, la ficha por partes, el país con su nombre, el pie "Guardado" y el aviso de eliminar.
 */

const stored = (data: Partial<StoredClient>, id = '6f1c1d6e-6d0b-4c4f-9a57-1d3c4b5a6e7f'): StoredClient => ({
  createdAt: '2026-11-20T15:00:00.000Z',
  id,
  updatedAt: '2026-11-21T15:00:00.000Z',
  ...data,
});

/** Las líneas de adentro del panel, sin bordes ni espacios a los costados. */
const lines = (text: string) =>
  stripAnsi(text)
    .split('\n')
    .map((line) => line.replace(/^[\s│┃║╏╎┊▎]+|[\s│┃║╏╎┊▎]+$/g, ''));

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯├┤\s]+/g, ' ');

const WITH_COUNTRY_NAME = { extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } } };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('la lista de arcli clientes', () => {
  it('una línea en blanco entre clientes, y la segunda línea en mayúscula aunque falte la condición', () => {
    const shown = lines(
      formatClientListAsText([
        stored({ ...companyClient(), lastUsedAt: '2026-12-02T18:30:00.000Z' }, '1'),
        stored({ ...foreignClient(), lastUsedAt: '2026-11-15T16:45:00.000Z' }, '2'),
      ]),
    );
    const company = shown.findIndex((line) => line.includes('Distribuidora Ñandú SRL'));

    expect(shown[company + 1]).toMatch(/Responsable inscripto · usado el 02\/12\/2026$/);
    expect(shown[company + 2]).toBe('');
    expect(shown[company + 3]).toMatch(/^acme-us +Acme Inc\. +Exterior · país 212$/);
    expect(shown[company + 4]).toBe('Usado el 15/11/2026');
  });

  it('un cliente del exterior con el nombre del país guardado lo muestra', () => {
    expect(plain(formatClientListAsText([stored({ ...foreignClient(), ...WITH_COUNTRY_NAME })]))).toContain(
      'Exterior · Estados Unidos (212)',
    );
  });

  it('con una búsqueda, lo que coincide va en negrita', () => {
    vi.stubEnv('FORCE_COLOR', '1');

    const shown = formatClientListAsText([stored(companyClient())], 'ñandu');

    expect(shown).toContain('Distribuidora \u001B[1mÑandú\u001B[22m SRL');
  });
});

describe('la ficha de un cliente', () => {
  it('por partes: Identificación, Contacto (con la persona) y al final el último uso, con las etiquetas atenuadas', () => {
    vi.stubEnv('FORCE_COLOR', '1');

    const text = formatClientAsText(
      stored({
        ...companyClient({ contacto: 'María (compras)', telefono: '11 4444-5555' }),
        lastUsedAt: '2026-11-28T15:00:00.000Z',
      }),
    );
    const shown = plain(text);

    expect(shown).toMatch(/Identificación Alias loro Nombre de fantasía Pájaro Azul CUIT 30-71111111-1/);
    expect(shown).toMatch(/Contacto Email compras@example\.com Teléfono 11 4444-5555 Persona María \(compras\)/);
    expect(shown).toMatch(/Último uso 28\/11\/2026/);
    // Atenuadas, como `arcli datos` y la config (antes, en negrita).
    expect(text).toContain('\u001B[2mAlias');
  });

  it('del exterior: la parte Exterior con el país por su nombre, o por código si no lo tiene', () => {
    expect(plain(formatClientAsText(stored({ ...foreignClient(), ...WITH_COUNTRY_NAME })))).toMatch(
      /Exterior País Estados Unidos \(212\) CUIT del país 55-00000212-6 ID impositivo US-000-TEST/,
    );
    expect(plain(formatClientAsText(stored(foreignClient())))).toContain('País 212 (código de ARCA)');
  });

  it('con una sola parte con datos, sin títulos', () => {
    const shown = plain(formatClientAsText(stored(personClient({ emails: [] }))));

    expect(shown).not.toContain('Identificación');
    expect(shown).toMatch(/DNI 12\.345\.678 Condición de IVA Consumidor final/);
  });

  it('sin nombre: el título es el documento, no se repite en una fila y dice que no tiene nombre', () => {
    const shown = plain(formatClientAsText(stored({ numeroDocumento: '30699999993', tipoDocumento: 80 })));

    expect(shown).toContain('CUIT 30-69999999-3');
    expect(shown.match(/30-69999999-3/g)).toHaveLength(1);
    expect(shown).toContain('Nombre sin cargar');
  });

  it('al agregar, el pie "Guardado"', () => {
    expect(plain(formatClientAsText(stored(companyClient()), { saved: true }))).toMatch(/GUARDADO $/);
    expect(plain(formatClientAsText(stored(companyClient())))).not.toContain('GUARDADO');
  });

  it('los últimos comprobantes, en la tabla de `ultimos`: con encabezado y el total a la derecha', () => {
    const record = (numero: number, totalCentavos: number) =>
      ({ cae: String(numero), fecha: '2026-12-02', numero, puntoVenta: 2, tipo: 11, totalCentavos }) as never;
    const shown = lines(
      formatClientAsText(stored(companyClient()), {
        latest: { environment: 'testing', vouchers: [record(14, 24_200_000), record(13, 980_000)] },
      }),
    );

    expect(shown).toContain('Número          Fecha       Comprobante      Total');
    expect(shown).toContain('00002-00000014  02/12/2026  Factura C    $ 242.000');
    expect(shown).toContain('00002-00000013  02/12/2026  Factura C      $ 9.800');
  });

  describe('a 40 columnas', () => {
    const terminal = useTerminal();

    it('los últimos comprobantes, si la tabla no entra, en dos líneas cada uno: nunca pasan de 40', () => {
      terminal.set({ ascii: true, columns: 40 });

      const record = { cae: '1', fecha: '2026-12-02', numero: 13, puntoVenta: 2, tipo: 13, totalCentavos: 1_210_000 };
      const shown = stripAnsi(
        formatClientAsText(stored(companyClient()), {
          latest: { environment: 'testing', vouchers: [record as never] },
        }),
      ).split('\n');

      expect(shown.every((line) => line.length <= 40)).toBe(true);
      expect(shown).toContain('|  00002-00000013 - 02/12/2026         |');
      expect(shown).toContain('|    Nota de crédito C - $ 12.100      |');
    });
  });

  it('antes de eliminar, el aviso va en un panel de atención alineado a la izquierda', () => {
    const shown = lines(formatClientRemovalAsText(stored(personClient())));
    const notice = shown.findIndex((line) => line.startsWith('Se elimina'));

    expect(stripAnsi(formatClientRemovalAsText(stored(personClient())))).toContain('ELIMINAR CLIENTE');
    expect(shown[notice]).toMatch(/^Se elimina Juan Pérez de esta computadora\./);
  });

  // Revisión de #362: sin sacar la sangría (`lines` la saca), cada línea del aviso arranca pegada al borde, con el
  // margen del panel y nada más; centrado (`noticePanel`) arrancaría más adentro.
  it('antes de eliminar, cada línea del aviso arranca en el margen del panel', () => {
    const raw = stripAnsi(formatClientRemovalAsText(stored(personClient()))).split('\n');
    const title = raw.findIndex((line) => line.includes('ELIMINAR CLIENTE'));
    const inside = raw.slice(title + 1).filter((line) => /\p{L}/u.test(line));

    expect(inside.length).toBeGreaterThan(1);
    expect(
      inside.every((line) => /^\S {2}\S/.test(line)),
      inside.join('\n'),
    ).toBe(true);
  });
});
