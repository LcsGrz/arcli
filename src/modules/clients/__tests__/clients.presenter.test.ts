import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { noticePanel } from '../../../ui/components';
import { stripAnsi } from '../../../ui/primitives';
import type { StoredClient } from '../client-store';
import { formatClientAsText, formatClientListAsText, serializeClient, serializeClientList } from '../clients.presenter';

import { CLIENT_CUIT, CLIENT_DNI, companyClient, foreignClient, personClient } from './client-store.fixtures';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, "JSON" y "Comandos"): el presenter de los
 * clientes, en src/modules/clients/clients.presenter.ts. Devuelve datos y texto, sin saber quién lo llama:
 *
 * - `serializeClient(client)`: el `Cliente` del `--json`, con forma fija (lo vacío en `null`, los emails en `[]`).
 * - `serializeClientList(clients)`: `{ clientes: [Cliente] }`, en el orden recibido (el store ya ordena).
 * - `formatClientListAsText(clients, filter?)`: el panel de `arcli clientes`, o qué hacer si no hay ninguno.
 * - `formatClientAsText(client)`: la ficha de `clientes ver`.
 *
 * Los nombres los eligieron estos tests (el diseño no los fija).
 */

const presenter = async () => ({ formatClientAsText, formatClientListAsText, serializeClient, serializeClientList });

const CREATED = '2026-11-20T15:00:00.000Z';
const UPDATED = '2026-11-21T15:00:00.000Z';
const ID = '6f1c1d6e-6d0b-4c4f-9a57-1d3c4b5a6e7f';

const stored = (data: Partial<StoredClient>): StoredClient => ({
  createdAt: CREATED,
  id: ID,
  updatedAt: UPDATED,
  ...data,
});

/** El texto sin color ni bordes de panel, con los espacios juntos. */
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ');

describe('serializeClient (CLIENTES-1 PR 2)', () => {
  it('un cliente con todo: cada dato con su nombre del contrato', async () => {
    const { serializeClient } = await presenter();

    expect(
      serializeClient?.(
        stored({
          ...companyClient({
            contacto: 'María (compras)',
            emails: ['compras@example.com', 'pagos@example.com'],
            notas: 'Factura a 30 días',
            padronConsultadoEl: '2026-11-19T15:00:00.000Z',
            telefono: '11 4444-5555',
            valoresPorDefecto: { abc: { alicuotaIva: '21', codigoMoneda: 'DOL', concepto: 'servicios' } },
          }),
          lastUsedAt: '2026-11-28T15:00:00.000Z',
        }),
      ),
    ).toEqual({
      actualizadoEl: UPDATED,
      alias: 'loro',
      condicionIva: 'responsable-inscripto',
      contacto: 'María (compras)',
      creadoEl: CREATED,
      documento: { numero: CLIENT_CUIT, tipo: 'cuit' },
      domicilio: 'Calle Falsa 123, CABA',
      emails: ['compras@example.com', 'pagos@example.com'],
      exterior: null,
      id: ID,
      nombre: 'Distribuidora Ñandú SRL',
      nombreFantasia: 'Pájaro Azul',
      notas: 'Factura a 30 días',
      padronConsultadoEl: '2026-11-19T15:00:00.000Z',
      telefono: '11 4444-5555',
      ultimoUsoEl: '2026-11-28T15:00:00.000Z',
      valoresHabituales: { abc: { alicuotaIva: '21', codigoMoneda: 'DOL', concepto: 'servicios' }, e: null },
    });
  });

  it('lo que no tiene va en null y los emails en [], sin omitir claves', async () => {
    const { serializeClient } = await presenter();

    expect(serializeClient?.(stored({ nombre: 'Juan Pérez', numeroDocumento: CLIENT_DNI, tipoDocumento: 96 }))).toEqual(
      {
        actualizadoEl: UPDATED,
        alias: null,
        condicionIva: null,
        contacto: null,
        creadoEl: CREATED,
        documento: { numero: CLIENT_DNI, tipo: 'dni' },
        domicilio: null,
        emails: [],
        exterior: null,
        id: ID,
        nombre: 'Juan Pérez',
        nombreFantasia: null,
        notas: null,
        padronConsultadoEl: null,
        telefono: null,
        ultimoUsoEl: null,
        valoresHabituales: { abc: null, e: null },
      },
    );
  });

  it.each([
    [80, 'cuit'],
    [86, 'cuil'],
    [96, 'dni'],
  ])('el documento de tipo %i sale como %s', async (tipoDocumento, tipo) => {
    const { serializeClient } = await presenter();

    expect(serializeClient?.(stored({ nombre: 'X', numeroDocumento: '20111111112', tipoDocumento }))).toMatchObject({
      documento: { numero: '20111111112', tipo },
    });
  });

  it.each([
    [1, 'responsable-inscripto'],
    [4, 'sujeto-exento'],
    [5, 'consumidor-final'],
    [6, 'responsable-monotributo'],
  ])('la condición de IVA %i sale con el valor de --iva-receptor (%s)', async (condicionIva, slug) => {
    const { serializeClient } = await presenter();

    expect(serializeClient?.(stored(personClient({ condicionIva })))).toMatchObject({ condicionIva: slug });
  });

  it('uno del exterior: documento null y exterior con país, CUIT del país e ID impositivo', async () => {
    const { serializeClient } = await presenter();

    expect(serializeClient?.(stored(foreignClient()))).toMatchObject({
      documento: null,
      exterior: { cuitPais: '55000002126', idImpositivo: 'US-000-TEST', pais: 212 },
    });
    expect(serializeClient?.(stored(foreignClient({ cuitPais: undefined, idImpositivo: undefined })))).toMatchObject({
      exterior: { cuitPais: null, idImpositivo: null, pais: 212 },
    });
  });
});

describe('serializeClientList (CLIENTES-1 PR 2)', () => {
  it('{ clientes: [Cliente] } en el orden recibido', async () => {
    const { serializeClient, serializeClientList } = await presenter();
    const list = [stored({ ...personClient(), id: 'b' }), stored({ ...companyClient(), id: 'a' })];

    expect(serializeClientList?.(list)).toEqual({ clientes: list.map((client) => serializeClient?.(client)) });
    expect(serializeClientList?.([])).toEqual({ clientes: [] });
  });
});

describe('formatClientListAsText (CLIENTES-1 PR 2)', () => {
  it('sin clientes: cómo agregar el primero', async () => {
    const { formatClientListAsText } = await presenter();
    const shown = plain(formatClientListAsText?.([]) ?? '');

    expect(shown).toContain('Todavía no guardaste clientes');
    expect(shown).toContain('arcli clientes agregar');
  });

  it('un filtro sin resultados dice cuál, no que no hay clientes', async () => {
    const { formatClientListAsText } = await presenter();
    const shown = plain(formatClientListAsText?.([], 'globex') ?? '');

    expect(shown).toContain('globex');
    expect(shown).not.toContain('Todavía no guardaste clientes');
  });

  // El aviso gris de toda lista vacía (design system, "Un tipo, un componente"), con o sin filtro.
  it('sin clientes, el aviso sale en gris', () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    expect(formatClientListAsText([])).toBe(
      noticePanel('Todavía no guardaste clientes. Agregá uno con `arcli clientes agregar --cuit …`.', 'muted'),
    );
    expect(formatClientListAsText([], 'globex')).toBe(
      noticePanel('Ningún cliente guardado coincide con "globex". Mirá todos con `arcli clientes`.', 'muted'),
    );
  });

  it('cada cliente en su fila, en el orden recibido, con cuántos al pie', async () => {
    const { formatClientListAsText } = await presenter();
    const shown = plain(
      formatClientListAsText?.([
        stored({ ...personClient(), lastUsedAt: '2026-11-28T15:00:00.000Z' }),
        stored(companyClient()),
        stored(foreignClient()),
      ]) ?? '',
    );

    expect(shown).toContain('CLIENTES');
    expect(shown).toMatch(/Juan Pérez DNI 12\.345\.678 Consumidor final · usado el 28\/11\/2026/);
    expect(shown).toMatch(/loro Distribuidora Ñandú SRL \(Pájaro Azul\) CUIT 30-71111111-1 Responsable inscripto/);
    expect(shown).toMatch(/acme-us Acme Inc\. Exterior/);
    expect(shown).toMatch(/\b3 clientes\b/);
    expect(shown.indexOf('Juan Pérez')).toBeLessThan(shown.indexOf('Distribuidora'));
  });

  it('uno solo: "1 cliente", en singular', async () => {
    const { formatClientListAsText } = await presenter();

    expect(plain(formatClientListAsText?.([stored(companyClient())]) ?? '')).toMatch(/\b1 cliente\b(?!s)/);
  });
});

describe('formatClientAsText (CLIENTES-1 PR 2)', () => {
  it('la ficha: título con la razón social y una fila por dato que tiene', async () => {
    const { formatClientAsText } = await presenter();
    const shown = plain(
      formatClientAsText?.(
        stored(
          companyClient({
            emails: ['compras@example.com', 'pagos@example.com'],
            padronConsultadoEl: '2026-11-28T15:00:00.000Z',
          }),
        ),
      ) ?? '',
    );

    expect(shown).toContain('DISTRIBUIDORA ÑANDÚ SRL');
    expect(shown).toMatch(/Alias loro/);
    expect(shown).toMatch(/Nombre de fantasía Pájaro Azul/);
    expect(shown).toMatch(/CUIT 30-71111111-1/);
    // Revisión del 3/12: la consulta al padrón va en su fila, no junto a la condición (la condición puede ser escrita).
    expect(shown).toMatch(/Condición de IVA Responsable inscripto(?! \(padrón)/);
    expect(shown).toMatch(/Padrón consultado 28\/11\/2026/);
    expect(shown).toMatch(/Emails compras@example\.com, pagos@example\.com/);
    // Lo que no tiene no ocupa una fila.
    expect(shown).not.toMatch(/Teléfono/);
  });

  it('uno sin razón social se titula con el nombre de fantasía o el alias', async () => {
    const { formatClientAsText } = await presenter();

    expect(plain(formatClientAsText?.(stored(companyClient({ nombre: undefined }))) ?? '')).toMatch(/PÁJARO AZUL/i);
  });
});
