import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emailFailure } from '../../../modules/email/email.errors';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { unsentEmailNotice } from '../../../modules/pending/pendings.presenter';
import { smtpSender } from '../../../services/email/smtp-sender';
import { notify } from '../../../services/process/notifier';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { confirm } from '../../interactive/prompts';
import { readyEmailAccount } from '../../interactive/send-email';
import type { DeliveryInterruption } from '../../interruption';
import { sendScheduledEmails, type SentRun } from '../scheduled-email';

import { answering, arca, discard, location, plain, queue, rows, run, seen, writeConfig } from './pendientes.fixture';
import {
  emissions,
  FC,
  FC_ELSEWHERE,
  FE,
  jsonOf as retryJsonOf,
  NEXT,
  reintentar,
  SERVICES,
} from './pendientes.reintentar.fixture';
import { addOtherIssuer, correr, type Json, lista, on, programada, states } from './programadas.fixture';
import { authorizedNumbers as authorized, FAMILIES, useRepeatedSales } from './repeated-sale.fixture';

/**
 * `--programar` con `--email`: el programa entero, con un ARCA, un dibujante de PDF y un servidor de email falsos. Lo que
 * no puede pasar: que el email salga dos veces, a otra persona o de un comprobante que no se emitió.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));
vi.mock('../../interactive/send-email', async (original) => ({
  ...(await original<typeof import('../../interactive/send-email')>()),
  readyEmailAccount: vi.fn(),
}));
vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../../services/process/notifier', () => ({ notify: vi.fn() }));
vi.mock('../../../services/arca/connection', () => ({ waitForConnection: () => Promise.resolve(true) }));

const TO = 'cliente@ficticia.test';
const OTHER = 'otro@ficticia.test';
const PASSWORD = 'contraseña-ficticia';
const EMAIL = ['--email', `${TO},${OTHER}`, '--asunto', 'Va {numero}'] as const;
const ISSUER = { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Ana Ficticia' };
const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
const LOOKS = ['FECompConsultar', 'FEXGetCMP'];
const send = vi.mocked(smtpSender.send);

useRepeatedSales();

/** La cuenta de `usuario`, con su contraseña en un archivo. */
function account(usuario = 'ana@ficticia.test') {
  const claveArchivo = join(location().dataDirectory, 'email.clave');

  writeFileSync(claveArchivo, PASSWORD, { mode: 0o600 });

  return { claveArchivo, servidor: 'smtp.ficticia.test', usuario };
}

beforeEach(() => {
  send.mockReset().mockResolvedValue({ rejected: [] });
  vi.mocked(notify).mockReset().mockResolvedValue(true);
  vi.mocked(readyEmailAccount).mockReset();
  mockPdfRender(async () => new Uint8Array([1]));
  writeConfig({
    email: account(),
    emisor: ISSUER,
    pdf: 'nunca',
    pdfCarpeta: join(location().dataDirectory, 'pdf'),
  });
});

const recipients = () => send.mock.calls.map(([, { to }]) => to);
/** Se manda, ARCA corta y no contesta lo que se le consulta: `arrives`, si la autorizó igual. */
const cuts = (arrives: boolean) => {
  const sent = emissions().length;

  arca().respond((operation) => {
    if (LOOKS.includes(operation) && emissions().length > sent) {
      return { corta: () => undefined };
    }

    return EMISSIONS.includes(operation) ? { corta: (voucher) => (arrives ? voucher : undefined) } : undefined;
  });
};
const laTarea = async () => {
  vi.stubEnv('ARCLI_TAREA', '1');

  try {
    return await run('programadas', 'correr');
  } finally {
    vi.stubEnv('ARCLI_TAREA', undefined);
  }
};
const notified = () =>
  vi
    .mocked(notify)
    .mock.calls.map(([, text]) => text)
    .join('\n');
const log = () => {
  const path = join(location().dataDirectory, 'programadas', 'registro.log');

  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};
const emailOf = ({ resultados }: Json) => resultados[0].comprobante.email;

describe('al programar', () => {
  it.each(FAMILIES)('$name: guarda a quién, no manda nada, y ese día sale uno con su PDF', async (family) => {
    const { args, keepAssociated, name } = family;

    keepAssociated();

    const currency = name.endsWith('e') && !args.includes('--moneda') ? ['--moneda', 'PES'] : [];
    const saved = await run(...args, ...currency, ...EMAIL, '--programar', '+2', '--emitir', '--testing', '--json');

    expect(saved.code, saved.stderr).toBe(0);
    expect(JSON.parse(saved.stdout)).toMatchObject({ email: { asunto: 'Va {numero}', para: [TO, OTHER] } });
    expect(saved.stdout).not.toContain('se manda solo al emitir');
    expect(send).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);

    const { code, json, stderr } = await correr();
    const { ruta } = json.resultados[0].comprobante.pdf;

    expect(code, stderr).toBe(0);
    expect(emailOf(json)).toEqual({ enviado: true, para: [TO, OTHER] });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ user: 'ana@ficticia.test' }),
      expect.objectContaining({
        attachment: { content: Buffer.from([1]), name: basename(ruta) },
        subject: expect.stringMatching(/^\[PRUEBA\] Va \d+-\d+$/),
        to: [TO, OTHER],
      }),
      expect.any(AbortSignal),
    );
  });

  it('con --cargar, "email" y "asunto"', async () => {
    const file = join(location().dataDirectory, 'uno.json');

    writeFileSync(
      file,
      JSON.stringify({
        asunto: 'Hola',
        concepto: 'servicios',
        email: [TO],
        montoTotal: 1000,
        tipoDocumento: 'consumidor-final',
      }),
    );
    expect(await programada(['fc', '--cargar', file, '--ir-cf'])).toMatchObject({
      email: { asunto: 'Hola', para: [TO] },
    });
  });

  it('una dirección mal escrita se rechaza', async () => {
    const result = await run(...FC, '--email', 'mal', '--programar', '20/11/2026', '--emitir', '--testing');

    expect(seen(result)).toContain('"mal" no es un email válido');
    expect(rows()).toEqual([]);
  });

  it.each([
    ['el email', { email: undefined }, 'EMAIL_NOT_CONFIGURED', 'arcli email configurar'],
    ['los datos del PDF', { emisor: {} }, 'PDF_ISSUER_INCOMPLETE', 'arcli config establecer emisor.domicilio'],
  ])('sin %s configurado se rechaza, dice cómo seguir y no queda nada', async (_name, changes, code, how) => {
    writeConfig(changes);

    for (const args of [FC, FE]) {
      const result = await run(...args, ...EMAIL, '--programar', '20/11/2026', '--emitir', '--testing', '--json');

      expect(result.code).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({ codigo: code, sugerencia: expect.stringContaining(how) });
    }

    expect(rows()).toEqual([]);
  });

  it.each(SERVICES)('$name, en una terminal sin el email: ofrece configurarlo y sigue', async ({ args }) => {
    const ready = account();

    writeConfig({ email: undefined });
    answering(true);
    vi.mocked(readyEmailAccount).mockResolvedValue(ready);

    const text = seen(await run(...args, ...EMAIL, '--programar', '20/11/2026', '--testing'));

    expect(readyEmailAccount).toHaveBeenCalledTimes(1);
    expect(text).not.toContain('falta configurar');
    expect(states()).toEqual(['programado']);
  });

  it('en una terminal, si no lo configura no queda programado', async () => {
    writeConfig({ email: undefined });
    answering(true);
    vi.mocked(readyEmailAccount).mockResolvedValue(undefined);

    expect(seen(await run(...FC, ...EMAIL, '--programar', '20/11/2026', '--testing'))).toContain(
      'arcli email configurar',
    );
    expect(rows()).toEqual([]);
  });

  it('la pregunta y `ver` dicen a quién; la lista no', async () => {
    answering(true);

    const asked = seen(await run(...FC, ...EMAIL, '--programar', '20/11/2026', '--testing'));

    expect(plain(String(vi.mocked(confirm).mock.lastCall))).toContain('¿Lo programamos');
    expect(asked).toContain(`Cuando salga se manda por email a ${TO}, ${OTHER}, con su PDF.`);

    const [{ id }] = (await lista()) as readonly [Json];

    expect(seen(await run('programadas', 'ver', id))).toMatch(new RegExp(`Email para ${TO}, ${OTHER}.*Va {numero}`));
    expect(seen(await run('programadas'))).not.toContain(TO);
    expect((await lista())[0]).toMatchObject({ email: { para: [TO, OTHER] } });
  });

  it('si se repite, la pregunta dice que se manda cada uno', async () => {
    answering(true);

    const asked = seen(await run(...FC, ...EMAIL, '--programar', '20/11/2026', '--repetir', 'mensual', '--testing'));

    expect(asked).toContain(`Cada uno se manda por email a ${TO}, ${OTHER}, con su PDF.`);
  });
});

describe('al salir', () => {
  it('correr de nuevo no lo manda otra vez, y uno sin email no manda nada', async () => {
    await programada(FC, undefined, ...EMAIL);
    await programada(FC_ELSEWHERE);
    on(20);
    expect((await correr()).json).toMatchObject({ emitidos: 2 });
    await correr();
    on(21);
    await correr();

    expect(recipients()).toEqual([[TO, OTHER]]);
  });

  it('uno que ya estaba emitido no se manda, aunque se sepa cuál es', async () => {
    const { id } = await programada(FC, undefined, ...EMAIL);
    const pending = (await queue().find(id))!;
    const run = {
      config: { email: account(), emisor: ISSUER },
      environment: 'testing',
      issuer: { cuit: location().cuit },
      notices: [],
      reports: [
        { kind: 'reintentado', result: { cae: '75', kind: 'ya-emitido', pending, voucher: { servicio: 'wsfe' } } },
      ],
    } as unknown as SentRun;
    const interruption = { signal: new AbortController().signal } as DeliveryInterruption;

    expect(await sendScheduledEmails([run], interruption)).toEqual([run]);
    expect(send).not.toHaveBeenCalled();
  });

  it('cada CUIT manda lo suyo, con su cuenta', async () => {
    await addOtherIssuer({ email: account('estudio@ficticia.test') });
    await programada(FC, undefined, '--email', TO);
    await programada(FC, undefined, '--email', OTHER, '--emisor', 'estudio');
    on(20);
    await correr();

    expect(send.mock.calls.map(([{ user }, { to }]) => [user, ...to]).toSorted()).toEqual([
      ['ana@ficticia.test', TO],
      ['estudio@ficticia.test', OTHER],
    ]);
  });

  it.each(SERVICES)('$name, rechazado por ARCA: no manda nada', async ({ args }) => {
    await programada(args, undefined, ...EMAIL);
    on(20);
    arca().respond((operation) => (EMISSIONS.includes(operation) ? { rechaza: 10_048 } : undefined));

    const { json } = await correr();

    expect(json).toMatchObject({ emitidos: 0 });
    expect(json.avisos.join(' ')).toContain('el email no sale solo');
    expect(send).not.toHaveBeenCalled();
  });

  it('en texto dice a quién salió y dónde quedó el PDF', async () => {
    await programada(FC, undefined, ...EMAIL);
    on(20);

    const text = seen(await run('programadas', 'correr'));

    expect(text).toContain(`Email enviado a ${TO}, ${OTHER}`);
    expect(text).toContain('.pdf');
  });
});

describe('si el email falla', () => {
  it.each([
    ['contrasena', false, 'Email no enviado', 'el email no salió'],
    ['dudoso', null, 'El email puede haber salido', 'el email puede haber salido'],
  ] as const)('%s: queda emitida, no insiste y todos lo dicen', async (failure, enviado, title, short) => {
    send.mockRejectedValue(emailFailure(failure, { server: 'smtp.ficticia.test', user: 'ana@ficticia.test' } as never));
    await programada(FC, undefined, '--email', TO);
    await programada(FC_ELSEWHERE, undefined, '--email', TO);
    await programada([...FC, '--pv', '5'], '21/11/2026', '--email', TO);
    on(20);

    const { code, json } = await correr();

    expect(code).toBe(0);
    expect(json).toMatchObject({ emitidos: 2 });

    // A cada uno, el comando del suyo.
    for (const { comprobante } of json.resultados) {
      const command = `arcli email enviar fc ${NEXT} --pv ${comprobante.puntoVenta} --testing --email "${TO}"`;

      expect(comprobante.email).toMatchObject({ enviado, error: { sugerencia: expect.stringContaining(command) } });
    }

    send.mockClear();
    on(21);

    const text = seen(await laTarea());

    expect(text).toContain(title);
    expect(text).toContain(`arcli email enviar fc ${NEXT} --pv 5 --testing --email "${TO}"`);
    expect(log()).toMatch(new RegExp(`${title}.*arcli email enviar fc ${NEXT} --pv 5 --testing`));
    expect(notified()).toContain(short);
    expect(notified()).toContain('arcli email enviar');
    expect(notified()).toContain('Se emitió Factura C');
    expect(notified() + log()).not.toContain(TO);
    expect(send).toHaveBeenCalledTimes(1);
    expect(states()).toEqual(['emitido', 'emitido', 'emitido']);

    await correr();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('una dirección que el servidor no aceptó no se nombra en la notificación ni en el registro', async () => {
    send.mockResolvedValue({ rejected: [TO] });
    await programada(FC, undefined, ...EMAIL);
    on(20);
    await laTarea();

    expect(notified()).toContain('el email no les llegó a todos');
    expect(log()).toContain('El servidor no aceptó');
    expect(notified() + log()).not.toMatch(/@/);
  });

  it('sin el email ese día, sale el comprobante y lo dice', async () => {
    await programada(FC, undefined, ...EMAIL);
    writeConfig({ email: undefined });
    on(20);

    const { code, json } = await correr();

    expect(code).toBe(0);
    expect(emailOf(json)).toMatchObject({ enviado: false, error: { codigo: 'EMAIL_NOT_CONFIGURED' } });
    expect(authorized()).toEqual([NEXT]);
  });
});

describe('sin confirmar', () => {
  it.each(SERVICES)('$name: ni ese día ni al reintentarlo sale solo, y dice cómo mandarlo', async ({ args, name }) => {
    for (const arrives of [true, false]) {
      const point = arrives ? '3' : '4';

      vi.setSystemTime(new Date('2026-11-18T15:00:00.000Z'));

      const { id } = await programada([...args, '--pv', point], undefined, ...EMAIL);

      on(20);
      cuts(arrives);

      const { json } = await correr();

      expect(json.avisos.join(' ')).toMatch(/el email no sale solo.*arcli email enviar/);
      arca().respond(() => undefined);
      vi.setSystemTime(Date.now() + 60 * 60 * 1000);

      const { avisos, resultados } = retryJsonOf(await reintentar(id, '--emitir', '--testing', '--json')) as Json;

      expect(resultados[0].resultado).toBe(arrives ? 'ya-emitido' : 'emitido');
      expect(avisos.join(' ')).toContain(`arcli email enviar ${name} ${NEXT} --pv ${point} --testing`);
      expect(avisos.join(' ')).toContain(`arcli programadas ver ${id.slice(0, 8)}`);
      // El aviso lo lee también la conexión con IA.
      expect(avisos.join(' ')).not.toContain(TO);
    }

    expect(send).not.toHaveBeenCalled();
  });

  it('al descartarlo resulta emitido: tampoco sale solo, y lo dice', async () => {
    const { id } = await programada(FC, undefined, ...EMAIL);

    on(20);
    cuts(true);
    await correr();
    arca().respond(() => undefined);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);

    const { json } = await discard(id, '--testing');

    expect(json.yaEmitidos).toBe(1);
    expect(json.avisos.join(' ')).toContain(`arcli email enviar fc ${NEXT}`);
    expect(send).not.toHaveBeenCalled();

    // En el asistente, la opción del menú y no un comando.
    const [inAssistant] = unsentEmailNotice(rows()[0] as unknown as StoredPending, 'testing', 'asistente');

    expect(inAssistant).toContain('"Mis comprobantes", con "Mandar por email"');
    expect(inAssistant).not.toContain('arcli');
  });

  it('un pendiente sin email no lo nombra', async () => {
    const { id } = await programada(FC);

    on(20);
    cuts(false);
    expect((await correr()).json.avisos.join(' ')).not.toContain('email');
    arca().respond(() => undefined);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    expect((await reintentar(id, '--emitir', '--testing')).stdout).not.toContain('email');
  });
});

describe('un corte', () => {
  it('entre el CAE y el email: al volver a correr no sale', async () => {
    await programada(FC, undefined, ...EMAIL);
    on(20);

    let atSend: object | undefined;

    // Si el proceso muriera acá, esto es lo que queda. Se afirma afuera: el envío se traga cualquier error.
    send.mockImplementationOnce(() => {
      atSend = { log: log(), notified: notified(), states: states() };
      throw new Error('corte');
    });
    await laTarea();

    expect(atSend).toEqual({ log: expect.stringContaining('Se emitió Factura C'), notified: '', states: ['emitido'] });
    // El resultado del email se suma después, sin repetir lo que ya estaba.
    expect(log().match(/Se emitió/g)).toHaveLength(1);
    expect(log()).toMatch(/Se emitió[^\n]*\n[^\n]*Email no enviado/);

    await laTarea();
    on(21);
    await correr();

    expect(send).toHaveBeenCalledTimes(1);
    expect(authorized()).toEqual([NEXT]);
  });

  it('con Ctrl+C mientras se manda: no insiste, y dice que no salió', async () => {
    await programada(FC, undefined, ...EMAIL);
    on(20);
    vi.spyOn(process, 'kill').mockImplementation(() => true);
    send.mockImplementationOnce(async (_account, _message, signal) => {
      process.emit('SIGINT', 'SIGINT');
      throw signal!.reason;
    });

    const { json } = await correr();

    expect(json).toMatchObject({ emitidos: 1 });
    expect(emailOf(json)).toMatchObject({ enviado: false, error: { mensaje: expect.stringContaining('Se cortó') } });
    await correr();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('todos los meses', () => {
  const december = () => vi.setSystemTime(new Date('2026-12-20T15:00:00.000Z'));

  it('cada mes va a las mismas direcciones, con el mismo asunto', async () => {
    await programada(FC, undefined, ...EMAIL, '--repetir', 'mensual');
    on(20);
    await correr();
    december();
    await correr();

    expect(recipients()).toEqual([
      [TO, OTHER],
      [TO, OTHER],
    ]);
    expect(send.mock.calls.map(([, { subject }]) => subject)).toEqual([
      expect.stringMatching(/^\[PRUEBA\] Va /),
      expect.stringMatching(/^\[PRUEBA\] Va /),
    ]);
  });

  it('cancelada, no sale ninguno más', async () => {
    await programada(FC, undefined, ...EMAIL, '--repetir', 'mensual');
    on(20);
    await correr();

    const [next] = await lista();

    await run('programadas', 'cancelar', next!.id, '--confirmar', '--json');
    december();
    await correr();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

it('uno guardado sin email (de antes) se lee y sale igual', async () => {
  const { id } = await programada(FC);
  const stored = (await queue().find(id)) as StoredPending;

  expect(stored.contexto?.programada).not.toHaveProperty('email');
  expect(await lista()).toMatchObject([{ email: null }]);
  on(20);
  expect((await correr()).json).toMatchObject({ emitidos: 1 });
  expect(send).not.toHaveBeenCalled();
  expect(emissions()).toHaveLength(1);
});
