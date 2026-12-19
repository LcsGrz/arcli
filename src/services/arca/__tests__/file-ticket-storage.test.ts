import { AccessTicket, ArcaServiceNames, FileSystemTicketStorage } from '@arcasdk/core';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FileTicketStorage, fileTicketStorage } from '../file-ticket-storage';

/** Las mismas funciones de Node, para ver con qué se llaman y hacer fallar una. */
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();

  return { ...actual, writeFile: vi.fn(actual.writeFile) };
});
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();

  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

const { renameSync: actualRenameSync } = await vi.importActual<typeof import('node:fs')>('node:fs');

const CUIT = 20123456786;

/** Un ticket inventado, con vencimiento lejano: no sale de WSAA. */
function ticket(token: string): AccessTicket {
  return AccessTicket.create({
    credentials: { sign: `SIGN-${token}`, token },
    header: [
      { version: '1.0' },
      {
        destination: 'CN=arcli',
        expirationtime: '2999-01-01T00:00:00-03:00',
        generationtime: '2026-01-01T00:00:00-03:00',
        source: 'CN=wsaa',
        uniqueid: '1',
      },
    ],
  } as never);
}

let directory = '';
let ticketPath = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-file-ticket-'));
  ticketPath = join(directory, 'tickets');
  vi.mocked(renameSync).mockClear();
  vi.mocked(renameSync).mockImplementation(actualRenameSync);
  vi.mocked(fs.writeFile).mockClear();
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('FileTicketStorage', () => {
  it('escribe a un temporal de la misma carpeta y lo renombra al nombre del ticket', async () => {
    await new FileTicketStorage({ cuit: CUIT, production: false, ticketPath }).save(
      ticket('TOKEN'),
      ArcaServiceNames.WSFE,
    );

    const target = join(ticketPath, `TA-${CUIT}-wsfe.json`);
    const [[temporary]] = vi.mocked(fs.writeFile).mock.calls as unknown as [[string]];

    expect(temporary).not.toBe(target);
    // Como `writeOwnerOnlyFiles`: `describeFileError` nombra el ticket y no el temporal.
    expect(temporary).toMatch(/^.*TA-\d+-wsfe\.json\.tmp-[0-9a-f]{8}$/);
    expect(temporary.startsWith(target)).toBe(true);
    expect(renameSync).toHaveBeenCalledWith(temporary, target);
    expect(readdirSync(ticketPath)).toEqual([`TA-${CUIT}-wsfe.json`]);
  });

  it('si la escritura se corta, el ticket anterior queda entero y no queda el temporal', async () => {
    const storage = new FileTicketStorage({ cuit: CUIT, production: true, ticketPath });

    await storage.save(ticket('ANTERIOR'), ArcaServiceNames.WSFE);
    vi.mocked(fs.writeFile).mockImplementationOnce(async (path) => {
      // Medio archivo y el disco lleno.
      writeFileSync(path as string, '{"header": [');
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    });

    await expect(storage.save(ticket('NUEVO'), ArcaServiceNames.WSFE)).rejects.toMatchObject({ code: 'ENOSPC' });
    expect((await storage.get(ArcaServiceNames.WSFE))?.getToken()).toBe('ANTERIOR');
    expect(readdirSync(ticketPath)).toEqual([`TA-${CUIT}-wsfe-production.json`]);
  });

  /** Lo que da Windows si un antivirus u otro programa tiene abierto el ticket. */
  const busy = () => {
    throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
  };

  it('si el rename falla un momento (Windows), lo vuelve a probar y el ticket queda guardado', async () => {
    const storage = new FileTicketStorage({ cuit: CUIT, production: false, ticketPath });

    vi.mocked(renameSync).mockImplementationOnce(busy);

    await storage.save(ticket('NUEVO'), ArcaServiceNames.WSFE);

    expect(renameSync).toHaveBeenCalledTimes(2);
    expect((await storage.get(ArcaServiceNames.WSFE))?.getToken()).toBe('NUEVO');
    expect(readdirSync(ticketPath)).toEqual([`TA-${CUIT}-wsfe.json`]);
  });

  it('si el rename falla siempre, lo escribe directo como el SDK: WSAA no da otro ticket hasta que vence', async () => {
    const storage = new FileTicketStorage({ cuit: CUIT, production: false, ticketPath });

    await storage.save(ticket('ANTERIOR'), ArcaServiceNames.WSFE);
    vi.mocked(renameSync).mockImplementation(busy);

    await storage.save(ticket('NUEVO'), ArcaServiceNames.WSFE);

    expect((await storage.get(ArcaServiceNames.WSFE))?.getToken()).toBe('NUEVO');
    expect(readdirSync(ticketPath)).toEqual([`TA-${CUIT}-wsfe.json`]);
  });

  it.skipIf(process.platform === 'win32')('el ticket y la carpeta quedan solo para el dueño', async () => {
    const previous = process.umask(0o022);

    try {
      await new FileTicketStorage({ cuit: CUIT, production: false, ticketPath }).save(
        ticket('TOKEN'),
        ArcaServiceNames.WSFEX,
      );
    } finally {
      process.umask(previous);
    }

    expect(statSync(join(ticketPath, `TA-${CUIT}-wsfex.json`)).mode & 0o777).toBe(0o600);
    expect(statSync(ticketPath).mode & 0o777).toBe(0o700);
  });

  it('lee y escribe lo mismo que el del SDK: los tickets ya guardados siguen sirviendo', async () => {
    const own = new FileTicketStorage({ cuit: CUIT, production: true, ticketPath });
    const sdk = new FileSystemTicketStorage({ cuit: CUIT, production: true, ticketPath });

    await sdk.save(ticket('DEL-SDK'), ArcaServiceNames.WSFE);
    await own.save(ticket('PROPIO'), ArcaServiceNames.WSFEX);

    expect((await own.get(ArcaServiceNames.WSFE))?.getToken()).toBe('DEL-SDK');
    expect((await sdk.get(ArcaServiceNames.WSFEX))?.getToken()).toBe('PROPIO');

    await sdk.save(ticket('PROPIO'), ArcaServiceNames.WSFE);
    expect(readFileSync(join(ticketPath, `TA-${CUIT}-wsfex-production.json`), 'utf8')).toBe(
      readFileSync(join(ticketPath, `TA-${CUIT}-wsfe-production.json`), 'utf8'),
    );

    await own.delete(ArcaServiceNames.WSFE);
    expect(await sdk.get(ArcaServiceNames.WSFE)).toBeNull();
  });

  it('el mismo perfil da el mismo almacenamiento; otro CUIT, entorno o carpeta, otro', () => {
    const config = { cuit: CUIT, production: false, ticketPath };

    expect(fileTicketStorage(config)).toBe(fileTicketStorage({ ...config }));
    expect(fileTicketStorage(config)).not.toBe(fileTicketStorage({ ...config, cuit: CUIT + 1 }));
    expect(fileTicketStorage(config)).not.toBe(fileTicketStorage({ ...config, production: true }));
    expect(fileTicketStorage(config)).not.toBe(fileTicketStorage({ ...config, ticketPath: directory }));
  });
});
